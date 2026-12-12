package com.fastmd.mobile.feature.reader

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.fastmd.mobile.core.document.RecentDocumentMetadata
import com.fastmd.mobile.core.performance.LocalAndroidPerformanceProfile
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.reader.ReaderUiState
import com.fastmd.mobile.core.render.MarkdownBlockId
import kotlinx.coroutines.flow.distinctUntilChanged

data class RecoveryDraftPrompt(
    val label: String,
    val title: String,
)

@Composable
fun ReaderScreen(
    state: ReaderUiState,
    recentDocuments: List<RecentDocumentMetadata>,
    recoveryDraftPrompt: RecoveryDraftPrompt?,
    currentFontTier: FontTier,
    currentThemeMode: ReaderThemeMode,
    onOpenDocument: () -> Unit,
    onOpenRecent: (RecentDocumentMetadata) -> Unit,
    onFontTierSelected: (FontTier) -> Unit,
    onThemeModeSelected: (ReaderThemeMode) -> Unit,
    onSearchQueryChanged: (String) -> Unit,
    onSearchPrevious: () -> Unit,
    onSearchNext: () -> Unit,
    onSearchClear: () -> Unit,
    onVisibleBlockChanged: (MarkdownBlockId) -> Unit,
    onEditSource: () -> Unit,
    onEditBlock: (MarkdownBlockId) -> Unit,
    onSourceDraftChanged: (String) -> Unit,
    onSaveSource: () -> Unit,
    onCancelSourceEdit: () -> Unit,
    onBlockDraftChanged: (String) -> Unit,
    onSaveBlock: () -> Unit,
    onCancelBlockEdit: () -> Unit,
    onRestoreRecoveryDraft: () -> Unit,
    onDeleteRecoveryDraft: () -> Unit,
) {
    when (state) {
        ReaderUiState.Empty -> EmptyReader(
            recentDocuments = recentDocuments,
            recoveryDraftPrompt = recoveryDraftPrompt,
            currentFontTier = currentFontTier,
            currentThemeMode = currentThemeMode,
            onOpenDocument = onOpenDocument,
            onOpenRecent = onOpenRecent,
            onRestoreRecoveryDraft = onRestoreRecoveryDraft,
            onDeleteRecoveryDraft = onDeleteRecoveryDraft,
            onFontTierSelected = onFontTierSelected,
            onThemeModeSelected = onThemeModeSelected,
        )
        is ReaderUiState.Ready -> ReadyReader(
            state = state,
            searchState = SearchUiState.Empty,
            onOpenDocument = onOpenDocument,
            onFontTierSelected = onFontTierSelected,
            currentThemeMode = currentThemeMode,
            onThemeModeSelected = onThemeModeSelected,
            onSearchQueryChanged = onSearchQueryChanged,
            onSearchPrevious = onSearchPrevious,
            onSearchNext = onSearchNext,
            onSearchClear = onSearchClear,
            onVisibleBlockChanged = onVisibleBlockChanged,
            onEditSource = onEditSource,
            onEditBlock = onEditBlock,
        )
        is ReaderUiState.Error -> ErrorReader(state, currentFontTier, onOpenDocument)
        is ReaderUiState.PermissionLost -> PermissionLostReader(state, currentFontTier, onOpenDocument)
        is ReaderUiState.ReadOnly -> ReadyReader(
            state = state.ready,
            searchState = SearchUiState.Empty,
            onOpenDocument = onOpenDocument,
            onFontTierSelected = onFontTierSelected,
            currentThemeMode = currentThemeMode,
            onThemeModeSelected = onThemeModeSelected,
            onSearchQueryChanged = onSearchQueryChanged,
            onSearchPrevious = onSearchPrevious,
            onSearchNext = onSearchNext,
            onSearchClear = onSearchClear,
            onVisibleBlockChanged = onVisibleBlockChanged,
            onEditSource = onEditSource,
            onEditBlock = onEditBlock,
        )
        is ReaderUiState.Searching -> ReadyReader(
            state = state.ready,
            searchState = SearchUiState.Active(
                query = state.query,
                resultCount = state.resultCount,
                activeResultIndex = state.activeResultIndex,
            ),
            onOpenDocument = onOpenDocument,
            onFontTierSelected = onFontTierSelected,
            currentThemeMode = currentThemeMode,
            onThemeModeSelected = onThemeModeSelected,
            onSearchQueryChanged = onSearchQueryChanged,
            onSearchPrevious = onSearchPrevious,
            onSearchNext = onSearchNext,
            onSearchClear = onSearchClear,
            onVisibleBlockChanged = onVisibleBlockChanged,
            onEditSource = onEditSource,
            onEditBlock = onEditBlock,
        )
        is ReaderUiState.Rendering -> ReaderProgress(
            title = "Rendering ${state.document.title}",
            fontTier = state.fontTier,
        )
        is ReaderUiState.EditingSource -> SourceEditor(
            state = state,
            onDraftChanged = onSourceDraftChanged,
            onSave = onSaveSource,
            onCancel = onCancelSourceEdit,
        )
        is ReaderUiState.EditingBlock -> BlockEditor(
            state = state,
            onDraftChanged = onBlockDraftChanged,
            onSave = onSaveBlock,
            onCancel = onCancelBlockEdit,
        )
        is ReaderUiState.Saving -> ReaderProgress(
            title = "Saving ${state.document.title}",
            fontTier = currentFontTier,
        )
        is ReaderUiState.Loading -> ReaderProgress(
            title = "Loading ${state.displayName ?: "document"}",
            fontTier = currentFontTier,
        )
    }
}

