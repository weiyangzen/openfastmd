package com.fastmd.mobile.feature.history

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.search.HistoryEntry

@Composable
fun HistoryScreen(
    controller: HistoryDrawerController,
    themeMode: ReaderThemeMode = ReaderThemeMode.Light,
    onSelectEntry: (HistoryEntry) -> Unit = {},
    onCollapse: () -> Unit = { controller.collapse() },
    modifier: Modifier = Modifier,
) {
    LaunchedEffect(controller) { controller.refresh() }
    ZenReaderTheme(themeMode = themeMode) {
        HistoryDrawer(controller, LocalZenMonochromePalette.current, onSelectEntry, onCollapse, modifier)
    }
}

@Composable
fun HistoryDrawer(
    controller: HistoryDrawerController,
    palette: ZenMonochromePalette = LocalZenMonochromePalette.current,
    onSelectEntry: (HistoryEntry) -> Unit = {},
    onCollapse: () -> Unit = { controller.collapse() },
    modifier: Modifier = Modifier,
) {
    val state by controller.uiState.collectAsState()
    HistoryDrawer(
        state = state,
        palette = palette,
        onQueryChange = controller::onQueryChange,
        onClearSearch = controller::clearSearch,
        onSelectEntry = { controller.selectEntry(it, onSelectEntry) },
        onRequestClearHistory = controller::requestClearHistory,
        onConfirmClearHistory = controller::confirmClearHistory,
        onCancelClearHistory = controller::cancelClearHistory,
        onDismissMissingNotice = controller::dismissMissingNotice,
        onCollapse = onCollapse,
        onMoveNext = controller::moveSelectionNext,
        onMovePrevious = controller::moveSelectionPrevious,
        onMoveFirst = controller::moveSelectionFirst,
        onMoveLast = controller::moveSelectionLast,
        onActivateSelected = { controller.activateSelected(onSelectEntry) },
        modifier = modifier,
    )
}

@Composable
fun HistoryDrawer(
    state: HistoryDrawerUiState,
    palette: ZenMonochromePalette = LocalZenMonochromePalette.current,
    onQueryChange: (String) -> Unit = {},
    onClearSearch: () -> Unit = {},
    onSelectEntry: (HistoryEntry) -> Unit = {},
    onRequestClearHistory: () -> Unit = {},
    onConfirmClearHistory: () -> Unit = {},
    onCancelClearHistory: () -> Unit = {},
    onDismissMissingNotice: () -> Unit = {},
    onCollapse: () -> Unit = {},
    onMoveNext: () -> Unit = {},
    onMovePrevious: () -> Unit = {},
    onMoveFirst: () -> Unit = {},
    onMoveLast: () -> Unit = {},
    onActivateSelected: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxSize().background(palette.surface).padding(16.dp).onPreviewKeyEvent { event ->
            if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            when (event.key) {
                Key.DirectionDown -> { onMoveNext(); true }
                Key.DirectionUp -> { onMovePrevious(); true }
                Key.MoveHome -> { onMoveFirst(); true }
                Key.MoveEnd -> { onMoveLast(); true }
                Key.Enter, Key.NumPadEnter -> { onActivateSelected(); true }
                Key.Escape -> { onCollapse(); true }
                else -> false
            }
        },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Recent", modifier = Modifier.semantics { heading() }, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = palette.primaryText)
            Spacer(modifier = Modifier.weight(1f))
            if (state.isClearEnabled) {
                TextButton(onClick = onRequestClearHistory, modifier = Modifier.testTag("history-clear-button")) {
                    Text(state.configuration.clearHistoryTitle, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = palette.secondaryText)
                }
            }
            ZenActionButton("Close", palette, onCollapse, minHeight = 32.dp, testTagValue = "history-collapse-button", accessibilityLabel = "Collapse History")
        }

        ZenHairlineSearchField(
            query = state.query, placeholder = state.configuration.historySearchPlaceholder, palette = palette,
            onQueryChange = onQueryChange, onClear = onClearSearch, modifier = Modifier.fillMaxWidth(),
            inputTestTag = "history-search-input", accessibilityLabel = "Search History",
        )

        if (state.displayedEntries.isEmpty()) {
            Box(modifier = Modifier.fillMaxWidth().padding(top = 12.dp).testTag("history-empty-state")) {
                Text(state.emptyStateMessage, style = MaterialTheme.typography.bodyMedium, color = palette.secondaryText)
            }
        } else {
            LazyColumn(modifier = Modifier.fillMaxWidth().weight(1f, fill = false).testTag("history-entry-list")) {
                itemsIndexed(items = state.displayedEntries, key = { _, entry -> entry.id }) { index, entry ->
                    HistoryEntryRow(entry, index == state.selectedIndex, state.configuration.missingFileBadgeTitle, palette) { onSelectEntry(entry) }
                    HorizontalDivider(color = palette.border, thickness = 1.dp)
                }
            }
        }
    }

    if (state.confirmClearPresented) {
        ZenNoticeDialog(
            title = state.configuration.clearHistoryTitle,
            message = "Removes local history and offline search index from this device.",
            confirmLabel = state.configuration.clearHistoryTitle,
            onConfirm = onConfirmClearHistory,
            dismissLabel = "Cancel",
            onDismiss = onCancelClearHistory,
            palette = palette,
            confirmTestTag = "history-clear-confirm",
        )
    }
    state.missingNoticeEntry?.let { missingEntry ->
        ZenNoticeDialog(
            title = state.configuration.missingFileBadgeTitle,
            message = "${missingEntry.sanitizedRedactedPath} is no longer present on disk.",
            confirmLabel = "OK",
            onConfirm = onDismissMissingNotice,
            dismissLabel = null,
            onDismiss = onDismissMissingNotice,
            palette = palette,
        )
    }
}

