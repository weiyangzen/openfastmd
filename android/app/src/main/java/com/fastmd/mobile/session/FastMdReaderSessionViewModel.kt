package com.fastmd.mobile.session

import androidx.compose.runtime.mutableStateOf
import androidx.lifecycle.ViewModel
import com.fastmd.mobile.core.diagnostics.DiagnosticsFileSizeBucket
import com.fastmd.mobile.core.diagnostics.DiagnosticsOperation
import com.fastmd.mobile.core.diagnostics.DiagnosticsOperationStatus
import com.fastmd.mobile.core.diagnostics.LocalDiagnosticsReport
import com.fastmd.mobile.core.document.MarkdownDocument
import com.fastmd.mobile.core.document.MarkdownFileMetadata
import com.fastmd.mobile.core.document.MarkdownLoadResult
import com.fastmd.mobile.core.document.MobileDocumentHandle
import com.fastmd.mobile.core.document.MobilePlatform
import com.fastmd.mobile.core.document.RecentDocumentMetadata
import com.fastmd.mobile.core.error.FastMdErrorCode
import com.fastmd.mobile.core.markdown.StructuredMarkdownParser
import com.fastmd.mobile.core.navigation.AndroidDocumentNavStack
import com.fastmd.mobile.core.navigation.DirtyPromptDecision
import com.fastmd.mobile.core.navigation.DocumentSnapshotCache
import com.fastmd.mobile.core.navigation.NavAccess
import com.fastmd.mobile.core.navigation.NavDocument
import com.fastmd.mobile.core.navigation.NavEntry
import com.fastmd.mobile.core.navigation.NavigationGuard
import com.fastmd.mobile.core.navigation.NeutralCopyHtmlRenderer
import com.fastmd.mobile.core.navigation.RelativeLinkClassifier
import com.fastmd.mobile.core.navigation.SafeCopyFilenamePolicy
import com.fastmd.mobile.core.navigation.SaveCopyTicketCheck
import com.fastmd.mobile.core.navigation.SaveCopyTicketStore
import com.fastmd.mobile.core.navigation.ScrollAnchor
import com.fastmd.mobile.core.performance.AndroidPerformanceProfile
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.reader.ReaderUiState
import com.fastmd.mobile.core.render.MarkdownBlockId
import com.fastmd.mobile.core.render.MarkdownRenderModel
import com.fastmd.mobile.document.SafSourceIdentity
import com.fastmd.mobile.document.VerifiedSafTreeGrant
import com.fastmd.mobile.recovery.AndroidRecoveryDraft
import com.fastmd.mobile.recovery.AndroidRecoveryDraftSummary
import kotlinx.coroutines.CompletableDeferred
import java.io.File
import java.nio.charset.StandardCharsets

class FastMdReaderSessionViewModel : ViewModel() {
    val readerState = mutableStateOf<ReaderUiState>(ReaderUiState.Empty)
    val recentDocumentsState = mutableStateOf<List<RecentDocumentMetadata>>(emptyList())
    val fontTierState = mutableStateOf(FontTier.initial)
    val themeModeState = mutableStateOf(ReaderThemeMode.initial)
    val performanceProfileState = mutableStateOf(AndroidPerformanceProfile.ModernStandard)
    val showDiscardEditDialogState = mutableStateOf(false)
    val recoveryDraftSummaryState = mutableStateOf<AndroidRecoveryDraftSummary?>(null)
    val destinationState = mutableStateOf(MobileAppDestination.Library)
    val isSearchVisibleState = mutableStateOf(false)
    val statusNoticeState = mutableStateOf<String?>(null)
    val pendingExternalLinkState = mutableStateOf<String?>(null)
    val pendingFolderGrantState = mutableStateOf<PendingFolderGrantRequest?>(null)
    val scrollAnchorState = mutableStateOf(ScrollAnchor.Origin)
    val scrollRestoreGenerationState = mutableStateOf(0L)
    val diagnosticsReportState = mutableStateOf(
        LocalDiagnosticsReport.initial(MobilePlatform.Android, AndroidPerformanceProfile.ModernStandard),
    )

