package com.fastmd.mobile.feature.library

import com.fastmd.mobile.core.search.HistoryEntry
import com.fastmd.mobile.core.search.HistoryStore
import com.fastmd.mobile.core.search.ZenReaderChromeConfiguration
import com.fastmd.mobile.feature.history.HistoryDrawerController
import com.fastmd.mobile.feature.history.HistoryDrawerUiState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class LibraryUiState(
    val historyDrawerState: HistoryDrawerUiState = HistoryDrawerUiState(),
    val chromeConfiguration: ZenReaderChromeConfiguration = ZenReaderChromeConfiguration.Phase2Quiet,
) {
    val isHistoryCollapsed: Boolean
        get() = historyDrawerState.isCollapsed

    val entryCount: Int
        get() = historyDrawerState.entries.size

    val missingCount: Int
        get() = historyDrawerState.entries.count { it.missing }
}

/**
 * Coordinates the quiet library surface and its collapsed-by-default offline history drawer.
 */
class LibraryController(
    val store: HistoryStore,
    private val chromeConfiguration: ZenReaderChromeConfiguration = ZenReaderChromeConfiguration.Phase2Quiet,
) {
    val drawerController: HistoryDrawerController = HistoryDrawerController(
        store = store,
        configuration = chromeConfiguration,
    )

    private val _uiState = MutableStateFlow(snapshot())
    val uiState: StateFlow<LibraryUiState> = _uiState.asStateFlow()

    val currentState: LibraryUiState
        get() = _uiState.value

    fun refresh() {
        drawerController.refresh()
        syncSnapshot()
    }

    fun toggleHistoryPanel() {
        drawerController.togglePresentation()
        syncSnapshot()
    }

    fun expandHistoryPanel() {
        drawerController.expand()
        syncSnapshot()
    }

    fun collapseHistoryPanel() {
        drawerController.collapse()
        syncSnapshot()
    }

    fun onQueryChange(rawQuery: String) {
        drawerController.onQueryChange(rawQuery)
        syncSnapshot()
    }

    fun clearSearch() {
        drawerController.clearSearch()
        syncSnapshot()
    }

    fun selectEntry(
        entry: HistoryEntry,
        onOpenPresent: (HistoryEntry) -> Unit,
    ) {
        drawerController.selectEntry(entry, onOpenPresent)
        syncSnapshot()
    }

    fun dismissMissingNotice() {
        drawerController.dismissMissingNotice()
        syncSnapshot()
    }

    fun requestClearHistory() {
        drawerController.requestClearHistory()
        syncSnapshot()
    }

    fun cancelClearHistory() {
        drawerController.cancelClearHistory()
        syncSnapshot()
    }

    fun confirmClearHistory() {
        drawerController.confirmClearHistory()
        syncSnapshot()
    }

    private fun snapshot(): LibraryUiState =
        LibraryUiState(
            historyDrawerState = drawerController.currentState,
            chromeConfiguration = chromeConfiguration,
        )

    private fun syncSnapshot() {
        _uiState.value = snapshot()
    }
}