@Composable
private fun EmptyReader(
    recentDocuments: List<RecentDocumentMetadata>,
    recoveryDraftPrompt: RecoveryDraftPrompt?,
    currentFontTier: FontTier,
    currentThemeMode: ReaderThemeMode,
    onOpenDocument: () -> Unit,
    onOpenRecent: (RecentDocumentMetadata) -> Unit,
    onRestoreRecoveryDraft: () -> Unit,
    onDeleteRecoveryDraft: () -> Unit,
    onFontTierSelected: (FontTier) -> Unit,
    onThemeModeSelected: (ReaderThemeMode) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            modifier = Modifier.semantics { heading() },
            text = "No document open",
            style = MaterialTheme.typography.titleLarge.withFontTier(currentFontTier, scale = 1.25f),
        )
        Button(onClick = onOpenDocument) {
            Text(text = "Open Markdown")
        }
        if (recoveryDraftPrompt != null) {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                shape = MaterialTheme.shapes.small,
            ) {
                Column(
                    modifier = Modifier.padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = recoveryDraftPrompt.label,
                        style = MaterialTheme.typography.titleMedium.withFontTier(currentFontTier, scale = 1.05f),
                    )
                    Text(
                        text = recoveryDraftPrompt.title,
                        style = MaterialTheme.typography.bodyMedium.withFontTier(currentFontTier),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Button(onClick = onRestoreRecoveryDraft) {
                            Text(text = "Restore")
                        }
                        OutlinedButton(onClick = onDeleteRecoveryDraft) {
                            Text(text = "Delete")
                        }
                    }
                }
            }
        }
        FontTierControls(
            selected = currentFontTier,
            onSelected = onFontTierSelected,
        )
        ThemeModeControls(
            selected = currentThemeMode,
            onSelected = onThemeModeSelected,
        )
        if (recentDocuments.isNotEmpty()) {
            Text(
                modifier = Modifier.semantics { heading() },
                text = "Recent documents",
                style = MaterialTheme.typography.titleMedium.withFontTier(currentFontTier, scale = 1.1f),
            )
            recentDocuments.forEach { recent ->
                OutlinedButton(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 44.dp),
                    onClick = { onOpenRecent(recent) },
                ) {
                    Text(
                        text = recent.displayName ?: "Markdown document",
                        style = MaterialTheme.typography.bodyMedium.withFontTier(currentFontTier),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

@Composable
private fun ReadyReader(
    state: ReaderUiState.Ready,
    searchState: SearchUiState,
    onOpenDocument: () -> Unit,
    onFontTierSelected: (FontTier) -> Unit,
    currentThemeMode: ReaderThemeMode,
    onThemeModeSelected: (ReaderThemeMode) -> Unit,
    onSearchQueryChanged: (String) -> Unit,
    onSearchPrevious: () -> Unit,
    onSearchNext: () -> Unit,
    onSearchClear: () -> Unit,
    onVisibleBlockChanged: (MarkdownBlockId) -> Unit,
    onEditSource: () -> Unit,
    onEditBlock: (MarkdownBlockId) -> Unit,
) {
    val fontTier = state.fontTier
    val performanceProfile = LocalAndroidPerformanceProfile.current
    val blockSpacing = if (performanceProfile.compactSpacing) 6.dp else 10.dp
    val readerMaxHeight = if (performanceProfile.compactSpacing) 360.dp else 420.dp
    val activeSearch = searchState as? SearchUiState.Active
    val blockSearchOffsets = remember(state.renderModel, activeSearch?.query) {
        activeSearch
            ?.let { ReaderSearchHighlightPlanner.blockMatchOffsets(state.renderModel, it.query) }
            .orEmpty()
    }
    val initialScrollIndex = remember(state.renderModel, state.scrollBlockId) {
        state.scrollBlockId?.let { id ->
            state.renderModel.blocks.indexOfFirst { block -> block.id == id }
        }?.takeIf { it >= 0 } ?: 0
    }
    val lazyListState = rememberLazyListState(initialFirstVisibleItemIndex = initialScrollIndex)
    LaunchedEffect(state.document.title, state.renderModel.sourceRevision) {
        lazyListState.scrollToItem(initialScrollIndex)
    }
    LaunchedEffect(lazyListState, state.renderModel) {
        snapshotFlow { lazyListState.firstVisibleItemIndex }
            .distinctUntilChanged()
            .collect { index ->
                state.renderModel.blocks.getOrNull(index)?.id?.let(onVisibleBlockChanged)
            }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            modifier = Modifier.semantics { heading() },
            text = state.document.title,
            style = MaterialTheme.typography.titleLarge.withFontTier(fontTier, scale = 1.25f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            text = "${state.document.lineCount} lines loaded",
            style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier, scale = 0.9f),
        )
        if (state.isDirty) {
            Text(
                modifier = Modifier.dirtyWarningSemantics("Unsaved changes"),
                text = "Unsaved changes",
                style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
                color = MaterialTheme.colorScheme.error,
            )
        }
        FontTierControls(
            selected = fontTier,
            onSelected = onFontTierSelected,
        )
        ThemeModeControls(
            selected = currentThemeMode,
            onSelected = onThemeModeSelected,
        )
        SearchControls(
            searchState = searchState,
            fontTier = fontTier,
            onQueryChanged = onSearchQueryChanged,
            onPrevious = onSearchPrevious,
            onNext = onSearchNext,
            onClear = onSearchClear,
        )
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 120.dp, max = readerMaxHeight),
            tonalElevation = 1.dp,
            shape = MaterialTheme.shapes.small,
        ) {
            LazyColumn(
                modifier = Modifier
                    .padding(12.dp),
                state = lazyListState,
                verticalArrangement = Arrangement.spacedBy(blockSpacing),
            ) {
                items(
                    items = state.renderModel.blocks,
                    key = { block -> block.id.value },
                ) { block ->
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        MarkdownBlockPreview(
                            block = block,
                            fontTier = fontTier,
                            searchHighlight = activeSearch?.toHighlightSpec(blockSearchOffsets[block.id] ?: 0),
                        )
                        OutlinedButton(onClick = { onEditBlock(block.id) }) {
                            Text(text = "Edit Block")
                        }
                    }
                }
            }
        }
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedButton(onClick = onEditSource) {
                Text(text = "Edit Source")
            }
            OutlinedButton(onClick = onOpenDocument) {
                Text(text = "Open Another")
            }
        }
    }
}