    val snapshotCache = DocumentSnapshotCache<CachedAndroidDocumentSnapshot>()
    val saveCopyTickets = SaveCopyTicketStore()
    var pendingSaveCopyTicketId: String? = null

    private var pendingDirtyDecision: CompletableDeferred<DirtyPromptDecision>? = null
    private var saveHandler: (suspend () -> Boolean)? = null
    private var restoreHandler: (suspend (NavEntry) -> NavDocument)? = null

    val navStack: AndroidDocumentNavStack = AndroidDocumentNavStack(
        guard = object : NavigationGuard {
            override fun isDirty(): Boolean = isCurrentlyDirty()
            override fun isSaving(): Boolean = readerState.value is ReaderUiState.Saving
            override suspend fun prompt(): DirtyPromptDecision {
                val deferred = CompletableDeferred<DirtyPromptDecision>()
                pendingDirtyDecision = deferred
                showDiscardEditDialogState.value = true
                return try {
                    deferred.await()
                } finally {
                    if (pendingDirtyDecision === deferred) pendingDirtyDecision = null
                    showDiscardEditDialogState.value = false
                }
            }

            override suspend fun save(): Boolean = saveHandler?.invoke() ?: false
            override fun capture(): ScrollAnchor = scrollAnchorState.value
            override suspend fun restore(entry: NavEntry): NavDocument =
                restoreHandler?.invoke(entry) ?: entry.toDocument()
        },
    )

    val navSnapshotState = mutableStateOf(navStack.snapshot())

    var activeHandle: MobileDocumentHandle? = null
        private set
    var activeMetadata: MarkdownFileMetadata? = null
        private set
    var activeContentSha256: String? = null
        private set
    var activeSafGrant: VerifiedSafTreeGrant? = null
        private set
    var activeBreadcrumbs: List<String> = emptyList()
        private set
    var activeLocalRootDir: File? = null
        private set

    private val verifiedTreeGrantsByAuthority = LinkedHashMap<String, VerifiedSafTreeGrant>()

    fun bindTransactionHandlers(
        onSaveBeforeTransition: suspend () -> Boolean,
        onVerifyRestore: (suspend (NavEntry) -> NavDocument)? = null,
    ) {
        saveHandler = onSaveBeforeTransition
        restoreHandler = onVerifyRestore
    }

    fun setActiveDocumentContext(
        result: MarkdownLoadResult.Loaded,
        safGrant: VerifiedSafTreeGrant? = null,
        breadcrumbs: List<String> = listOf(result.document.title),
        localRootDir: File? = null,
    ) {
        activeHandle = result.handle
        activeMetadata = result.metadata
        activeContentSha256 = SafeCopyFilenamePolicy.sha256Hex(result.document.source.toByteArray(StandardCharsets.UTF_8))
        activeSafGrant = safGrant
        activeBreadcrumbs = breadcrumbs
        activeLocalRootDir = localRootDir
    }

    fun clearActiveDocumentContext() {
        activeHandle = null
        activeMetadata = null
        activeContentSha256 = null
        activeSafGrant = null
        activeBreadcrumbs = emptyList()
        activeLocalRootDir = null
    }

    fun updateActiveMetadata(metadata: MarkdownFileMetadata, newSource: String? = null) {
        activeMetadata = metadata
        if (newSource != null) {
            val digest = SafeCopyFilenamePolicy.sha256Hex(newSource.toByteArray(StandardCharsets.UTF_8))
            activeContentSha256 = digest
            navStack.current?.let { currentEntry ->
                snapshotCache.invalidateDocument(currentEntry.documentKey)
                saveCopyTickets.invalidateForDocument(currentEntry.documentKey)
                navStack.updateCurrentDocument(currentEntry.toDocument().copy(revision = digest))
                syncNavSnapshot()
            }
        }
    }

    fun rememberSafTreeGrant(grant: VerifiedSafTreeGrant) {
        verifiedTreeGrantsByAuthority[grant.authority] = grant
        activeSafGrant = grant
        activeBreadcrumbs = grant.sourceBreadcrumbs
    }

    fun knownSafGrantForAuthority(authority: String?): VerifiedSafTreeGrant? =
        activeSafGrant?.takeIf { authority == null || it.authority == authority }
            ?: authority?.let { verifiedTreeGrantsByAuthority[it] }

