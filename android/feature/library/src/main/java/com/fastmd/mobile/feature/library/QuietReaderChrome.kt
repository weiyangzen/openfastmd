package com.fastmd.mobile.feature.library

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.search.PathRedactor
import com.fastmd.mobile.core.search.ZenReaderChromeConfiguration
import com.fastmd.mobile.core.search.ZenReaderChromeDensity
import com.fastmd.mobile.core.search.ZenReaderToolbarActionKind
import com.fastmd.mobile.feature.history.LocalZenMonochromePalette
import com.fastmd.mobile.feature.history.ZenActionButton
import com.fastmd.mobile.feature.history.ZenHairlineSearchField
import com.fastmd.mobile.feature.history.ZenMonochromePalette

/**
 * Minimal monochrome reader chrome views aligned with `Docs/zenlayout/phase2/`.
 */
@Composable
fun QuietReaderToolbar(
    title: String,
    subtitle: String? = null,
    palette: ZenMonochromePalette = LocalZenMonochromePalette.current,
    density: ZenReaderChromeDensity = ZenReaderChromeDensity.Regular,
    isHistoryExpanded: Boolean = false,
    isOpenEnabled: Boolean = true,
    isSearchEnabled: Boolean = true,
    selectedFontTier: FontTier = FontTier.Default,
    onToggleHistory: () -> Unit = {},
    onOpenDocument: () -> Unit = {},
    onToggleSearch: () -> Unit = {},
    onSelectFontTier: (FontTier) -> Unit = {},
    onToggleTheme: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    var fontMenuExpanded by remember { mutableStateOf(false) }
    val targetDp = density.controlSizeDp.dp
    val spacing = if (density == ZenReaderChromeDensity.Phone) 6.dp else 8.dp

    Column(modifier = modifier.fillMaxWidth().background(palette.surface)) {
        Row(
            modifier = Modifier.fillMaxWidth().height(density.toolbarHeightDp.dp).padding(horizontal = density.horizontalPaddingDp.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(spacing),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = title.ifBlank { "FastMD" },
                    fontSize = if (density == ZenReaderChromeDensity.Phone) 15.sp else 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = palette.primaryText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (density.showsSubtitle && !subtitle.isNullOrBlank()) {
                    Text(subtitle, fontSize = 12.sp, color = palette.secondaryText, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            ZenToolbarIconButton(
                kind = ZenReaderToolbarActionKind.ToggleHistory,
                palette = palette,
                active = isHistoryExpanded,
                minSize = targetDp,
                testTagValue = "quiet-toolbar-history",
                onClick = onToggleHistory,
            )
            ZenToolbarIconButton(
                kind = ZenReaderToolbarActionKind.OpenMarkdown,
                palette = palette,
                enabled = isOpenEnabled,
                minSize = targetDp,
                testTagValue = "quiet-toolbar-open",
                onClick = onOpenDocument,
            )
            ZenToolbarIconButton(
                kind = ZenReaderToolbarActionKind.SearchDocument,
                palette = palette,
                enabled = isSearchEnabled,
                minSize = targetDp,
                testTagValue = "quiet-toolbar-search",
                onClick = onToggleSearch,
            )
            Box {
                ZenToolbarIconButton(
                    kind = ZenReaderToolbarActionKind.FontTier,
                    palette = palette,
                    minSize = targetDp,
                    testTagValue = "quiet-toolbar-font",
                    onClick = { fontMenuExpanded = true },
                )
                DropdownMenu(expanded = fontMenuExpanded, onDismissRequest = { fontMenuExpanded = false }, modifier = Modifier.background(palette.surface)) {
                    FontTier.entries.forEach { tier ->
                        DropdownMenuItem(
                            text = { Text(if (tier == selectedFontTier) "${tier.name} *" else tier.name, color = palette.primaryText) },
                            onClick = { fontMenuExpanded = false; onSelectFontTier(tier) },
                        )
                    }
                }
            }
            ZenToolbarIconButton(
                kind = ZenReaderToolbarActionKind.ToggleTheme,
                palette = palette,
                minSize = targetDp,
                testTagValue = "quiet-toolbar-theme",
                onClick = onToggleTheme,
            )
        }
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(palette.border))
    }
}

@Composable
private fun ZenToolbarIconButton(
    kind: ZenReaderToolbarActionKind,
    palette: ZenMonochromePalette,
    onClick: () -> Unit,
    enabled: Boolean = true,
    active: Boolean = false,
    minSize: androidx.compose.ui.unit.Dp = 40.dp,
    testTagValue: String,
) {
    val fg: Color = if (active) palette.surface else if (enabled) palette.primaryText else palette.secondaryText
    val bg: Color = if (active) palette.primaryText else palette.surface
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(minSize)
            .background(bg, RoundedCornerShape(8.dp))
            .border(1.dp, palette.border, RoundedCornerShape(8.dp))
            .testTag(testTagValue)
            .semantics { contentDescription = kind.label }
            .clickable(enabled = enabled, onClick = onClick),
    ) {
        Canvas(modifier = Modifier.size(16.dp)) {
            val sw = 1.6.dp.toPx()
            val stroke = Stroke(width = sw, cap = StrokeCap.Round)
            when (kind) {
                ZenReaderToolbarActionKind.ToggleHistory -> {
                    drawCircle(color = fg, radius = size.minDimension * 0.42f, style = stroke)
                    drawLine(fg, Offset(size.width * 0.5f, size.height * 0.26f), Offset(size.width * 0.5f, size.height * 0.52f), sw, StrokeCap.Round)
                    drawLine(fg, Offset(size.width * 0.5f, size.height * 0.52f), Offset(size.width * 0.7f, size.height * 0.62f), sw, StrokeCap.Round)
                }
                ZenReaderToolbarActionKind.OpenMarkdown -> {
                    drawRoundRect(
                        color = fg,
                        topLeft = Offset(size.width * 0.1f, size.height * 0.22f),
                        size = Size(size.width * 0.8f, size.height * 0.6f),
                        cornerRadius = CornerRadius(2.dp.toPx()),
                        style = stroke,
                    )
                    drawLine(fg, Offset(size.width * 0.12f, size.height * 0.36f), Offset(size.width * 0.48f, size.height * 0.36f), sw, StrokeCap.Round)
                }
                ZenReaderToolbarActionKind.SearchDocument -> {
                    val r = size.minDimension * 0.32f
                    val c = Offset(size.width * 0.42f, size.height * 0.42f)
                    drawCircle(color = fg, radius = r, center = c, style = stroke)
                    drawLine(fg, Offset(c.x + r * 0.72f, c.y + r * 0.72f), Offset(size.width * 0.88f, size.height * 0.88f), sw, StrokeCap.Round)
                }
                ZenReaderToolbarActionKind.FontTier -> {
                    drawLine(fg, Offset(size.width * 0.14f, size.height * 0.24f), Offset(size.width * 0.64f, size.height * 0.24f), sw, StrokeCap.Round)
                    drawLine(fg, Offset(size.width * 0.39f, size.height * 0.24f), Offset(size.width * 0.39f, size.height * 0.82f), sw, StrokeCap.Round)
                    drawLine(fg, Offset(size.width * 0.64f, size.height * 0.48f), Offset(size.width * 0.9f, size.height * 0.48f), sw, StrokeCap.Round)
                    drawLine(fg, Offset(size.width * 0.77f, size.height * 0.48f), Offset(size.width * 0.77f, size.height * 0.82f), sw, StrokeCap.Round)
                }
                ZenReaderToolbarActionKind.ToggleTheme -> {
                    drawCircle(color = fg, radius = size.minDimension * 0.34f, style = stroke)
                    drawLine(fg, Offset(size.width * 0.5f, size.height * 0.16f), Offset(size.width * 0.5f, size.height * 0.84f), sw, StrokeCap.Round)
                }
            }
        }
    }
}

@Composable
fun QuietReaderSearchBar(
    query: String,
    resultSummary: String,
    hasMatches: Boolean,
    palette: ZenMonochromePalette = LocalZenMonochromePalette.current,
    density: ZenReaderChromeDensity = ZenReaderChromeDensity.Regular,
    onQueryChange: (String) -> Unit = {},
    onPrevious: () -> Unit = {},
    onNext: () -> Unit = {},
    onClear: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val targetDp = density.controlSizeDp.dp
    Column(modifier = modifier.fillMaxWidth().background(palette.surface)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = density.horizontalPaddingDp.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            ZenHairlineSearchField(
                query = query, placeholder = "Search document", palette = palette,
                onQueryChange = onQueryChange, onClear = onClear, modifier = Modifier.weight(1f),
                height = targetDp, showClearInline = false, inputTestTag = "quiet-search-input", accessibilityLabel = "Search document",
            )
            Text(resultSummary, fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = palette.secondaryText, textAlign = TextAlign.End, modifier = Modifier.widthIn(min = 48.dp))
            ZenActionButton("Prev", palette, onPrevious, enabled = hasMatches, minHeight = targetDp, minWidth = targetDp, testTagValue = "quiet-search-prev")
            ZenActionButton("Next", palette, onNext, enabled = hasMatches, minHeight = targetDp, minWidth = targetDp, testTagValue = "quiet-search-next")
            if (density.showsSearchClearButton) {
                ZenActionButton("Clear", palette, onClear, minHeight = targetDp, minWidth = targetDp, testTagValue = "quiet-search-clear")
            }
        }
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(palette.border))
    }
}

