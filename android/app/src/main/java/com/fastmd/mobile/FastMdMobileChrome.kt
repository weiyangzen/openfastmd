package com.fastmd.mobile

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.activity.compose.BackHandler
import com.fastmd.mobile.core.diagnostics.LocalDiagnosticsReport
import com.fastmd.mobile.core.document.RecentDocumentMetadata
import com.fastmd.mobile.core.navigation.NavStackSnapshot
import com.fastmd.mobile.core.navigation.ScrollAnchor
import com.fastmd.mobile.core.performance.AndroidPerformanceProfile
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.reader.ReaderUiState
import com.fastmd.mobile.core.render.MarkdownBlockId
import com.fastmd.mobile.feature.reader.ReaderScreen
import com.fastmd.mobile.feature.reader.RecoveryDraftPrompt
import com.fastmd.mobile.feature.settings.SettingsScreen
import com.fastmd.mobile.session.MobileAppDestination
import com.fastmd.mobile.session.PendingFolderGrantRequest
import com.fastmd.mobile.theme.FastMdTheme
import java.net.URI

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FastMdApp(
    readerState: ReaderUiState,
    destination: MobileAppDestination,
    navSnapshot: NavStackSnapshot,
    recentDocuments: List<RecentDocumentMetadata>,
    recoveryDraftPrompt: RecoveryDraftPrompt?,
    diagnosticsReport: LocalDiagnosticsReport,
    currentFontTier: FontTier,
    currentThemeMode: ReaderThemeMode,
    performanceProfile: AndroidPerformanceProfile,
    isSearchBarVisible: Boolean,
    scrollRestoreGeneration: Long,
    statusNotice: String?,
    showDiscardEditDialog: Boolean,
    canSaveCurrentEdit: Boolean,
    pendingExternalLink: String?,
    pendingFolderGrant: PendingFolderGrantRequest?,
    onOpenDocument: () -> Unit,
    onOpenRecent: (RecentDocumentMetadata) -> Unit,
    onNavigateBack: () -> Unit,
    onNavigateForward: () -> Unit,
    onOpenLibrary: () -> Unit,
    onOpenSettings: () -> Unit,
    onToggleSearch: () -> Unit,
    onFontTierSelected: (FontTier) -> Unit,
    onThemeModeSelected: (ReaderThemeMode) -> Unit,
    onSearchQueryChanged: (String) -> Unit,
    onSearchPrevious: () -> Unit,
    onSearchNext: () -> Unit,
    onSearchClear: () -> Unit,
    onVisibleBlockChanged: (MarkdownBlockId) -> Unit,
    onScrollAnchorChanged: (ScrollAnchor) -> Unit,
    onLinkActivated: (String) -> Unit,
    onEditSource: () -> Unit,
    onEditBlock: (MarkdownBlockId) -> Unit,
    onSourceDraftChanged: (String) -> Unit,
    onSaveSource: () -> Unit,
    onCancelSourceEdit: () -> Unit,
    onBlockDraftChanged: (String) -> Unit,
    onSaveBlock: () -> Unit,
    onCancelBlockEdit: () -> Unit,
    onSaveCopy: () -> Unit,
    onSavePdfCopy: () -> Unit = {},
    onShareCopy: () -> Unit,
    onRestoreRecoveryDraft: () -> Unit,
    onDeleteRecoveryDraft: () -> Unit,
    onKeepEditing: () -> Unit,
    onConfirmSaveBeforeNav: () -> Unit,
    onDiscardEdits: () -> Unit,
    onConfirmExternalLink: (String) -> Unit,
    onDismissExternalLink: () -> Unit,
    onConfirmFolderGrant: () -> Unit,
    onDismissFolderGrant: () -> Unit,
    onDismissNotice: () -> Unit,
    onHardwareBack: () -> Unit,
) {
    FastMdTheme(
        themeMode = currentThemeMode,
        performanceProfile = performanceProfile,
    ) {
        val interceptSystemBack = destination != MobileAppDestination.Library ||
            readerState != ReaderUiState.Empty ||
            pendingExternalLink != null ||
            pendingFolderGrant != null
        BackHandler(enabled = interceptSystemBack) {
            onHardwareBack()
        }

        val activeReady = when (readerState) {
            is ReaderUiState.Ready -> readerState
            is ReaderUiState.ReadOnly -> readerState.ready
            is ReaderUiState.Searching -> readerState.ready
            else -> null
        }
        val isReadOnly = readerState is ReaderUiState.ReadOnly ||
            (activeReady != null && !activeReady.document.isWritable)
        val canEditSource = activeReady != null && activeReady.document.isWritable
        val titleText = when (destination) {
            MobileAppDestination.Settings -> "Settings"
            MobileAppDestination.Library -> stringResource(R.string.app_name)
            MobileAppDestination.Reader -> when (readerState) {
                is ReaderUiState.Ready -> readerState.document.title
                is ReaderUiState.ReadOnly -> readerState.ready.document.title
                is ReaderUiState.Searching -> readerState.ready.document.title
                is ReaderUiState.EditingSource -> readerState.document.title
                is ReaderUiState.EditingBlock -> readerState.document.title
                is ReaderUiState.Loading -> readerState.displayName ?: stringResource(R.string.app_name)
                is ReaderUiState.Rendering -> readerState.document.title
                is ReaderUiState.Saving -> readerState.document.title
                else -> stringResource(R.string.app_name)
            }
        }

        Scaffold(
            topBar = {
                MobileReaderTopBar(
                    destination = destination,
                    title = titleText,
                    isReadOnly = isReadOnly,
                    canGoBack = navSnapshot.canGoBack,
                    canGoForward = navSnapshot.canGoForward,
                    canSearch = activeReady != null,
                    canEditSource = canEditSource,
                    canCopyDocument = activeReady != null,
                    currentFontTier = currentFontTier,
                    currentThemeMode = currentThemeMode,
                    onNavigateBack = onNavigateBack,
                    onNavigateForward = onNavigateForward,
                    onToggleSearch = onToggleSearch,
                    onOpenLibrary = onOpenLibrary,
                    onOpenDocument = onOpenDocument,
                    onFontTierSelected = onFontTierSelected,
                    onThemeModeSelected = onThemeModeSelected,
                    onEditSource = onEditSource,
                    onSaveCopy = onSaveCopy,
                    onSavePdfCopy = onSavePdfCopy,
                    onShareCopy = onShareCopy,
                    onOpenSettings = onOpenSettings,
                )
            },
        ) { innerPadding ->
            Surface(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
            ) {
                Column(modifier = Modifier.fillMaxSize()) {
                    if (statusNotice != null) {
                        StatusNoticeStrip(message = statusNotice, onDismiss = onDismissNotice)
                    }
                    Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                        when (destination) {
                            MobileAppDestination.Settings -> {
                                Column(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .verticalScroll(rememberScrollState())
                                        .padding(16.dp),
                                ) {
                                    SettingsScreen(
                                        selectedThemeMode = currentThemeMode,
                                        diagnosticsReport = diagnosticsReport.toRedactedText(),
                                        onThemeModeSelected = onThemeModeSelected,
                                    )
                                }
                            }

                            MobileAppDestination.Library,
                            MobileAppDestination.Reader,
                            -> {
                                ReaderScreen(
                                    state = if (destination == MobileAppDestination.Library) {
                                        ReaderUiState.Empty
                                    } else {
                                        readerState
                                    },
                                    recentDocuments = recentDocuments,
                                    recoveryDraftPrompt = recoveryDraftPrompt,
                                    currentFontTier = currentFontTier,
                                    currentThemeMode = currentThemeMode,
                                    isSearchBarVisible = isSearchBarVisible,
                                    scrollRestoreGeneration = scrollRestoreGeneration,
                                    onOpenDocument = onOpenDocument,
                                    onOpenRecent = onOpenRecent,
                                    onFontTierSelected = onFontTierSelected,
                                    onThemeModeSelected = onThemeModeSelected,
                                    onSearchQueryChanged = onSearchQueryChanged,
                                    onSearchPrevious = onSearchPrevious,
                                    onSearchNext = onSearchNext,
                                    onSearchClear = onSearchClear,
                                    onVisibleBlockChanged = onVisibleBlockChanged,
                                    onScrollAnchorChanged = onScrollAnchorChanged,
                                    onLinkActivated = onLinkActivated,
                                    onEditSource = onEditSource,
                                    onEditBlock = onEditBlock,
                                    onSourceDraftChanged = onSourceDraftChanged,
                                    onSaveSource = onSaveSource,
                                    onCancelSourceEdit = onCancelSourceEdit,
                                    onBlockDraftChanged = onBlockDraftChanged,
                                    onSaveBlock = onSaveBlock,
                                    onCancelBlockEdit = onCancelBlockEdit,
                                    onRestoreRecoveryDraft = onRestoreRecoveryDraft,
                                    onDeleteRecoveryDraft = onDeleteRecoveryDraft,
                                )
                            }
                        }
                    }
                }
            }
        }

        if (showDiscardEditDialog) {
            DirtyEditGuardDialog(
                canSave = canSaveCurrentEdit,
                onSave = onConfirmSaveBeforeNav,
                onDiscard = onDiscardEdits,
                onCancel = onKeepEditing,
            )
        }
        if (pendingExternalLink != null) {
            ExternalLinkConfirmDialog(
                url = pendingExternalLink,
                onConfirm = { onConfirmExternalLink(pendingExternalLink) },
                onDismiss = onDismissExternalLink,
            )
        }
        if (pendingFolderGrant != null) {
            FolderGrantPromptDialog(
                onChooseFolder = onConfirmFolderGrant,
                onCancel = onDismissFolderGrant,
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MobileReaderTopBar(
    destination: MobileAppDestination,
    title: String,
    isReadOnly: Boolean,
    canGoBack: Boolean,
    canGoForward: Boolean,
    canSearch: Boolean,
    canEditSource: Boolean,
    canCopyDocument: Boolean,
    currentFontTier: FontTier,
    currentThemeMode: ReaderThemeMode,
    onNavigateBack: () -> Unit,
    onNavigateForward: () -> Unit,
    onToggleSearch: () -> Unit,
    onOpenLibrary: () -> Unit,
    onOpenDocument: () -> Unit,
    onFontTierSelected: (FontTier) -> Unit,
    onThemeModeSelected: (ReaderThemeMode) -> Unit,
    onEditSource: () -> Unit,
    onSaveCopy: () -> Unit,
    onSavePdfCopy: () -> Unit,
    onShareCopy: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    var moreExpanded by remember { mutableStateOf(false) }

    TopAppBar(
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = MaterialTheme.colorScheme.surface,
        ),
        navigationIcon = {
            if (destination == MobileAppDestination.Reader) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(
                        modifier = Modifier
                            .heightIn(min = 48.dp)
                            .testTag("reader-nav-back")
                            .semantics { contentDescription = "Back" },
                        enabled = canGoBack,
                        onClick = onNavigateBack,
                    ) {
                        Text(text = "\u2190")
                    }
                    TextButton(
                        modifier = Modifier
                            .heightIn(min = 48.dp)
                            .testTag("reader-nav-forward")
                            .semantics { contentDescription = "Forward" },
                        enabled = canGoForward,
                        onClick = onNavigateForward,
                    ) {
                        Text(text = "\u2192")
                    }
                }
            } else if (destination == MobileAppDestination.Settings) {
                TextButton(
                    modifier = Modifier
                        .heightIn(min = 48.dp)
                        .semantics { contentDescription = "Close Settings" },
                    onClick = onOpenLibrary,
                ) {
                    Text(text = "\u2190")
                }
            }
        },
        title = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = title,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (destination == MobileAppDestination.Reader && isReadOnly) {
                    Text(
                        text = "[RO]",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.semantics { contentDescription = "Read-only document" },
                    )
                }
            }
        },
        actions = {
            val iconColor = MaterialTheme.colorScheme.onSurface
            if (destination == MobileAppDestination.Reader && canSearch) {
                IconButton(
                    modifier = Modifier
                        .size(48.dp)
                        .testTag("reader-action-find")
                        .semantics { contentDescription = "Find in document" },
                    onClick = onToggleSearch,
                ) {
                    Canvas(modifier = Modifier.size(18.dp)) {
                        val stroke = Stroke(width = 1.8.dp.toPx(), cap = StrokeCap.Round)
                        val r = size.minDimension * 0.34f
                        val c = Offset(size.width * 0.42f, size.height * 0.42f)
                        drawCircle(color = iconColor, radius = r, center = c, style = stroke)
                        drawLine(
                            color = iconColor,
                            start = Offset(c.x + r * 0.72f, c.y + r * 0.72f),
                            end = Offset(size.width * 0.88f, size.height * 0.88f),
                            strokeWidth = 1.8.dp.toPx(),
                            cap = StrokeCap.Round,
                        )
                    }
                }
            }
            Box {
                IconButton(
                    modifier = Modifier
                        .size(48.dp)
                        .testTag("reader-action-more")
                        .semantics { contentDescription = "More actions" },
                    onClick = { moreExpanded = true },
                ) {
                    Canvas(modifier = Modifier.size(18.dp)) {
                        val r = 1.6.dp.toPx()
                        val cy = size.height * 0.5f
                        drawCircle(color = iconColor, radius = r, center = Offset(size.width * 0.2f, cy))
                        drawCircle(color = iconColor, radius = r, center = Offset(size.width * 0.5f, cy))
                        drawCircle(color = iconColor, radius = r, center = Offset(size.width * 0.8f, cy))
                    }
                }
                DropdownMenu(
                    expanded = moreExpanded,
                    onDismissRequest = { moreExpanded = false },
                ) {
                    if (destination != MobileAppDestination.Library) {
                        DropdownMenuItem(
                            text = { Text("Library") },
                            onClick = {
                                moreExpanded = false
                                onOpenLibrary()
                            },
                        )
                    }
                    DropdownMenuItem(
                        text = { Text("Open Markdown") },
                        onClick = {
                            moreExpanded = false
                            onOpenDocument()
                        },
                    )
                    if (canEditSource) {
                        DropdownMenuItem(
                            text = { Text("Edit Source") },
                            onClick = {
                                moreExpanded = false
                                onEditSource()
                            },
                        )
                    }
                    if (canCopyDocument) {
                        DropdownMenuItem(
                            text = { Text("Export HTML") },
                            onClick = {
                                moreExpanded = false
                                onSaveCopy()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text("Export PDF") },
                            onClick = {
                                moreExpanded = false
                                onSavePdfCopy()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text("Share Copy") },
                            onClick = {
                                moreExpanded = false
                                onShareCopy()
                            },
                        )
                    }
                    HorizontalDivider()
                    FontTier.entries.forEach { tier ->
                        val suffix = if (tier == currentFontTier) " *" else ""
                        DropdownMenuItem(
                            text = { Text("Text size: ${tier.name}$suffix") },
                            onClick = {
                                moreExpanded = false
                                onFontTierSelected(tier)
                            },
                        )
                    }
                    HorizontalDivider()
                    val nextTheme = if (currentThemeMode == ReaderThemeMode.Light) {
                        ReaderThemeMode.Dark
                    } else {
                        ReaderThemeMode.Light
                    }
                    DropdownMenuItem(
                        text = { Text("Theme: ${nextTheme.name}") },
                        onClick = {
                            moreExpanded = false
                            onThemeModeSelected(nextTheme)
                        },
                    )
                    if (destination != MobileAppDestination.Settings) {
                        DropdownMenuItem(
                            text = { Text("Settings") },
                            onClick = {
                                moreExpanded = false
                                onOpenSettings()
                            },
                        )
                    }
                }
            }
        },
    )
}

