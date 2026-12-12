package com.fastmd.mobile.feature.history

import com.fastmd.mobile.core.search.HistoryEntry
import com.fastmd.mobile.core.search.HistoryPanelPresentation
import com.fastmd.mobile.core.search.HistoryStore
import com.fastmd.mobile.core.search.ZenReaderChromeConfiguration
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

object HistoryQueryInputPolicy {
    private const val MAX_QUERY_LENGTH = 256

    fun sanitize(raw: String): String {
        if (raw.isEmpty()) return ""
        val sb = StringBuilder(minOf(raw.length, MAX_QUERY_LENGTH))
        for (ch in raw) {
            if (sb.length >= MAX_QUERY_LENGTH) break
            if (!ch.isISOControl()) {
                sb.append(ch)
            }
        }
        return sb.toString()
    }
}

object HistoryKeyboardNavigator {
    fun coerceSelection(
        selectedIndex: Int?,
        itemCount: Int,
        isSelectable: (Int) -> Boolean = { true },
    ): Int? {
        if (itemCount <= 0) return null
        if (selectedIndex != null && selectedIndex in 0 until itemCount && isSelectable(selectedIndex)) {
            return selectedIndex
        }
        return (0 until itemCount).firstOrNull(isSelectable)
    }

    fun moveNext(
        selectedIndex: Int?,
        itemCount: Int,
        isSelectable: (Int) -> Boolean = { true },
    ): Int? {
        val current = coerceSelection(selectedIndex, itemCount, isSelectable) ?: return null
        return ((current + 1) until itemCount).firstOrNull(isSelectable) ?: current
    }

    fun movePrevious(
        selectedIndex: Int?,
        itemCount: Int,
        isSelectable: (Int) -> Boolean = { true },
    ): Int? {
        val current = coerceSelection(selectedIndex, itemCount, isSelectable) ?: return null
        return ((current - 1) downTo 0).firstOrNull(isSelectable) ?: current
    }

    fun moveFirst(
        itemCount: Int,
        isSelectable: (Int) -> Boolean = { true },
    ): Int? = (0 until itemCount).firstOrNull(isSelectable)

    fun moveLast(
        itemCount: Int,
        isSelectable: (Int) -> Boolean = { true },
    ): Int? = ((itemCount - 1) downTo 0).firstOrNull(isSelectable)
}

data class HistoryDrawerUiState(
    val presentation: HistoryPanelPresentation = HistoryPanelPresentation.Collapsed,
    val query: String = "",
    val entries: List<HistoryEntry> = emptyList(),
    val displayedEntries: List<HistoryEntry> = emptyList(),
    val selectedIndex: Int? = null,
    val confirmClearPresented: Boolean = false,
    val missingNoticeEntry: HistoryEntry? = null,
    val configuration: ZenReaderChromeConfiguration = ZenReaderChromeConfiguration.Phase2Quiet,
) {
    val isCollapsed: Boolean
        get() = presentation == HistoryPanelPresentation.Collapsed

    val isClearEnabled: Boolean
        get() = entries.isNotEmpty()

    val emptyStateMessage: String
        get() = if (query.trim().isEmpty()) {
            configuration.historyEmptyTitle
        } else {
            configuration.historyNoResultsTitle
        }
}

/**
 * State coordinator for the offline history drawer backed by [HistoryStore].
 */
