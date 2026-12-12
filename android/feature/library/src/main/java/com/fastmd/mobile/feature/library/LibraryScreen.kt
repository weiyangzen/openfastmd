package com.fastmd.mobile.feature.library

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.search.HistoryEntry
import com.fastmd.mobile.feature.history.HistoryDrawer
import com.fastmd.mobile.feature.history.LocalZenMonochromePalette
import com.fastmd.mobile.feature.history.ZenMonochromePalette
import com.fastmd.mobile.feature.history.ZenReaderTheme

/**
 * Quiet monochrome library surface with a collapsed-by-default history entry point.
 * Parameters have defaults so existing zero-arg `LibraryScreen()` calls remain binary-compatible.
 */
@Composable
fun LibraryScreen(
    controller: LibraryController? = null,
    themeMode: ReaderThemeMode = ReaderThemeMode.Light,
    onOpenDocument: () -> Unit = {},
    onSelectEntry: (HistoryEntry) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    ZenReaderTheme(themeMode = themeMode) {
        val palette = LocalZenMonochromePalette.current
        if (controller == null) {
            CollapsedHistoryEntryBar(0, 0, expanded = false, onToggle = onOpenDocument, palette = palette, modifier = modifier)
            return@ZenReaderTheme
        }

        val state by controller.uiState.collectAsState()
        LaunchedEffect(controller) { controller.refresh() }

        Column(
            modifier = modifier.fillMaxWidth().background(palette.background),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            CollapsedHistoryEntryBar(
                entryCount = state.entryCount,
                missingCount = state.missingCount,
                expanded = !state.isHistoryCollapsed,
                onToggle = controller::toggleHistoryPanel,
                palette = palette,
            )

            if (!state.isHistoryCollapsed) {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = palette.surface,
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 240.dp, max = 460.dp).testTag("library-history-panel"),
                ) {
                    HistoryDrawer(
                        controller = controller.drawerController,
                        palette = palette,
                        onSelectEntry = onSelectEntry,
                        onCollapse = controller::collapseHistoryPanel,
                    )
                }
            }
        }
    }
}

@Composable
private fun CollapsedHistoryEntryBar(
    entryCount: Int,
    missingCount: Int,
    expanded: Boolean,
    onToggle: () -> Unit,
    palette: ZenMonochromePalette,
    modifier: Modifier = Modifier,
) {
    Surface(
        onClick = onToggle,
        shape = RoundedCornerShape(8.dp),
        color = palette.surface,
        border = BorderStroke(1.dp, palette.border),
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .testTag("library-history-toggle")
            .semantics { contentDescription = if (expanded) "Collapse recent documents" else "Recent documents" },
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(text = "Recent documents", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.primaryText)
            if (entryCount > 0) {
                Text(text = "$entryCount", fontSize = 12.sp, color = palette.secondaryText)
            }
            if (missingCount > 0) {
                Surface(
                    shape = RoundedCornerShape(4.dp),
                    color = palette.secondarySurface,
                    border = BorderStroke(1.dp, palette.border),
                ) {
                    Box(modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)) {
                        Text(text = "$missingCount missing", fontSize = 11.sp, color = palette.secondaryText)
                    }
                }
            }
            Spacer(modifier = Modifier.weight(1f))
            Text(
                text = if (expanded) "Hide" else "Show",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = palette.secondaryText,
            )
        }
    }
}