    fun currentSourceIdentity(): SafSourceIdentity? {
        val handle = activeHandle ?: return null
        val metadata = activeMetadata ?: return null
        val digest = activeContentSha256 ?: return null
        return SafSourceIdentity(
            uri = handle.reference.rawReference,
            authority = handle.reference.authority,
            documentId = null,
            displayName = metadata.displayName ?: handle.displayName,
            sizeBytes = metadata.sizeBytes ?: 0L,
            contentSha256 = digest,
        )
    }

    suspend fun openRootLoaded(
        loaded: MarkdownLoadResult.Loaded,
        renderModel: MarkdownRenderModel,
        safGrant: VerifiedSafTreeGrant? = null,
        breadcrumbs: List<String> = listOf(loaded.document.title),
        localRootDir: File? = null,
    ): Boolean {
        val navDoc = buildNavDocumentForLoad(loaded, safGrant)
        if (!navStack.openRoot(navDoc)) return false
        applyCommittedLoaded(loaded, renderModel, navDoc, ScrollAnchor.Origin, safGrant, breadcrumbs, localRootDir)
        return true
    }

    suspend fun openNestedLoaded(
        loaded: MarkdownLoadResult.Loaded,
        renderModel: MarkdownRenderModel,
        fragment: String = "",
        safGrant: VerifiedSafTreeGrant? = null,
        breadcrumbs: List<String> = listOf(loaded.document.title),
        localRootDir: File? = null,
    ): Boolean {
        val navDoc = buildNavDocumentForLoad(loaded, safGrant)
        if (!navStack.navigateNested(navDoc)) return false
        val anchor = if (fragment.isNotBlank()) {
            val blockIdx = RelativeLinkClassifier.resolveAnchorBlockIndex(renderModel.blocks, fragment)
            if (blockIdx != null) {
                ScrollAnchor(blockIndex = blockIdx, offsetPx = 0, blockId = renderModel.blocks[blockIdx].id.value)
            } else {
                statusNoticeState.value = "Section '#$fragment' was not found."
                ScrollAnchor.Origin
            }
        } else {
            ScrollAnchor.Origin
        }
        applyCommittedLoaded(loaded, renderModel, navDoc, anchor, safGrant, breadcrumbs, localRootDir)
        return true
    }

    suspend fun navigateBack(coldReload: (suspend (NavEntry) -> MarkdownLoadResult)? = null): Boolean =
        navigateHistory(forward = false, coldReload = coldReload)

    suspend fun navigateForward(coldReload: (suspend (NavEntry) -> MarkdownLoadResult)? = null): Boolean =
        navigateHistory(forward = true, coldReload = coldReload)

    suspend fun closeReaderToLibrary(): Boolean {
        val closed = navStack.closeReader()
        if (!closed && navStack.current != null) return false
        clearActiveDocumentContext()
        isSearchVisibleState.value = false
        scrollAnchorState.value = ScrollAnchor.Origin
        readerState.value = ReaderUiState.Empty
        destinationState.value = MobileAppDestination.Library
        syncNavSnapshot()
        return true
    }

    private suspend fun navigateHistory(
        forward: Boolean,
        coldReload: (suspend (NavEntry) -> MarkdownLoadResult)?,
    ): Boolean {
        val moved = if (forward) navStack.goForward() else navStack.goBack()
        syncNavSnapshot()
        if (!moved) return false
        val entry = navStack.current ?: return false
        val key = DocumentSnapshotCache.snapshotKey(entry.toDocument())
        val cached = snapshotCache.get(key)
        if (cached != null) {
            restoreSnapshot(cached, entry)
            return true
        }
        val reloader = coldReload ?: return false
        return when (val result = reloader(entry)) {
            is MarkdownLoadResult.Loaded -> {
                val model = StructuredMarkdownParser.parse(
                    source = result.document.source,
                    documentBaseUri = result.handle.reference.rawReference,
                )
                val digest = SafeCopyFilenamePolicy.sha256Hex(result.document.source.toByteArray(StandardCharsets.UTF_8))
                val snapshot = CachedAndroidDocumentSnapshot(
                    document = result.document,
                    handle = result.handle,
                    metadata = result.metadata,
                    renderModel = model,
                    contentSha256 = digest,
                    safGrant = knownSafGrantForAuthority(result.handle.reference.authority),
                    breadcrumbs = listOf(result.document.title),
                )
                snapshotCache.put(key, snapshot, snapshot.accountedBytes, documentKey = entry.documentKey)
                restoreSnapshot(snapshot, entry)
                true
            }

            is MarkdownLoadResult.Failed -> {
                statusNoticeState.value = result.message
                false
            }
        }
    }