@Composable
private fun SourceEditor(
    state: ReaderUiState.EditingSource,
    onDraftChanged: (String) -> Unit,
    onSave: () -> Unit,
    onCancel: () -> Unit,
) {
    val fontTier = state.fontTier
    Column(
        modifier = Modifier.semantics { paneTitle = "Full source editor" },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            modifier = Modifier.semantics { heading() },
            text = state.document.title,
            style = MaterialTheme.typography.titleLarge.withFontTier(fontTier, scale = 1.25f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            modifier = if (state.isDirty) {
                Modifier.dirtyWarningSemantics("Unsaved source changes")
            } else {
                Modifier
            },
            text = if (state.isDirty) "Unsaved changes" else "No unsaved changes",
            style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
            color = if (state.isDirty) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (!state.document.isWritable) {
            Text(
                text = "Opened read-only",
                style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        state.saveErrorMessage?.let { message ->
            Text(
                modifier = Modifier.dirtyWarningSemantics("Source save warning: $message"),
                text = message,
                style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
                color = MaterialTheme.colorScheme.error,
            )
        }
        TextField(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 320.dp, max = 560.dp)
                .testTag("source-editor-field"),
            value = state.draftSource,
            onValueChange = onDraftChanged,
            textStyle = MaterialTheme.typography.bodyMedium
                .withFontTier(fontTier)
                .copy(fontFamily = FontFamily.Monospace),
            minLines = 14,
            maxLines = 28,
            label = { Text(text = "Markdown source") },
        )
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Button(
                enabled = state.isDirty && state.document.isWritable,
                onClick = onSave,
            ) {
                Text(text = "Save")
            }
            OutlinedButton(onClick = onCancel) {
                Text(text = "Cancel")
            }
        }
    }
}

@Composable
private fun BlockEditor(
    state: ReaderUiState.EditingBlock,
    onDraftChanged: (String) -> Unit,
    onSave: () -> Unit,
    onCancel: () -> Unit,
) {
    val fontTier = state.fontTier
    Column(
        modifier = Modifier.semantics { paneTitle = "Block source editor" },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            modifier = Modifier.semantics { heading() },
            text = state.document.title,
            style = MaterialTheme.typography.titleLarge.withFontTier(fontTier, scale = 1.25f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            text = "Block lines ${state.originalSourceRange.startLine}-${state.originalSourceRange.endLineInclusive}",
            style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            modifier = if (state.isDirty) {
                Modifier.dirtyWarningSemantics("Unsaved block changes")
            } else {
                Modifier
            },
            text = if (state.isDirty) "Unsaved block changes" else "No unsaved block changes",
            style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
            color = if (state.isDirty) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (!state.document.isWritable) {
            Text(
                text = "Opened read-only",
                style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        state.saveErrorMessage?.let { message ->
            Text(
                modifier = Modifier.dirtyWarningSemantics("Block save warning: $message"),
                text = message,
                style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
                color = MaterialTheme.colorScheme.error,
            )
        }
        TextField(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 260.dp, max = 460.dp)
                .testTag("block-editor-field"),
            value = state.draftSource,
            onValueChange = onDraftChanged,
            textStyle = MaterialTheme.typography.bodyMedium
                .withFontTier(fontTier)
                .copy(fontFamily = FontFamily.Monospace),
            minLines = 10,
            maxLines = 22,
            label = { Text(text = "Block source") },
        )
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Button(
                enabled = state.isDirty && state.document.isWritable,
                onClick = onSave,
            ) {
                Text(text = "Save Block")
            }
            OutlinedButton(onClick = onCancel) {
                Text(text = "Cancel")
            }
        }
    }
}

@Composable
private fun SearchControls(
    searchState: SearchUiState,
    fontTier: FontTier,
    onQueryChanged: (String) -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onClear: () -> Unit,
) {
    val query = when (searchState) {
        SearchUiState.Empty -> ""
        is SearchUiState.Active -> searchState.query
    }
    val resultCount = (searchState as? SearchUiState.Active)?.resultCount ?: 0
    val activeResultIndex = (searchState as? SearchUiState.Active)?.activeResultIndex

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        TextField(
            modifier = Modifier
                .fillMaxWidth()
                .testTag("reader-search-field"),
            value = query,
            onValueChange = onQueryChanged,
            singleLine = true,
            label = { Text(text = "Search") },
        )
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedButton(
                enabled = resultCount > 0,
                onClick = onPrevious,
            ) {
                Text(text = "Previous")
            }
            OutlinedButton(
                enabled = resultCount > 0,
                onClick = onNext,
            ) {
                Text(text = "Next")
            }
            OutlinedButton(
                enabled = query.isNotBlank(),
                onClick = onClear,
            ) {
                Text(text = "Clear")
            }
        }
        if (query.isNotBlank()) {
            val resultSummary = if (resultCount == 0) {
                "No matches"
            } else {
                "${activeResultIndex?.plus(1) ?: 0} of $resultCount matches"
            }
            Text(
                modifier = Modifier.semantics {
                    liveRegion = LiveRegionMode.Polite
                    contentDescription = "Search results: $resultSummary"
                },
                text = resultSummary,
                style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private sealed interface SearchUiState {
    data object Empty : SearchUiState

    data class Active(
        val query: String,
        val resultCount: Int,
        val activeResultIndex: Int?,
    ) : SearchUiState
}

private fun SearchUiState.Active.toHighlightSpec(firstGlobalMatchIndex: Int): SearchHighlightSpec =
    SearchHighlightSpec(
        query = query,
        activeResultIndex = activeResultIndex,
        firstGlobalMatchIndex = firstGlobalMatchIndex,
    )

@Composable
private fun FontTierControls(
    selected: FontTier,
    onSelected: (FontTier) -> Unit,
) {
    Row(
        modifier = Modifier.horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        FontTier.entries.forEach { tier ->
            val label = tier.name
            if (tier == selected) {
                Button(onClick = { onSelected(tier) }) {
                    Text(text = label)
                }
            } else {
                OutlinedButton(onClick = { onSelected(tier) }) {
                    Text(text = label)
                }
            }
        }
    }
}

@Composable
private fun ThemeModeControls(
    selected: ReaderThemeMode,
    onSelected: (ReaderThemeMode) -> Unit,
) {
    Row(
        modifier = Modifier.horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ReaderThemeMode.entries.forEach { mode ->
            val label = mode.name
            if (mode == selected) {
                Button(onClick = { onSelected(mode) }) {
                    Text(text = label)
                }
            } else {
                OutlinedButton(onClick = { onSelected(mode) }) {
                    Text(text = label)
                }
            }
        }
    }
}

@Composable
private fun ReaderProgress(
    title: String,
    fontTier: FontTier,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            modifier = Modifier.semantics { heading() },
            text = title,
            style = MaterialTheme.typography.titleMedium.withFontTier(fontTier, scale = 1.1f),
        )
        Text(
            text = "Please wait",
            style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

private fun Modifier.dirtyWarningSemantics(description: String): Modifier =
    semantics {
        liveRegion = LiveRegionMode.Assertive
        contentDescription = description
    }

@Composable
private fun ErrorReader(
    state: ReaderUiState.Error,
    fontTier: FontTier,
    onOpenDocument: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = "Document could not be opened",
            style = MaterialTheme.typography.titleLarge.withFontTier(fontTier, scale = 1.25f),
        )
        Text(
            text = "${state.code}: ${state.message}",
            style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
        )
        if (state.recoverable) {
            Button(onClick = onOpenDocument) {
                Text(text = "Open Markdown")
            }
        }
    }
}

@Composable
private fun PermissionLostReader(
    state: ReaderUiState.PermissionLost,
    fontTier: FontTier,
    onOpenDocument: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = "Permission needed",
            style = MaterialTheme.typography.titleLarge.withFontTier(fontTier, scale = 1.25f),
        )
        Text(
            text = "${state.displayName ?: "This document"} needs to be opened again.",
            style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
        )
        Button(onClick = onOpenDocument) {
            Text(text = "Open Again")
        }
    }
}