class HistoryDrawerController(
    val store: HistoryStore,
    private val configuration: ZenReaderChromeConfiguration = ZenReaderChromeConfiguration.Phase2Quiet,
    private val resultLimit: Int = 25,
) {
    private val _uiState = MutableStateFlow(buildInitialState())
    val uiState: StateFlow<HistoryDrawerUiState> = _uiState.asStateFlow()

    val currentState: HistoryDrawerUiState
        get() = _uiState.value

    private fun buildInitialState(): HistoryDrawerUiState {
        val initialEntries = store.refreshAvailability()
        return HistoryDrawerUiState(
            presentation = store.panelPresentation.value,
            entries = initialEntries,
            displayedEntries = initialEntries,
            selectedIndex = HistoryKeyboardNavigator.coerceSelection(null, initialEntries.size),
            configuration = configuration,
        )
    }

    fun refresh() {
        val refreshed = store.refreshAvailability()
        val current = _uiState.value
        val displayed = computeDisplayed(current.query, refreshed)
        _uiState.value = current.copy(
            presentation = store.panelPresentation.value,
            entries = refreshed,
            displayedEntries = displayed,
            selectedIndex = HistoryKeyboardNavigator.coerceSelection(current.selectedIndex, displayed.size),
        )
    }

    fun expand() {
        store.setPanelPresentation(HistoryPanelPresentation.Expanded)
        refresh()
    }

    fun collapse() {
        store.setPanelPresentation(HistoryPanelPresentation.Collapsed)
        _uiState.value = _uiState.value.copy(
            presentation = HistoryPanelPresentation.Collapsed,
            confirmClearPresented = false,
        )
    }

    fun togglePresentation() {
        if (_uiState.value.isCollapsed) expand() else collapse()
    }

    fun onQueryChange(rawQuery: String) {
        val sanitized = HistoryQueryInputPolicy.sanitize(rawQuery)
        val refreshed = store.refreshAvailability()
        val displayed = computeDisplayed(sanitized, refreshed)
        _uiState.value = _uiState.value.copy(
            query = sanitized,
            entries = refreshed,
            displayedEntries = displayed,
            selectedIndex = HistoryKeyboardNavigator.coerceSelection(null, displayed.size),
        )
    }

    fun clearSearch() {
        onQueryChange("")
    }

    fun selectEntry(
        entry: HistoryEntry,
        onOpenPresent: (HistoryEntry) -> Unit,
    ) {
        val refreshedEntry = store.entry(entry.id) ?: entry
        if (refreshedEntry.missing) {
            _uiState.value = _uiState.value.copy(
                entries = store.currentEntries,
                displayedEntries = computeDisplayed(_uiState.value.query, store.currentEntries),
                missingNoticeEntry = refreshedEntry,
            )
        } else {
            onOpenPresent(refreshedEntry)
        }
    }

    fun dismissMissingNotice() {
        _uiState.value = _uiState.value.copy(missingNoticeEntry = null)
    }

    fun requestClearHistory() {
        if (_uiState.value.isClearEnabled) {
            _uiState.value = _uiState.value.copy(confirmClearPresented = true)
        }
    }

    fun cancelClearHistory() {
        _uiState.value = _uiState.value.copy(confirmClearPresented = false)
    }

    fun confirmClearHistory() {
        store.clear()
        _uiState.value = _uiState.value.copy(
            query = "",
            entries = emptyList(),
            displayedEntries = emptyList(),
            selectedIndex = null,
            confirmClearPresented = false,
            missingNoticeEntry = null,
        )
    }

    fun moveSelectionNext() {
        val current = _uiState.value
        val next = HistoryKeyboardNavigator.moveNext(current.selectedIndex, current.displayedEntries.size)
        _uiState.value = current.copy(selectedIndex = next)
    }

    fun moveSelectionPrevious() {
        val current = _uiState.value
        val prev = HistoryKeyboardNavigator.movePrevious(current.selectedIndex, current.displayedEntries.size)
        _uiState.value = current.copy(selectedIndex = prev)
    }

    fun moveSelectionFirst() {
        val current = _uiState.value
        val first = HistoryKeyboardNavigator.moveFirst(current.displayedEntries.size)
        _uiState.value = current.copy(selectedIndex = first)
    }

    fun moveSelectionLast() {
        val current = _uiState.value
        val last = HistoryKeyboardNavigator.moveLast(current.displayedEntries.size)
        _uiState.value = current.copy(selectedIndex = last)
    }

    fun activateSelected(onOpenPresent: (HistoryEntry) -> Unit): Boolean {
        val current = _uiState.value
        val idx = current.selectedIndex ?: return false
        val target = current.displayedEntries.getOrNull(idx) ?: return false
        selectEntry(target, onOpenPresent)
        return true
    }

    private fun computeDisplayed(
        query: String,
        allEntries: List<HistoryEntry>,
    ): List<HistoryEntry> {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) return allEntries
        return store.search(trimmed, limit = resultLimit).map { it.entry }
    }
}