    private fun restoreSnapshot(snapshot: CachedAndroidDocumentSnapshot, entry: NavEntry) {
        activeHandle = snapshot.handle
        activeMetadata = snapshot.metadata
        activeContentSha256 = snapshot.contentSha256
        activeSafGrant = snapshot.safGrant
        activeBreadcrumbs = snapshot.breadcrumbs
        activeLocalRootDir = snapshot.localRootDir
        isSearchVisibleState.value = false
        statusNoticeState.value = null
        scrollAnchorState.value = entry.anchor
        scrollRestoreGenerationState.value += 1L
        val ready = ReaderUiState.Ready(
            document = snapshot.document,
            renderModel = snapshot.renderModel,
            fontTier = fontTierState.value,
            scrollBlockId = entry.anchor.blockId?.let(::MarkdownBlockId),
            scrollAnchor = entry.anchor,
            visitId = entry.visitId,
        )
        readerState.value = if (entry.access == NavAccess.Read || !snapshot.document.isWritable) {
            ReaderUiState.ReadOnly(ready = ready, reason = "Opened read-only")
        } else {
            ready
        }
        destinationState.value = MobileAppDestination.Reader
        syncNavSnapshot()
    }

    private fun applyCommittedLoaded(
        loaded: MarkdownLoadResult.Loaded,
        renderModel: MarkdownRenderModel,
        navDoc: NavDocument,
        anchor: ScrollAnchor,
        safGrant: VerifiedSafTreeGrant?,
        breadcrumbs: List<String>,
        localRootDir: File?,
    ) {
        setActiveDocumentContext(loaded, safGrant, breadcrumbs, localRootDir)
        recordLoadedDocument(loaded)
        val snapshot = CachedAndroidDocumentSnapshot(
            document = loaded.document,
            handle = loaded.handle,
            metadata = loaded.metadata,
            renderModel = renderModel,
            contentSha256 = activeContentSha256 ?: navDoc.revision,
            safGrant = safGrant,
            breadcrumbs = breadcrumbs,
            localRootDir = localRootDir,
        )
        snapshotCache.put(DocumentSnapshotCache.snapshotKey(navDoc), snapshot, snapshot.accountedBytes, navDoc.documentKey)
        isSearchVisibleState.value = false
        scrollAnchorState.value = anchor
        scrollRestoreGenerationState.value += 1L
        val ready = ReaderUiState.Ready(
            document = loaded.document,
            renderModel = renderModel,
            fontTier = fontTierState.value,
            scrollBlockId = anchor.blockId?.let(::MarkdownBlockId),
            scrollAnchor = anchor,
            visitId = navStack.current?.visitId,
        )
        readerState.value = wrapAccessState(ready)
        destinationState.value = MobileAppDestination.Reader
        syncNavSnapshot()
    }

    fun seekToFragment(fragment: String): Boolean {
        val ready = currentReadyState() ?: return false
        val targetIndex = RelativeLinkClassifier.resolveAnchorBlockIndex(ready.renderModel.blocks, fragment)
        if (targetIndex == null) {
            statusNoticeState.value = "Section '#$fragment' was not found."
            return false
        }
        val block = ready.renderModel.blocks[targetIndex]
        updateScrollAnchor(ScrollAnchor(blockIndex = targetIndex, offsetPx = 0, blockId = block.id.value))
        scrollRestoreGenerationState.value += 1L
        return true
    }

