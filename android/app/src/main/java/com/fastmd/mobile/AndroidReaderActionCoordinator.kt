package com.fastmd.mobile

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import com.fastmd.mobile.core.document.DocumentReferenceKind
import com.fastmd.mobile.core.document.MarkdownLoadResult
import com.fastmd.mobile.core.document.MarkdownSaveResult
import com.fastmd.mobile.core.document.RecentDocumentMetadata
import com.fastmd.mobile.core.error.FastMdErrorCode
import com.fastmd.mobile.core.link.LinkPolicy
import com.fastmd.mobile.core.link.LinkPolicyDecision
import com.fastmd.mobile.core.link.LinkTarget
import com.fastmd.mobile.core.markdown.StructuredMarkdownParser
import com.fastmd.mobile.core.navigation.ClassifiedReaderLink
import com.fastmd.mobile.core.navigation.NavEntry
import com.fastmd.mobile.core.navigation.RelativeLinkClassifier
import com.fastmd.mobile.core.navigation.SaveCopyTicketCheck
import com.fastmd.mobile.core.reader.BlockSourceEdit
import com.fastmd.mobile.core.reader.BlockSourceEditResult
import com.fastmd.mobile.core.reader.BlockSourceEditSnapshot
import com.fastmd.mobile.core.reader.ReaderUiState
import com.fastmd.mobile.core.search.ReaderSearchEngine
import com.fastmd.mobile.core.search.ReaderSearchSummary
import com.fastmd.mobile.document.AndroidContentResolverTreeAdapter
import com.fastmd.mobile.document.AndroidDocumentEntry
import com.fastmd.mobile.document.AndroidMarkdownDocumentLoader
import com.fastmd.mobile.document.AndroidSaveCopySink
import com.fastmd.mobile.document.SafSiblingResolutionResult
import com.fastmd.mobile.document.SafSiblingResolver
import com.fastmd.mobile.document.SafSourceVerificationResult
import com.fastmd.mobile.document.SaveCopyWriteOutcome
import com.fastmd.mobile.document.ShareCopyPrepareOutcome
import com.fastmd.mobile.document.VerifiedSafTreeGrant
import com.fastmd.mobile.recent.AndroidRecentDocumentStore
import com.fastmd.mobile.recovery.AndroidRecoveryDraft
import com.fastmd.mobile.recovery.AndroidRecoveryDraftStore
import com.fastmd.mobile.session.FastMdReaderSessionViewModel
import com.fastmd.mobile.session.MobileAppDestination
import com.fastmd.mobile.session.PendingFolderGrantRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