@Composable
fun QuietEmptyReaderView(
    configuration: ZenReaderChromeConfiguration = ZenReaderChromeConfiguration.Phase2Quiet,
    palette: ZenMonochromePalette = LocalZenMonochromePalette.current,
    onOpenDocument: () -> Unit = {},
    onOpenSample: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    Box(modifier = modifier.fillMaxSize().background(palette.background).padding(24.dp), contentAlignment = Alignment.TopCenter) {
        Column(modifier = Modifier.widthIn(max = 520.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(20.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(configuration.emptyHeading, fontSize = 24.sp, fontWeight = FontWeight.SemiBold, color = palette.primaryText)
                Text(configuration.emptySubtitle, fontSize = 14.sp, color = palette.secondaryText)
            }
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                ZenActionButton(configuration.openButtonTitle, palette, onOpenDocument, Modifier.fillMaxWidth(), inverted = true, minHeight = 44.dp, fontSizeSp = 15, testTagValue = "quiet-empty-open-file")
                ZenActionButton(configuration.sampleButtonTitle, palette, onOpenSample, Modifier.fillMaxWidth(), minHeight = 44.dp, fontSizeSp = 15, testTagValue = "quiet-empty-open-sample")
            }
        }
    }
}

@Composable
fun QuietProgressStatusView(
    title: String,
    palette: ZenMonochromePalette = LocalZenMonochromePalette.current,
    modifier: Modifier = Modifier,
) {
    Box(modifier = modifier.fillMaxSize().background(palette.background), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CircularProgressIndicator(color = palette.primaryText, strokeWidth = 2.dp)
            Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = palette.primaryText)
        }
    }
}