@Composable
private fun ZenNoticeDialog(
    title: String,
    message: String,
    confirmLabel: String,
    onConfirm: () -> Unit,
    dismissLabel: String?,
    onDismiss: () -> Unit,
    palette: ZenMonochromePalette,
    confirmTestTag: String? = null,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.surface,
        titleContentColor = palette.primaryText,
        textContentColor = palette.secondaryText,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = if (confirmTestTag != null) Modifier.testTag(confirmTestTag) else Modifier) {
                Text(confirmLabel, color = palette.primaryText, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = dismissLabel?.let { label ->
            { TextButton(onClick = onDismiss) { Text(label, color = palette.secondaryText) } }
        },
    )
}

@Composable
private fun HistoryEntryRow(
    entry: HistoryEntry,
    isSelected: Boolean,
    missingBadgeTitle: String,
    palette: ZenMonochromePalette,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().background(if (isSelected) palette.secondarySurface else palette.surface)
            .clickable(onClick = onClick).padding(vertical = 10.dp, horizontal = 4.dp)
            .semantics { contentDescription = if (entry.missing) "Missing History ${entry.sanitizedDisplayName}" else "Open History ${entry.sanitizedDisplayName}" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                entry.sanitizedDisplayName, fontSize = 13.sp, fontWeight = FontWeight.Medium,
                color = if (entry.missing) palette.secondaryText else palette.primaryText, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Text(entry.sanitizedRedactedPath, fontSize = 11.sp, color = palette.secondaryText, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (entry.missing) {
            Surface(shape = RoundedCornerShape(4.dp), color = palette.secondarySurface, border = BorderStroke(1.dp, palette.border), modifier = Modifier.testTag("history-missing-badge")) {
                Text(missingBadgeTitle, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = palette.secondaryText, modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp))
            }
        }
    }
}

@Composable
fun ZenReaderWorkspaceContainer(
    controller: HistoryDrawerController,
    themeMode: ReaderThemeMode = ReaderThemeMode.Light,
    onSelectHistoryEntry: (HistoryEntry) -> Unit = {},
    modifier: Modifier = Modifier,
    readerContent: @Composable () -> Unit,
) {
    val state by controller.uiState.collectAsState()
    ZenReaderTheme(themeMode = themeMode) {
        val palette = LocalZenMonochromePalette.current
        BoxWithConstraints(modifier = modifier.fillMaxSize().background(palette.background)) {
            val paneWidthDp = zenDensityForWidthDp(maxWidth.value.toInt()).historyPaneWidthDp
            Row(modifier = Modifier.fillMaxSize()) {
                Box(modifier = Modifier.weight(1f).fillMaxHeight()) { readerContent() }
                if (paneWidthDp != null && !state.isCollapsed) {
                    Box(modifier = Modifier.width(1.dp).fillMaxHeight().background(palette.border))
                    HistoryDrawer(controller, palette, onSelectHistoryEntry, controller::collapse, Modifier.width(paneWidthDp.dp))
                }
            }
            if (paneWidthDp == null && !state.isCollapsed) {
                Dialog(onDismissRequest = controller::collapse) {
                    Surface(
                        shape = RoundedCornerShape(12.dp), color = palette.surface, border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 320.dp, max = 560.dp),
                    ) {
                        HistoryDrawer(controller, palette, { entry -> controller.collapse(); onSelectHistoryEntry(entry) }, controller::collapse)
                    }
                }
            }
        }
    }
}
