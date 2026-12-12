package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.reader.ReaderUiState

/**
 * Minimal monochrome reader chrome palette tokens aligned with `Docs/zenlayout/phase2/`.
 * Every token uses equal RGB channels (zero chroma).
 */
data class ZenReaderPaletteTokens(
    val backgroundArgb: Long,
    val surfaceArgb: Long,
    val secondarySurfaceArgb: Long,
    val primaryTextArgb: Long,
    val secondaryTextArgb: Long,
    val borderArgb: Long,
) {
    companion object {
        val PureLight = ZenReaderPaletteTokens(0xFFFFFFFFL, 0xFFFFFFFFL, 0xFFF5F5F5L, 0xFF121212L, 0xFF666666L, 0x24000000L)
        val PureDark = ZenReaderPaletteTokens(0xFF000000L, 0xFF000000L, 0xFF121212L, 0xFFF5F5F5L, 0xFFADADADL, 0x29FFFFFFL)

        fun paletteFor(themeMode: ReaderThemeMode): ZenReaderPaletteTokens =
            if (themeMode == ReaderThemeMode.Dark) PureDark else PureLight
    }
}

enum class ZenReaderChromeDensity(
    val toolbarHeightDp: Int,
    val controlSizeDp: Int,
    val horizontalPaddingDp: Int,
    val showsSubtitle: Boolean,
    val showsSearchClearButton: Boolean,
    val historyPaneWidthDp: Int?,
) {
    Phone(52, 34, 12, false, false, null),
    Regular(58, 36, 16, true, true, null),
    Wide(58, 36, 16, true, true, 300);

    companion object {
        fun forWidthDp(widthDp: Int): ZenReaderChromeDensity = when {
            widthDp <= 480 -> Phone
            widthDp >= 1024 -> Wide
            else -> Regular
        }
    }
}

enum class ZenReaderToolbarActionKind(val label: String) {
    ToggleHistory("History"),
    OpenMarkdown("Open Markdown"),
    SearchDocument("Search Document"),
    FontTier("Font Size"),
    ToggleTheme("Switch Theme"),
}

data class ZenReaderChromeConfiguration(
    val defaultHistoryPresentation: HistoryPanelPresentation = HistoryPanelPresentation.Collapsed,
    val emptyHeading: String = "FastMD",
    val emptySubtitle: String = "On-device Markdown reader",
    val openButtonTitle: String = "Open Markdown",
    val sampleButtonTitle: String = "Open Sample",
    val historyEmptyTitle: String = "No Recent",
    val historyNoResultsTitle: String = "No Results",
    val historySearchPlaceholder: String = "Search local history",
    val missingFileBadgeTitle: String = "Missing file",
    val clearHistoryTitle: String = "Clear History",
) {
    val keepsHistoryFoldedByDefault: Boolean
        get() = defaultHistoryPresentation == HistoryPanelPresentation.Collapsed

    companion object {
        val Phase2Quiet = ZenReaderChromeConfiguration()
    }
}

sealed interface ZenReaderQuietSurfaceKind {
    data object Empty : ZenReaderQuietSurfaceKind
    data class Progress(val title: String) : ZenReaderQuietSurfaceKind
    data object Document : ZenReaderQuietSurfaceKind
    data class Error(val title: String, val redactedMessage: String?, val recoverable: Boolean) : ZenReaderQuietSurfaceKind
}

data class ZenReaderChromeState(
    val themeMode: ReaderThemeMode = ReaderThemeMode.Light,
    val palette: ZenReaderPaletteTokens = ZenReaderPaletteTokens.PureLight,
    val density: ZenReaderChromeDensity = ZenReaderChromeDensity.Regular,
    val historyPresentation: HistoryPanelPresentation = HistoryPanelPresentation.Collapsed,
    val surfaceKind: ZenReaderQuietSurfaceKind = ZenReaderQuietSurfaceKind.Empty,
    val toolbarTitle: String = "FastMD",
    val toolbarSubtitle: String? = null,
    val searchActive: Boolean = false,
) {
    val isHistoryCollapsed: Boolean
        get() = historyPresentation == HistoryPanelPresentation.Collapsed

    companion object {
        fun fromReaderState(
            uiState: ReaderUiState,
            themeMode: ReaderThemeMode = ReaderThemeMode.Light,
            widthDp: Int = 412,
            historyPresentation: HistoryPanelPresentation = HistoryPanelPresentation.Collapsed,
        ): ZenReaderChromeState {
            val palette = ZenReaderPaletteTokens.paletteFor(themeMode)
            val density = ZenReaderChromeDensity.forWidthDp(widthDp)
            val base = ZenReaderChromeState(themeMode = themeMode, palette = palette, density = density, historyPresentation = historyPresentation)
            return when (uiState) {
                ReaderUiState.Empty -> base.copy(surfaceKind = ZenReaderQuietSurfaceKind.Empty)
                is ReaderUiState.Loading -> base.copy(
                    surfaceKind = ZenReaderQuietSurfaceKind.Progress("Loading ${PathRedactor.redact(uiState.displayName ?: "document")}"),
                    toolbarTitle = uiState.displayName ?: "FastMD",
                )
                is ReaderUiState.Rendering -> base.copy(
                    surfaceKind = ZenReaderQuietSurfaceKind.Progress("Rendering ${uiState.document.title}"),
                    toolbarTitle = uiState.document.title,
                )
                is ReaderUiState.Saving -> base.copy(
                    surfaceKind = ZenReaderQuietSurfaceKind.Progress("Saving ${uiState.document.title}"),
                    toolbarTitle = uiState.document.title,
                )
                is ReaderUiState.Ready -> base.copy(
                    surfaceKind = ZenReaderQuietSurfaceKind.Document,
                    toolbarTitle = uiState.document.title,
                    toolbarSubtitle = "${uiState.document.lineCount} lines",
                )
                is ReaderUiState.ReadOnly -> base.copy(
                    surfaceKind = ZenReaderQuietSurfaceKind.Document,
                    toolbarTitle = uiState.ready.document.title,
                    toolbarSubtitle = PathRedactor.redactMessage(uiState.reason),
                )
                is ReaderUiState.Searching -> base.copy(
                    surfaceKind = ZenReaderQuietSurfaceKind.Document,
                    toolbarTitle = uiState.ready.document.title,
                    searchActive = true,
                )
                is ReaderUiState.EditingSource -> base.copy(surfaceKind = ZenReaderQuietSurfaceKind.Document, toolbarTitle = uiState.document.title)
                is ReaderUiState.EditingBlock -> base.copy(surfaceKind = ZenReaderQuietSurfaceKind.Document, toolbarTitle = uiState.document.title)
                is ReaderUiState.PermissionLost -> base.copy(
                    surfaceKind = ZenReaderQuietSurfaceKind.Error(
                        title = "Permission needed",
                        redactedMessage = "${PathRedactor.redact(uiState.displayName ?: "document")} needs to be opened again.",
                        recoverable = true,
                    ),
                )
                is ReaderUiState.Error -> base.copy(
                    surfaceKind = ZenReaderQuietSurfaceKind.Error(
                        title = "Document could not be opened",
                        redactedMessage = PathRedactor.redactMessage(uiState.message),
                        recoverable = uiState.recoverable,
                    ),
                )
            }
        }
    }
}