@Composable
private fun StatusNoticeStrip(
    message: String,
    onDismiss: () -> Unit,
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .semantics { liveRegion = LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.surfaceVariant,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onDismiss) {
                Text(text = "Dismiss")
            }
        }
    }
}

@Composable
private fun DirtyEditGuardDialog(
    canSave: Boolean,
    onSave: () -> Unit,
    onDiscard: () -> Unit,
    onCancel: () -> Unit,
) {
    AlertDialog(
        modifier = Modifier.semantics {
            paneTitle = "Unsaved changes"
            liveRegion = LiveRegionMode.Assertive
        },
        onDismissRequest = onCancel,
        title = { Text(text = "Unsaved changes") },
        text = { Text(text = "Save or discard your edits before leaving this document.") },
        confirmButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(enabled = canSave, onClick = onSave) {
                    Text(text = "Save")
                }
                TextButton(onClick = onDiscard) {
                    Text(text = "Discard")
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onCancel) {
                Text(text = "Cancel")
            }
        },
    )
}

@Composable
private fun ExternalLinkConfirmDialog(
    url: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    val host = remember(url) {
        try {
            URI(url).host ?: url
        } catch (_: Exception) {
            url
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(text = "Open external link?") },
        text = { Text(text = "Open $host in your browser?") },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text(text = "Open")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(text = "Cancel")
            }
        },
    )
}

@Composable
private fun FolderGrantPromptDialog(
    onChooseFolder: () -> Unit,
    onCancel: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text(text = "Folder access needed") },
        text = { Text(text = "Choose the folder containing this document to follow local links.") },
        confirmButton = {
            TextButton(onClick = onChooseFolder) {
                Text(text = "Choose folder")
            }
        },
        dismissButton = {
            TextButton(onClick = onCancel) {
                Text(text = "Cancel")
            }
        },
    )
}