internal class AndroidReaderActionCoordinator(
    private val appContext: Context,
    private val scope: CoroutineScope,
    private val session: FastMdReaderSessionViewModel,
    private val documentLoader: AndroidMarkdownDocumentLoader,
    private val recentDocumentStore: AndroidRecentDocumentStore,
    private val recoveryDraftStore: AndroidRecoveryDraftStore,
    private val onLaunchCreateCopy: (String) -> Unit,
    private val onLaunchCreatePdfCopy: (String) -> Unit,
    private val onLaunchShareIntent: (Intent) -> Unit,
) {
    private val linkPolicy = LinkPolicy()
    private var recoveryPersistJob: Job? = null
    private var searchJob: Job? = null
    private var activeLoadJob: Job? = null
    private var searchGeneration = 0L

    fun handleHardwareBack() {
        if (session.pendingExternalLinkState.value != null ||
            session.pendingFolderGrantState.value != null ||
            session.destinationState.value == MobileAppDestination.Settings ||
            session.isSearchVisibleState.value ||
            session.readerState.value is ReaderUiState.Searching ||
            session.readerState.value is ReaderUiState.EditingSource ||
            session.readerState.value is ReaderUiState.EditingBlock ||
            session.readerState.value is ReaderUiState.Saving
        ) {
            session.handleBackNavigation()
            return
        }
        if (activeLoadJob?.isActive == true) {
            activeLoadJob?.cancel()
            session.navStack.cancel()
        }
        if (session.navStack.canGoBack) {
            triggerHistoryBack()
        } else {
            scope.launch { session.closeReaderToLibrary() }
        }
    }

    fun triggerHistoryBack() {
        scope.launch { session.navigateBack(coldReload = ::reloadNavEntry) }
    }

    fun triggerHistoryForward() {
        scope.launch { session.navigateForward(coldReload = ::reloadNavEntry) }
    }

    fun loadRootEntry(entry: AndroidDocumentEntry, loadingLabel: String?) {
        activeLoadJob?.cancel()
        session.readerState.value = ReaderUiState.Loading(loadingLabel)
        session.destinationState.value = MobileAppDestination.Reader
        activeLoadJob = scope.launch { commitRootResult(documentLoader.load(entry), loadingLabel) }
    }

    fun loadSafDocument(uri: Uri, flags: Int) {
        activeLoadJob?.cancel()
        session.readerState.value = ReaderUiState.Loading(uri.lastPathSegment)
        session.destinationState.value = MobileAppDestination.Reader
        activeLoadJob = scope.launch { commitRootResult(documentLoader.loadSafSelection(uri, flags), uri.lastPathSegment) }
    }

    fun loadRecentDocument(recent: RecentDocumentMetadata) {
        activeLoadJob?.cancel()
        session.readerState.value = ReaderUiState.Loading(recent.displayName)
        session.destinationState.value = MobileAppDestination.Reader
        activeLoadJob = scope.launch { commitRootResult(documentLoader.loadRecentDocument(recent), recent.displayName) }
    }

    fun handleActivatedLink(rawTarget: String) {
        when (val decision = linkPolicy.decide(LinkTarget(rawTarget))) {
            is LinkPolicyDecision.Blocked -> session.statusNoticeState.value = decision.reason
            is LinkPolicyDecision.Confirm -> session.pendingExternalLinkState.value = rawTarget
            is LinkPolicyDecision.Allowed -> when (val classified = RelativeLinkClassifier.classify(rawTarget)) {
                is ClassifiedReaderLink.Anchor -> session.seekToFragment(classified.fragment)
                is ClassifiedReaderLink.NestedMarkdown -> openRelativeMarkdownLink(classified)
                is ClassifiedReaderLink.External -> session.pendingExternalLinkState.value = classified.href
                ClassifiedReaderLink.Blocked -> session.statusNoticeState.value = "Blocked unsafe link target."
            }
        }
    }

    fun handleFolderTreeGranted(treeUri: Uri, flags: Int) {
        val pending = session.pendingFolderGrantState.value ?: return
        session.pendingFolderGrantState.value = null
        if ((flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
            try {
                appContext.contentResolver.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: SecurityException) {
                // Keep transient session access when provider refuses persistence.
            }
        }
        activeLoadJob?.cancel()
        activeLoadJob = scope.launch {
            val verification = withContext(Dispatchers.IO) {
                val adapter = AndroidContentResolverTreeAdapter(appContext, treeUri)
                val root = adapter.rootNode()
                    ?: return@withContext SafSourceVerificationResult.Rejected("Selected folder is unreadable.")
                SafSiblingResolver.verifySourceInTree(treeUri.toString(), root, pending.sourceIdentity, adapter)
            }
            when (verification) {
                is SafSourceVerificationResult.Rejected -> session.statusNoticeState.value = verification.reason
                is SafSourceVerificationResult.Verified -> {
                    session.rememberSafTreeGrant(verification.grant)
                    resolveAndOpenSafSibling(
                        grant = verification.grant,
                        link = ClassifiedReaderLink.NestedMarkdown(pending.rawHref, pending.relativeParts, pending.fragment),
                    )
                }
            }
        }
    }

    fun startSaveCopyFlow() {
        when (val staged = session.stageNeutralSaveCopy()) {
            is SaveCopyTicketCheck.Rejected -> session.statusNoticeState.value = staged.reason
            is SaveCopyTicketCheck.Valid -> onLaunchCreateCopy(staged.ticket.suggestedName)
        }
    }

    fun startSavePdfCopyFlow() {
        when (val staged = session.stagePdfSaveCopy(AndroidSaveCopySink::renderDocumentPdfBytes)) {
            is SaveCopyTicketCheck.Rejected -> session.statusNoticeState.value = staged.reason
            is SaveCopyTicketCheck.Valid -> onLaunchCreatePdfCopy(staged.ticket.suggestedName)
        }
    }

    fun handleSaveCopyDestination(destinationUri: Uri?) {
        val ticketId = session.pendingSaveCopyTicketId
        session.pendingSaveCopyTicketId = null
        if (destinationUri == null || ticketId == null) return
        val activeEntry = session.navStack.current
        val consumed = session.saveCopyTickets.consume(
            ticketId = ticketId,
            activeDocumentKey = activeEntry?.documentKey ?: session.activeHandle?.id?.value,
            activeRevision = activeEntry?.revision ?: session.activeContentSha256,
        )
        when (consumed) {
            is SaveCopyTicketCheck.Rejected -> session.statusNoticeState.value = consumed.reason
            is SaveCopyTicketCheck.Valid -> scope.launch {
                val outcome = withContext(Dispatchers.IO) {
                    AndroidSaveCopySink.writeToCreatedDocument(
                        appContext,
                        destinationUri,
                        session.activeHandle?.reference?.rawReference,
                        consumed.ticket,
                    )
                }
                val label = if (consumed.ticket.mediaType.equals("application/pdf", ignoreCase = true)) {
                    "Exported PDF"
                } else {
                    "Exported HTML"
                }
                session.statusNoticeState.value = when (outcome) {
                    is SaveCopyWriteOutcome.Saved -> "$label → ${outcome.displayLocation}"
                    is SaveCopyWriteOutcome.Failed -> outcome.message
                }
            }
        }
    }

    fun startShareCopyFlow() {
        val staged = session.stageNeutralSaveCopy()
        val ticket = when (staged) {
            is SaveCopyTicketCheck.Rejected -> {
                session.statusNoticeState.value = staged.reason
                return
            }

            is SaveCopyTicketCheck.Valid -> staged.ticket
        }
        val activeEntry = session.navStack.current
        val consumed = session.saveCopyTickets.consume(
            ticket.ticketId,
            activeEntry?.documentKey ?: session.activeHandle?.id?.value,
            activeEntry?.revision ?: session.activeContentSha256,
        )
        session.pendingSaveCopyTicketId = null
        if (consumed !is SaveCopyTicketCheck.Valid) {
            session.statusNoticeState.value = (consumed as SaveCopyTicketCheck.Rejected).reason
            return
        }
        scope.launch {
            when (val prepared = withContext(Dispatchers.IO) { AndroidSaveCopySink.prepareShareCopyIntent(appContext, consumed.ticket) }) {
                is ShareCopyPrepareOutcome.Ready -> {
                    onLaunchShareIntent(prepared.shareIntent)
                    session.statusNoticeState.value = "Share sheet opened for ${prepared.suggestedName}"
                }

                is ShareCopyPrepareOutcome.Failed -> session.statusNoticeState.value = prepared.message
            }
        }
    }

    fun toggleSearchBar() {
        if (session.isSearchVisibleState.value || session.readerState.value is ReaderUiState.Searching) {
            clearSearch()
        } else if (session.currentReadyState() != null) {
            session.isSearchVisibleState.value = true
        }
    }

    fun setSearchQuery(query: String) {
        val ready = session.currentReadyState() ?: return
        val requestGeneration = ++searchGeneration
        searchJob?.cancel()
        if (query.isBlank()) {
            session.recordSearchSuccess(0L, 0)
            session.readerState.value = wrapAccess(ready)
            return
        }
        session.isSearchVisibleState.value = true
        session.readerState.value = ReaderUiState.Searching(ready, query, 0, null)
        searchJob = scope.launch {
            val startedAt = SystemClock.elapsedRealtime()
            val renderModel = ready.renderModel
            val summary = withContext(Dispatchers.Default) { ReaderSearchEngine.summarize(renderModel, query, 0) }
            if (!isActive || requestGeneration != searchGeneration) return@launch
            val currentReady = session.currentReadyState() ?: return@launch
            if (currentReady.renderModel.sourceRevision != renderModel.sourceRevision) return@launch
            session.recordSearchSuccess(SystemClock.elapsedRealtime() - startedAt, summary?.resultCount ?: 0)
            session.readerState.value = summary?.toSearchingState(currentReady) ?: wrapAccess(currentReady)
        }
    }

    fun selectPreviousSearchResult() {
        val searching = session.readerState.value as? ReaderUiState.Searching ?: return
        session.readerState.value = ReaderSearchEngine.previous(searching.toSearchSummary()).toSearchingState(searching.ready)
    }

    fun selectNextSearchResult() {
        val searching = session.readerState.value as? ReaderUiState.Searching ?: return
        session.readerState.value = ReaderSearchEngine.next(searching.toSearchSummary()).toSearchingState(searching.ready)
    }

    fun clearSearch() {
        searchJob?.cancel()
        session.isSearchVisibleState.value = false
        val searching = session.readerState.value as? ReaderUiState.Searching ?: return
        session.readerState.value = wrapAccess(searching.ready)
    }

    suspend fun saveActiveDraftSuspend(): Boolean = when (val state = session.readerState.value) {
        is ReaderUiState.EditingSource -> saveSourceEditSuspend(state)
        is ReaderUiState.EditingBlock -> saveBlockEditSuspend(state)
        else -> true
    }

    fun restoreRecoveryDraft() {
        session.readerState.value = ReaderUiState.Loading("recovery draft")
        session.destinationState.value = MobileAppDestination.Reader
        scope.launch {
            when (val draft = recoveryDraftStore.readDraft()) {
                null -> {
                    session.recoveryDraftSummaryState.value = null
                    session.readerState.value = ReaderUiState.Error(FastMdErrorCode.OpenMissingDocument, "No recoverable Android draft was found.", true)
                }

                else -> applyRecoveredDraft(draft)
            }
        }
    }

    fun persistRecoveryDraft() {
        val draft = session.createRecoveryDraft()
        recoveryPersistJob?.cancel()
        recoveryPersistJob = scope.launch {
            recoveryDraftStore.save(draft)
            session.recoveryDraftSummaryState.value = recoveryDraftStore.readSummary()
        }
    }

    fun clearRecoveryDraft() {
        recoveryPersistJob?.cancel()
        recoveryPersistJob = scope.launch {
            recoveryDraftStore.clear()
            session.recoveryDraftSummaryState.value = null
        }
    }

    private suspend fun reloadNavEntry(entry: NavEntry): MarkdownLoadResult {
        val uri = Uri.parse(entry.uri)
        return when (uri.scheme) {
            ContentResolver.SCHEME_FILE -> {
                val file = uri.path?.let(::File)
                if (file != null && file.isFile) documentLoader.loadLocalFile(file)
                else MarkdownLoadResult.Failed(FastMdErrorCode.OpenMissingDocument, "Document is no longer available.", true)
            }

            ContentResolver.SCHEME_CONTENT -> documentLoader.loadSafSelection(uri)
            else -> MarkdownLoadResult.Failed(FastMdErrorCode.OpenUnsupportedType, "Cannot reload this document.", true)
        }
    }

    private fun openRelativeMarkdownLink(link: ClassifiedReaderLink.NestedMarkdown) {
        val handle = session.activeHandle ?: return
        if (handle.reference.kind == DocumentReferenceKind.AndroidFileUri) {
            val localRoot = session.activeLocalRootDir ?: Uri.parse(handle.reference.rawReference).path?.let(::File)?.parentFile
            val breadcrumbs = session.activeBreadcrumbs.ifEmpty { listOf(handle.displayName ?: "doc.md") }
            val siblingFile = localRoot?.let { SafSiblingResolver.resolveLocalFileSibling(it, breadcrumbs, link.parts) }
            if (localRoot == null || siblingFile == null) {
                session.statusNoticeState.value = "Linked Markdown file is unavailable or outside the allowed folder."
                return
            }
            val nextBreadcrumbs = RelativeLinkClassifier.resolveSiblingPath(breadcrumbs, link.parts)
            activeLoadJob?.cancel()
            activeLoadJob = scope.launch {
                when (val loaded = documentLoader.loadLocalFile(siblingFile)) {
                    is MarkdownLoadResult.Loaded -> {
                        session.openNestedLoaded(loaded, parseOffMain(loaded), link.fragment, breadcrumbs = nextBreadcrumbs, localRootDir = localRoot)
                        recentDocumentStore.recordLoaded(loaded)
                    }

                    is MarkdownLoadResult.Failed -> session.statusNoticeState.value = loaded.message
                }
            }
            return
        }
        val safGrant = session.knownSafGrantForAuthority(handle.reference.authority)
        if (safGrant == null) {
            val identity = session.currentSourceIdentity()
            if (identity == null) {
                session.statusNoticeState.value = "Open a folder containing this document to follow local links."
            } else {
                session.pendingFolderGrantState.value = PendingFolderGrantRequest(link.rawHref, link.parts, link.fragment, identity)
            }
            return
        }
        resolveAndOpenSafSibling(safGrant, link)
    }

    private fun resolveAndOpenSafSibling(grant: VerifiedSafTreeGrant, link: ClassifiedReaderLink.NestedMarkdown) {
        activeLoadJob?.cancel()
        activeLoadJob = scope.launch {
            val resolution = withContext(Dispatchers.IO) {
                val adapter = AndroidContentResolverTreeAdapter(appContext, Uri.parse(grant.treeUri))
                val breadcrumbs = session.activeBreadcrumbs.ifEmpty { grant.sourceBreadcrumbs }
                SafSiblingResolver.resolveRelativeMarkdown(grant, breadcrumbs, link.parts, adapter)
            }
            when (resolution) {
                is SafSiblingResolutionResult.Resolved -> when (val loaded = documentLoader.loadResolvedTreeChild(resolution.node)) {
                    is MarkdownLoadResult.Loaded -> {
                        session.openNestedLoaded(loaded, parseOffMain(loaded), link.fragment, safGrant = grant, breadcrumbs = resolution.breadcrumbs)
                        recentDocumentStore.recordLoaded(loaded)
                    }

                    is MarkdownLoadResult.Failed -> session.statusNoticeState.value = loaded.message
                }

                is SafSiblingResolutionResult.NeedsFolderGrant -> session.statusNoticeState.value = resolution.reason
                is SafSiblingResolutionResult.Failed -> session.statusNoticeState.value = resolution.reason
            }
        }
    }

    private suspend fun commitRootResult(result: MarkdownLoadResult, displayName: String?) {
        when (result) {
            is MarkdownLoadResult.Loaded -> {
                val localRoot = if (result.handle.reference.kind == DocumentReferenceKind.AndroidFileUri) {
                    Uri.parse(result.handle.reference.rawReference).path?.let(::File)?.parentFile
                } else {
                    null
                }
                if (session.openRootLoaded(result, parseOffMain(result), localRootDir = localRoot, breadcrumbs = listOf(result.document.title))) {
                    recentDocumentStore.recordLoaded(result)
                }
            }

            is MarkdownLoadResult.Failed -> {
                session.recordFailure(result.code)
                if (session.navStack.current == null) {
                    session.readerState.value = if (result.code == FastMdErrorCode.PermissionLost) {
                        ReaderUiState.PermissionLost(displayName)
                    } else {
                        ReaderUiState.Error(result.code, result.message, result.recoverable)
                    }
                } else {
                    session.statusNoticeState.value = result.message
                }
            }
        }
    }

    private suspend fun parseOffMain(loaded: MarkdownLoadResult.Loaded) = withContext(Dispatchers.Default) {
        val started = SystemClock.elapsedRealtime()
        val model = StructuredMarkdownParser.parse(
            source = loaded.document.source,
            documentBaseUri = loaded.handle.reference.rawReference,
        )
        session.recordParseSuccess(SystemClock.elapsedRealtime() - started, model.blocks.size)
        model
    }

    private suspend fun applyRecoveredDraft(draft: AndroidRecoveryDraft) {
        val base = draft.base
        when (val result = documentLoader.loadRecoveryHandle(base.handle)) {
            is MarkdownLoadResult.Failed -> {
                session.recordFailure(result.code)
                session.readerState.value = ReaderUiState.Error(result.code, result.message, result.recoverable)
            }

            is MarkdownLoadResult.Loaded -> {
                session.setActiveDocumentContext(result)
                session.recordLoadedDocument(result)
                recentDocumentStore.recordLoaded(result)
                session.readerState.value = when (draft) {
                    is AndroidRecoveryDraft.Source -> ReaderUiState.EditingSource(
                        result.document, base.draftSource, base.fontTier, base.draftSource != result.document.source,
                        "Recovered unsaved source draft. Save or discard it to clear recovery.",
                    )

                    is AndroidRecoveryDraft.Block -> ReaderUiState.EditingBlock(
                        result.document, draft.blockId, draft.originalSourceRange, draft.originalBlockSource,
                        base.draftSource, base.fontTier, base.draftSource != draft.originalBlockSource,
                        "Recovered unsaved block draft. Save or discard it to clear recovery.",
                    )
                }
            }
        }
    }

    private suspend fun saveSourceEditSuspend(editing: ReaderUiState.EditingSource): Boolean {
        session.readerState.value = ReaderUiState.Saving(editing.document, editing.draftSource)
        val started = SystemClock.elapsedRealtime()
        return when (val result = documentLoader.save(session.activeHandle, session.activeMetadata, editing.document.source, editing.draftSource, editing.document.origin)) {
            is MarkdownSaveResult.Saved -> {
                clearRecoveryDraft()
                session.updateActiveMetadata(result.metadata, newSource = result.document.source)
                session.recordSaveSuccess(SystemClock.elapsedRealtime() - started, result.metadata)
                recentDocumentStore.recordSaved(session.activeHandle, result.metadata)
                val renderModel = withContext(Dispatchers.Default) {
                    StructuredMarkdownParser.parse(
                        source = result.document.source,
                        documentBaseUri = session.activeHandle?.reference?.rawReference,
                    )
                }
                session.readerState.value = ReaderUiState.Ready(
                    result.document, renderModel, editing.fontTier,
                    scrollAnchor = session.scrollAnchorState.value, visitId = session.navStack.current?.visitId,
                )
                true
            }

            is MarkdownSaveResult.Failed -> {
                session.recordSaveFailure(SystemClock.elapsedRealtime() - started, result.code)
                session.restoreFailedSourceSave(editing.document, editing.draftSource, editing.fontTier, result.message)
                persistRecoveryDraft()
                false
            }
        }
    }

    private suspend fun saveBlockEditSuspend(editing: ReaderUiState.EditingBlock): Boolean {
        val replacement = BlockSourceEdit.apply(
            editing.document.source,
            BlockSourceEditSnapshot(editing.blockId, editing.originalSourceRange, editing.originalBlockSource),
            editing.draftSource,
        )
        if (replacement is BlockSourceEditResult.RangeMismatch) {
            session.recordSaveFailure(0L, FastMdErrorCode.EditBlockRangeStale)
            session.restoreFailedBlockSave(editing, replacement.message)
            persistRecoveryDraft()
            return false
        }
        val fullSource = (replacement as BlockSourceEditResult.Applied).fullSource
        session.readerState.value = ReaderUiState.Saving(editing.document, fullSource)
        val started = SystemClock.elapsedRealtime()
        return when (val result = documentLoader.save(session.activeHandle, session.activeMetadata, editing.document.source, fullSource, editing.document.origin)) {
            is MarkdownSaveResult.Saved -> {
                clearRecoveryDraft()
                session.updateActiveMetadata(result.metadata, newSource = result.document.source)
                session.recordSaveSuccess(SystemClock.elapsedRealtime() - started, result.metadata)
                recentDocumentStore.recordSaved(session.activeHandle, result.metadata)
                val renderModel = withContext(Dispatchers.Default) {
                    StructuredMarkdownParser.parse(
                        source = result.document.source,
                        documentBaseUri = session.activeHandle?.reference?.rawReference,
                    )
                }
                session.readerState.value = ReaderUiState.Ready(
                    result.document, renderModel, editing.fontTier,
                    scrollAnchor = session.scrollAnchorState.value, visitId = session.navStack.current?.visitId,
                )
                true
            }

            is MarkdownSaveResult.Failed -> {
                session.recordSaveFailure(SystemClock.elapsedRealtime() - started, result.code)
                session.restoreFailedBlockSave(editing, result.message)
                persistRecoveryDraft()
                false
            }
        }
    }

    private fun wrapAccess(ready: ReaderUiState.Ready): ReaderUiState =
        if (!ready.document.isWritable) ReaderUiState.ReadOnly(ready = ready, reason = "Opened read-only") else ready

    private fun ReaderSearchSummary.toSearchingState(ready: ReaderUiState.Ready) =
        ReaderUiState.Searching(ready, query, resultCount, activeResultIndex)

    private fun ReaderUiState.Searching.toSearchSummary() =
        ReaderSearchSummary(query, resultCount, activeResultIndex)
}