@Composable
fun QuietErrorReaderView(
    title: String,
    rawMessage: String? = null,
    palette: ZenMonochromePalette = LocalZenMonochromePalette.current,
    onOpenDocument: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    Box(modifier = modifier.fillMaxSize().background(palette.background).padding(24.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text(title, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = palette.primaryText, textAlign = TextAlign.Center)
            if (!rawMessage.isNullOrBlank()) {
                Text(PathRedactor.redactMessage(rawMessage), fontSize = 14.sp, color = palette.secondaryText, textAlign = TextAlign.Center)
            }
            ZenActionButton("Open Markdown", palette, onOpenDocument, inverted = true, minHeight = 40.dp, fontSizeSp = 14)
        }
    }
}

@Composable
fun QuietInlineBlockEditorCard(
    text: String,
    hasUnsavedChanges: Boolean = false,
    palette: ZenMonochromePalette = LocalZenMonochromePalette.current,
    onTextChange: (String) -> Unit = {},
    onCancel: () -> Unit = {},
    onSave: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    Surface(shape = RoundedCornerShape(10.dp), color = palette.secondarySurface, border = BorderStroke(1.dp, palette.border), modifier = modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(if (hasUnsavedChanges) "Unsaved block changes" else "Block", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = palette.secondaryText)
                Spacer(modifier = Modifier.weight(1f))
                Text("Inline edit", fontSize = 12.sp, color = palette.secondaryText)
            }
            Box(
                modifier = Modifier.fillMaxWidth().heightIn(min = 108.dp, max = 140.dp)
                    .background(palette.background, RoundedCornerShape(8.dp))
                    .border(1.dp, palette.border, RoundedCornerShape(8.dp)).padding(8.dp),
            ) {
                BasicTextField(
                    value = text, onValueChange = onTextChange, cursorBrush = SolidColor(palette.primaryText),
                    textStyle = TextStyle(color = palette.primaryText, fontSize = 13.sp, fontFamily = FontFamily.Monospace),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                ZenActionButton("Cancel", palette, onCancel, minHeight = 30.dp, testTagValue = "quiet-editor-cancel")
                ZenActionButton("Save", palette, onSave, inverted = true, minHeight = 30.dp, testTagValue = "quiet-editor-save")
            }
        }
    }
}
