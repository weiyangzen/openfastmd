package com.fastmd.mobile.feature.history

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.search.ZenReaderChromeDensity
import com.fastmd.mobile.core.search.ZenReaderPaletteTokens

@Immutable
data class ZenMonochromePalette(
    val background: Color,
    val surface: Color,
    val secondarySurface: Color,
    val primaryText: Color,
    val secondaryText: Color,
    val border: Color,
) {
    val invertedFill: Color get() = primaryText
    val invertedText: Color get() = background

    companion object {
        fun fromTokens(tokens: ZenReaderPaletteTokens) = ZenMonochromePalette(
            background = Color(tokens.backgroundArgb),
            surface = Color(tokens.surfaceArgb),
            secondarySurface = Color(tokens.secondarySurfaceArgb),
            primaryText = Color(tokens.primaryTextArgb),
            secondaryText = Color(tokens.secondaryTextArgb),
            border = Color(tokens.borderArgb),
        )

        fun forThemeMode(themeMode: ReaderThemeMode) = fromTokens(ZenReaderPaletteTokens.paletteFor(themeMode))
    }
}

val LocalZenMonochromePalette = staticCompositionLocalOf { ZenMonochromePalette.forThemeMode(ReaderThemeMode.Light) }

fun zenMonochromeColorScheme(themeMode: ReaderThemeMode): ColorScheme {
    val p = ZenMonochromePalette.forThemeMode(themeMode)
    return if (themeMode == ReaderThemeMode.Light) {
        lightColorScheme(
            primary = p.primaryText, onPrimary = p.background, secondary = p.secondaryText, onSecondary = p.background,
            background = p.background, onBackground = p.primaryText, surface = p.surface, onSurface = p.primaryText,
            surfaceVariant = p.secondarySurface, onSurfaceVariant = p.secondaryText, outline = p.border,
            outlineVariant = p.border, error = p.primaryText, onError = p.background,
        )
    } else {
        darkColorScheme(
            primary = p.primaryText, onPrimary = p.background, secondary = p.secondaryText, onSecondary = p.background,
            background = p.background, onBackground = p.primaryText, surface = p.surface, onSurface = p.primaryText,
            surfaceVariant = p.secondarySurface, onSurfaceVariant = p.secondaryText, outline = p.border,
            outlineVariant = p.border, error = p.primaryText, onError = p.background,
        )
    }
}

@Composable
fun ZenReaderTheme(themeMode: ReaderThemeMode = ReaderThemeMode.Light, content: @Composable () -> Unit) {
    val palette = ZenMonochromePalette.forThemeMode(themeMode)
    CompositionLocalProvider(LocalZenMonochromePalette provides palette) {
        MaterialTheme(colorScheme = zenMonochromeColorScheme(themeMode), content = content)
    }
}

@Composable
fun ZenActionButton(
    label: String,
    palette: ZenMonochromePalette,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    inverted: Boolean = false,
    enabled: Boolean = true,
    minHeight: Dp = 36.dp,
    minWidth: Dp = 0.dp,
    fontSizeSp: Int = 12,
    testTagValue: String? = null,
    accessibilityLabel: String? = null,
) {
    val bg = if (inverted) palette.invertedFill else palette.surface
    val fg = when {
        !enabled -> palette.secondaryText
        inverted -> palette.invertedText
        else -> palette.primaryText
    }
    var mod = modifier.heightIn(min = minHeight)
    if (minWidth > 0.dp) mod = mod.widthIn(min = minWidth)
    if (testTagValue != null) mod = mod.testTag(testTagValue)
    if (accessibilityLabel != null) mod = mod.semantics { contentDescription = accessibilityLabel }
    Surface(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape(8.dp),
        color = bg,
        border = if (inverted) null else BorderStroke(1.dp, palette.border),
        modifier = mod,
    ) {
        Box(modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
            Text(text = label, fontSize = fontSizeSp.sp, fontWeight = FontWeight.SemiBold, color = fg)
        }
    }
}

@Composable
fun ZenHairlineSearchField(
    query: String,
    placeholder: String,
    palette: ZenMonochromePalette,
    onQueryChange: (String) -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
    height: Dp = 36.dp,
    showClearInline: Boolean = true,
    inputTestTag: String = "search-input",
    accessibilityLabel: String = "Search",
) {
    Row(
        modifier = modifier
            .height(height)
            .background(palette.surface, RoundedCornerShape(8.dp))
            .border(1.dp, palette.border, RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (query.isEmpty()) {
                Text(text = placeholder, fontSize = 13.sp, color = palette.secondaryText, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            BasicTextField(
                value = query,
                onValueChange = onQueryChange,
                singleLine = true,
                cursorBrush = SolidColor(palette.primaryText),
                textStyle = TextStyle(color = palette.primaryText, fontSize = 13.sp),
                modifier = Modifier.fillMaxWidth().testTag(inputTestTag).semantics { contentDescription = accessibilityLabel },
            )
        }
        if (showClearInline && query.isNotEmpty()) {
            Text(
                text = "Clear",
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                color = palette.secondaryText,
                modifier = Modifier.clickable(onClick = onClear).padding(horizontal = 4.dp, vertical = 2.dp),
            )
        }
    }
}

fun zenDensityForWidthDp(widthDp: Int): ZenReaderChromeDensity = ZenReaderChromeDensity.forWidthDp(widthDp)