    fun stageNeutralSaveCopy(
        extension: String = SafeCopyFilenamePolicy.DEFAULT_EXTENSION,
        mediaType: String = SafeCopyFilenamePolicy.DEFAULT_MEDIA_TYPE,
    ): SaveCopyTicketCheck {
        val ready = currentReadyState()
            ?: return SaveCopyTicketCheck.Rejected("Open a Markdown document before saving a copy.")
        val entry = navStack.current
        val docKey = entry?.documentKey ?: activeHandle?.id?.value ?: ready.document.title
        val revision = entry?.revision
            ?: activeContentSha256
            ?: SafeCopyFilenamePolicy.sha256Hex(ready.document.source.toByteArray(StandardCharsets.UTF_8))
        val bytes = NeutralCopyHtmlRenderer.renderDocumentHtml(ready.document.title, ready.document.source)
        val staged = saveCopyTickets.stage(ready.document.title, bytes, docKey, revision, mediaType, extension)
        if (staged is SaveCopyTicketCheck.Valid) pendingSaveCopyTicketId = staged.ticket.ticketId
        return staged
    }

    fun stagePdfSaveCopy(renderPdf: (title: String, markdownSource: String) -> ByteArray): SaveCopyTicketCheck {
        val ready = currentReadyState()
            ?: return SaveCopyTicketCheck.Rejected("Open a Markdown document before exporting PDF.")
        val entry = navStack.current
        val docKey = entry?.documentKey ?: activeHandle?.id?.value ?: ready.document.title
        val revision = entry?.revision
            ?: activeContentSha256
            ?: SafeCopyFilenamePolicy.sha256Hex(ready.document.source.toByteArray(StandardCharsets.UTF_8))
        val bytes = renderPdf(ready.document.title, ready.document.source)
        val staged = saveCopyTickets.stage(ready.document.title, bytes, docKey, revision, "application/pdf", ".pdf")
        if (staged is SaveCopyTicketCheck.Valid) pendingSaveCopyTicketId = staged.ticket.ticketId
        return staged
    }

    fun onTrimMemory(level: Int) {
        val activeKey = navStack.current?.let { DocumentSnapshotCache.snapshotKey(it.toDocument()) }
        snapshotCache.onTrimMemory(level = level, activeKey = activeKey)
    }

    fun onLowMemory() = snapshotCache.onLowMemory()

    fun setPerformanceProfile(profile: AndroidPerformanceProfile) {
        performanceProfileState.value = profile
        diagnosticsReportState.value = diagnosticsReportState.value.copy(deviceClass = profile)
    }

    fun recordLoadedDocument(result: MarkdownLoadResult.Loaded) {
        diagnosticsReportState.value = diagnosticsReportState.value.withDocument(
            metadata = result.metadata,
            origin = result.origin,
            writable = result.document.isWritable,
        )
    }

    fun recordFailure(code: FastMdErrorCode) {
        diagnosticsReportState.value = diagnosticsReportState.value.withoutDocument(errorCategory = code.category)
    }

    fun recordParseSuccess(durationMillis: Long, blockCount: Int) {
        diagnosticsReportState.value = diagnosticsReportState.value.copy(
            parse = DiagnosticsOperation(DiagnosticsOperationStatus.Pass, durationMillis, blockCount),
            render = DiagnosticsOperation(DiagnosticsOperationStatus.Pass, itemCount = blockCount),
            lastErrorCategory = null,
        )
    }

    fun recordSearchSuccess(durationMillis: Long, resultCount: Int) {
        diagnosticsReportState.value = diagnosticsReportState.value.copy(
            search = DiagnosticsOperation(DiagnosticsOperationStatus.Pass, durationMillis, resultCount),
            lastErrorCategory = null,
        )
    }

    fun recordSaveSuccess(durationMillis: Long, metadata: MarkdownFileMetadata) {
        diagnosticsReportState.value = diagnosticsReportState.value.copy(
            fileSizeBucket = DiagnosticsFileSizeBucket.fromBytes(metadata.sizeBytes),
            save = DiagnosticsOperation(DiagnosticsOperationStatus.Pass, durationMillis),
            lastErrorCategory = null,
        )
    }

    fun recordSaveFailure(durationMillis: Long, code: FastMdErrorCode) {
        diagnosticsReportState.value = diagnosticsReportState.value.copy(
            save = DiagnosticsOperation(DiagnosticsOperationStatus.Failed, durationMillis),
            lastErrorCategory = code.category,
        )
    }

