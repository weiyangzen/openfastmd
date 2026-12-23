package com.fastmd.mobile

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.reader.ReaderUiState
import com.fastmd.mobile.document.AndroidDocumentEntry
import com.fastmd.mobile.document.AndroidDocumentEntryParser
import com.fastmd.mobile.document.AndroidMarkdownDocumentLoader
import com.fastmd.mobile.document.OpenDocumentTreeWithFlagsContract
import com.fastmd.mobile.document.OpenDocumentWithFlagsContract
import com.fastmd.mobile.feature.reader.RecoveryDraftPrompt
import com.fastmd.mobile.performance.AndroidRuntimeProfileProvider
import com.fastmd.mobile.preferences.AndroidReaderPreferenceStore
import com.fastmd.mobile.recent.AndroidRecentDocumentStore
import com.fastmd.mobile.recovery.AndroidRecoveryDraftStore
import com.fastmd.mobile.recovery.AndroidRecoveryDraftSummary
import com.fastmd.mobile.session.FastMdReaderSessionViewModel
import com.fastmd.mobile.session.MobileAppDestination
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private lateinit var recentDocumentStore: AndroidRecentDocumentStore
    private lateinit var readerPreferenceStore: AndroidReaderPreferenceStore
    private lateinit var recoveryDraftStore: AndroidRecoveryDraftStore
    private lateinit var session: FastMdReaderSessionViewModel
    private lateinit var coordinator: AndroidReaderActionCoordinator

    private val openDocument = registerForActivityResult(OpenDocumentWithFlagsContract()) { picked ->
        if (picked != null) {
            coordinator.loadSafDocument(uri = picked.uri, flags = picked.flags)
        }
    }

    private val openDocumentTree = registerForActivityResult(OpenDocumentTreeWithFlagsContract()) { picked ->
        if (picked != null) {
            coordinator.handleFolderTreeGranted(treeUri = picked.uri, flags = picked.flags)
        } else {
            session.pendingFolderGrantState.value = null
        }
    }

    private val createCopyDocument = registerForActivityResult(
        ActivityResultContracts.CreateDocument("text/html"),
    ) { destinationUri ->
        coordinator.handleSaveCopyDestination(destinationUri)
    }

    private val createPdfCopyDocument = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/pdf"),
    ) { destinationUri ->
        coordinator.handleSaveCopyDestination(destinationUri)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        session = ViewModelProvider(this)[FastMdReaderSessionViewModel::class.java]
        val documentLoader = AndroidMarkdownDocumentLoader(applicationContext)
        recentDocumentStore = AndroidRecentDocumentStore(applicationContext)
        readerPreferenceStore = AndroidReaderPreferenceStore(applicationContext)
        recoveryDraftStore = AndroidRecoveryDraftStore(applicationContext)
        coordinator = AndroidReaderActionCoordinator(
            appContext = applicationContext,
            scope = lifecycleScope,
            session = session,
            documentLoader = documentLoader,
            recentDocumentStore = recentDocumentStore,
            recoveryDraftStore = recoveryDraftStore,
            onLaunchCreateCopy = { suggestedName -> createCopyDocument.launch(suggestedName) },
            onLaunchCreatePdfCopy = { suggestedName -> createPdfCopyDocument.launch(suggestedName) },
            onLaunchShareIntent = { shareIntent -> startActivity(shareIntent) },
        )
        session.setPerformanceProfile(AndroidRuntimeProfileProvider.select(this))
        session.bindTransactionHandlers(onSaveBeforeTransition = coordinator::saveActiveDraftSuspend)

        lifecycleScope.launch {
            recentDocumentStore.recentDocuments.collect { session.recentDocumentsState.value = it }
        }
        lifecycleScope.launch {
            readerPreferenceStore.fontTier.collect { fontTier ->
                session.fontTierState.value = fontTier
                session.readerState.value = session.readerState.value.withFontTier(fontTier)
            }
        }
        lifecycleScope.launch {
            readerPreferenceStore.themeMode.collect { session.themeModeState.value = it }
        }
        if (savedInstanceState == null || session.readerState.value == ReaderUiState.Empty) {
            handleEntryIntent(intent)
        }
        lifecycleScope.launch {
            session.recoveryDraftSummaryState.value = recoveryDraftStore.readSummary()
        }

        setContent {
            val state by remember { session.readerState }
            val destination by remember { session.destinationState }
            val navSnapshot by remember { session.navSnapshotState }
            val recentDocuments by remember { session.recentDocumentsState }
            val fontTier by remember { session.fontTierState }
            val themeMode by remember { session.themeModeState }
            val performanceProfile by remember { session.performanceProfileState }
            val isSearchBarVisible by remember { session.isSearchVisibleState }
            val scrollRestoreGeneration by remember { session.scrollRestoreGenerationState }
            val statusNotice by remember { session.statusNoticeState }
            val showDiscardEditDialog by remember { session.showDiscardEditDialogState }
            val recoveryDraftSummary by remember { session.recoveryDraftSummaryState }
            val diagnosticsReport by remember { session.diagnosticsReportState }
            val pendingExternalLink by remember { session.pendingExternalLinkState }
            val pendingFolderGrant by remember { session.pendingFolderGrantState }

            FastMdApp(
                readerState = state,
                destination = destination,
                navSnapshot = navSnapshot,
                recentDocuments = recentDocuments,
                recoveryDraftPrompt = recoveryDraftSummary?.toRecoveryDraftPrompt(),
                diagnosticsReport = diagnosticsReport,
                currentFontTier = fontTier,
                currentThemeMode = themeMode,
                performanceProfile = performanceProfile,
                isSearchBarVisible = isSearchBarVisible,
                scrollRestoreGeneration = scrollRestoreGeneration,
                statusNotice = statusNotice,
                showDiscardEditDialog = showDiscardEditDialog,
                canSaveCurrentEdit = session.canSaveCurrentEdit(),
                pendingExternalLink = pendingExternalLink,
                pendingFolderGrant = pendingFolderGrant,
                onOpenDocument = { openDocument.launch(MARKDOWN_MIME_TYPES) },
                onOpenRecent = coordinator::loadRecentDocument,
                onNavigateBack = coordinator::triggerHistoryBack,
                onNavigateForward = coordinator::triggerHistoryForward,
                onOpenLibrary = { lifecycleScope.launch { session.closeReaderToLibrary() } },
                onOpenSettings = { session.destinationState.value = MobileAppDestination.Settings },
                onToggleSearch = coordinator::toggleSearchBar,
                onFontTierSelected = ::setFontTier,
                onThemeModeSelected = ::setThemeMode,
                onSearchQueryChanged = coordinator::setSearchQuery,
                onSearchPrevious = coordinator::selectPreviousSearchResult,
                onSearchNext = coordinator::selectNextSearchResult,
                onSearchClear = coordinator::clearSearch,
                onVisibleBlockChanged = session::updateVisibleBlock,
                onScrollAnchorChanged = session::updateScrollAnchor,
                onLinkActivated = coordinator::handleActivatedLink,
                onEditSource = session::beginSourceEdit,
                onEditBlock = session::beginBlockEdit,
                onSourceDraftChanged = { draft ->
                    session.updateSourceDraft(draft)
                    coordinator.persistRecoveryDraft()
                },
                onSaveSource = { lifecycleScope.launch { coordinator.saveActiveDraftSuspend() } },
                onCancelSourceEdit = {
                    session.cancelSourceEdit()
                    coordinator.persistRecoveryDraft()
                },
                onBlockDraftChanged = { draft ->
                    session.updateBlockDraft(draft)
                    coordinator.persistRecoveryDraft()
                },
                onSaveBlock = { lifecycleScope.launch { coordinator.saveActiveDraftSuspend() } },
                onCancelBlockEdit = {
                    session.cancelBlockEdit()
                    coordinator.persistRecoveryDraft()
                },
                onSaveCopy = coordinator::startSaveCopyFlow,
                onSavePdfCopy = coordinator::startSavePdfCopyFlow,
                onShareCopy = coordinator::startShareCopyFlow,
                onRestoreRecoveryDraft = coordinator::restoreRecoveryDraft,
                onDeleteRecoveryDraft = coordinator::clearRecoveryDraft,
                onKeepEditing = session::keepEditing,
                onConfirmSaveBeforeNav = session::confirmSaveBeforeNavigation,
                onDiscardEdits = {
                    session.discardEdits()
                    coordinator.clearRecoveryDraft()
                },
                onConfirmExternalLink = ::openExternalUrlInBrowser,
                onDismissExternalLink = { session.pendingExternalLinkState.value = null },
                onConfirmFolderGrant = { openDocumentTree.launch(null) },
                onDismissFolderGrant = { session.pendingFolderGrantState.value = null },
                onDismissNotice = { session.statusNoticeState.value = null },
                onHardwareBack = coordinator::handleHardwareBack,
            )
        }
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (::session.isInitialized) session.onTrimMemory(level)
    }

    override fun onLowMemory() {
        super.onLowMemory()
        if (::session.isInitialized) session.onLowMemory()
    }

    override fun onStop() {
        if (::coordinator.isInitialized) coordinator.persistRecoveryDraft()
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleEntryIntent(intent)
    }

    private fun handleEntryIntent(intent: Intent?) {
        val entry = AndroidDocumentEntryParser.parse(intent)
        if (entry != AndroidDocumentEntry.Launcher) {
            coordinator.loadRootEntry(entry = entry, loadingLabel = intent?.data?.lastPathSegment)
        }
    }

    private fun setFontTier(fontTier: FontTier) {
        session.fontTierState.value = fontTier
        session.readerState.value = session.readerState.value.withFontTier(fontTier)
        lifecycleScope.launch { readerPreferenceStore.setFontTier(fontTier) }
    }

    private fun setThemeMode(themeMode: ReaderThemeMode) {
        session.themeModeState.value = themeMode
        lifecycleScope.launch { readerPreferenceStore.setThemeMode(themeMode) }
    }

    private fun openExternalUrlInBrowser(url: String) {
        session.pendingExternalLinkState.value = null
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: Exception) {
            session.statusNoticeState.value = "No browser is available to open this link."
        }
    }

    private fun ReaderUiState.withFontTier(fontTier: FontTier): ReaderUiState = when (this) {
        ReaderUiState.Empty, is ReaderUiState.Loading, is ReaderUiState.Error,
        is ReaderUiState.PermissionLost, is ReaderUiState.Saving,
        -> this
        is ReaderUiState.Rendering -> copy(fontTier = fontTier)
        is ReaderUiState.Ready -> copy(fontTier = fontTier)
        is ReaderUiState.ReadOnly -> copy(ready = ready.copy(fontTier = fontTier))
        is ReaderUiState.Searching -> copy(ready = ready.copy(fontTier = fontTier))
        is ReaderUiState.EditingSource -> copy(fontTier = fontTier)
        is ReaderUiState.EditingBlock -> copy(fontTier = fontTier)
    }

    private fun AndroidRecoveryDraftSummary.toRecoveryDraftPrompt(): RecoveryDraftPrompt =
        RecoveryDraftPrompt(label = "Unsaved ${mode.name.lowercase()} draft", title = title)

    private companion object {
        val MARKDOWN_MIME_TYPES = arrayOf("text/markdown", "text/x-markdown", "text/plain", "*/*")
    }
}