    fun updateVisibleBlock(blockId: MarkdownBlockId) {
        val updatedAnchor = scrollAnchorState.value.copy(blockId = blockId.value)
        scrollAnchorState.value = updatedAnchor
        readerState.value = when (val state = readerState.value) {
            is ReaderUiState.Ready -> state.copy(scrollBlockId = blockId, scrollAnchor = updatedAnchor)
            is ReaderUiState.Searching -> state.copy(ready = state.ready.copy(scrollBlockId = blockId, scrollAnchor = updatedAnchor))
            is ReaderUiState.ReadOnly -> state.copy(ready = state.ready.copy(scrollBlockId = blockId, scrollAnchor = updatedAnchor))
            else -> state
        }
    }

    fun updateScrollAnchor(anchor: ScrollAnchor) {
        scrollAnchorState.value = anchor
        navStack.updateCurrentAnchor(anchor)
        val blockId = anchor.blockId?.let(::MarkdownBlockId)
        readerState.value = when (val state = readerState.value) {
            is ReaderUiState.Ready -> state.copy(scrollBlockId = blockId ?: state.scrollBlockId, scrollAnchor = anchor)
            is ReaderUiState.Searching -> state.copy(ready = state.ready.copy(scrollBlockId = blockId ?: state.ready.scrollBlockId, scrollAnchor = anchor))
            is ReaderUiState.ReadOnly -> state.copy(ready = state.ready.copy(scrollBlockId = blockId ?: state.ready.scrollBlockId, scrollAnchor = anchor))
            else -> state
        }
    }

    fun isCurrentlyDirty(): Boolean = when (val state = readerState.value) {
        is ReaderUiState.EditingSource -> state.isDirty
        is ReaderUiState.EditingBlock -> state.isDirty
        else -> false
    }

    fun canSaveCurrentEdit(): Boolean = when (val state = readerState.value) {
        is ReaderUiState.EditingSource -> state.isDirty && state.document.isWritable
        is ReaderUiState.EditingBlock -> state.isDirty && state.document.isWritable
        else -> false
    }

    fun handleBackNavigation(): Boolean {
        if (pendingExternalLinkState.value != null) {
            pendingExternalLinkState.value = null
            return true
        }
        if (pendingFolderGrantState.value != null) {
            pendingFolderGrantState.value = null
            return true
        }
        if (destinationState.value == MobileAppDestination.Settings) {
            destinationState.value = if (readerState.value == ReaderUiState.Empty) MobileAppDestination.Library else MobileAppDestination.Reader
            return true
        }
        if (isSearchVisibleState.value && readerState.value !is ReaderUiState.Searching) {
            isSearchVisibleState.value = false
            return true
        }
        return when (val current = readerState.value) {
            ReaderUiState.Empty -> false
            is ReaderUiState.Searching -> {
                isSearchVisibleState.value = false
                readerState.value = wrapAccessState(current.ready)
                true
            }
            is ReaderUiState.Saving -> true
            is ReaderUiState.EditingBlock -> {
                if (current.isDirty) showDiscardEditDialogState.value = true else readerState.value = wrapAccessState(readyFor(current.document, current.fontTier))
                true
            }
            is ReaderUiState.EditingSource -> {
                if (current.isDirty) showDiscardEditDialogState.value = true else readerState.value = wrapAccessState(readyFor(current.document, current.fontTier))
                true
            }
            is ReaderUiState.ReadOnly, is ReaderUiState.Ready, is ReaderUiState.Error,
            is ReaderUiState.Loading, is ReaderUiState.PermissionLost, is ReaderUiState.Rendering,
            -> {
                clearActiveDocumentContext()
                isSearchVisibleState.value = false
                readerState.value = ReaderUiState.Empty
                destinationState.value = MobileAppDestination.Library
                true
            }
        }
    }

    fun beginSourceEdit() {
        val ready = currentReadyState() ?: return
        if (!ready.document.isWritable) {
            statusNoticeState.value = "Document is read-only."
            return
        }
        isSearchVisibleState.value = false
        readerState.value = ReaderUiState.EditingSource(ready.document, ready.document.source, ready.fontTier, isDirty = false)
    }

    fun beginBlockEdit(blockId: MarkdownBlockId) {
        val ready = currentReadyState() ?: return
        if (!ready.document.isWritable) {
            statusNoticeState.value = "Document is read-only."
            return
        }
        val block = ready.renderModel.blocks.firstOrNull { it.id == blockId } ?: return
        val range = block.sourceRange
        if (range.endOffsetExclusive > ready.document.source.length) return
        val blockSource = ready.document.source.substring(range.startOffset, range.endOffsetExclusive)
        isSearchVisibleState.value = false
        readerState.value = ReaderUiState.EditingBlock(ready.document, block.id, range, blockSource, blockSource, ready.fontTier, isDirty = false)
    }

    fun updateSourceDraft(draftSource: String) {
        val editing = readerState.value as? ReaderUiState.EditingSource ?: return
        readerState.value = editing.copy(draftSource = draftSource, isDirty = draftSource != editing.document.source)
    }

    fun updateBlockDraft(draftSource: String) {
        val editing = readerState.value as? ReaderUiState.EditingBlock ?: return
        readerState.value = editing.copy(draftSource = draftSource, isDirty = draftSource != editing.originalBlockSource)
    }

    fun cancelSourceEdit() {
        val editing = readerState.value as? ReaderUiState.EditingSource ?: return
        if (editing.isDirty) showDiscardEditDialogState.value = true else readerState.value = wrapAccessState(readyFor(editing.document, editing.fontTier))
    }

    fun cancelBlockEdit() {
        val editing = readerState.value as? ReaderUiState.EditingBlock ?: return
        if (editing.isDirty) showDiscardEditDialogState.value = true else readerState.value = wrapAccessState(readyFor(editing.document, editing.fontTier))
    }

    fun keepEditing() {
        showDiscardEditDialogState.value = false
        pendingDirtyDecision?.complete(DirtyPromptDecision.Cancel)
        pendingDirtyDecision = null
    }

    fun confirmSaveBeforeNavigation() {
        showDiscardEditDialogState.value = false
        pendingDirtyDecision?.complete(DirtyPromptDecision.Save)
        pendingDirtyDecision = null
    }

    fun discardEdits() {
        showDiscardEditDialogState.value = false
        pendingDirtyDecision?.complete(DirtyPromptDecision.Discard)
        pendingDirtyDecision = null
        readerState.value = when (val state = readerState.value) {
            is ReaderUiState.EditingBlock -> wrapAccessState(readyFor(state.document, state.fontTier))
            is ReaderUiState.EditingSource -> wrapAccessState(readyFor(state.document, state.fontTier))
            else -> state
        }
    }

    fun restoreFailedSourceSave(document: MarkdownDocument, draftSource: String, fontTier: FontTier, errorMessage: String) {
        readerState.value = ReaderUiState.EditingSource(document, draftSource, fontTier, draftSource != document.source, errorMessage)
    }

    fun restoreFailedBlockSave(editing: ReaderUiState.EditingBlock, errorMessage: String) {
        readerState.value = editing.copy(isDirty = editing.draftSource != editing.originalBlockSource, saveErrorMessage = errorMessage)
    }

    fun createRecoveryDraft(): AndroidRecoveryDraft? =
        buildRecoveryDraftFromState(activeHandle, activeMetadata, readerState.value)

    fun currentReadyState(): ReaderUiState.Ready? = when (val state = readerState.value) {
        is ReaderUiState.Ready -> state
        is ReaderUiState.Searching -> state.ready
        is ReaderUiState.ReadOnly -> state.ready
        else -> null
    }

    private fun wrapAccessState(ready: ReaderUiState.Ready): ReaderUiState =
        if (!ready.document.isWritable) ReaderUiState.ReadOnly(ready = ready, reason = "Opened read-only") else ready

    private fun syncNavSnapshot() {
        navSnapshotState.value = navStack.snapshot()
    }

    private fun readyFor(document: MarkdownDocument, fontTier: FontTier): ReaderUiState.Ready =
        ReaderUiState.Ready(
            document = document,
            renderModel = StructuredMarkdownParser.parse(document.source),
            fontTier = fontTier,
            scrollAnchor = scrollAnchorState.value,
            visitId = navStack.current?.visitId,
        )
}
