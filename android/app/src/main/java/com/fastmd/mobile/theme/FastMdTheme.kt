package com.fastmd.mobile.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import com.fastmd.mobile.core.performance.AndroidPerformanceProfile
import com.fastmd.mobile.core.performance.LocalAndroidPerformanceProfile
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.theme.FastMdSemanticColors
import com.fastmd.mobile.core.theme.LocalFastMdSemanticColors

@Composable
fun FastMdTheme(
    themeMode: ReaderThemeMode,
    performanceProfile: AndroidPerformanceProfile,
    content: @Composable () -> Unit,
) {
    val colorScheme = fastMdColorSchemeFor(themeMode)
    val semanticColors = fastMdSemanticColorsFor(themeMode)

    androidx.compose.runtime.CompositionLocalProvider(
        LocalFastMdSemanticColors provides semanticColors,
        LocalAndroidPerformanceProfile provides performanceProfile,
    ) {
        MaterialTheme(
            colorScheme = colorScheme,
            content = content,
        )
    }
}

fun fastMdColorSchemeFor(themeMode: ReaderThemeMode): ColorScheme =
    when (themeMode) {
        ReaderThemeMode.Light -> lightFastMdColorScheme
        ReaderThemeMode.Dark -> darkFastMdColorScheme
    }

fun fastMdSemanticColorsFor(themeMode: ReaderThemeMode): FastMdSemanticColors =
    when (themeMode) {
        ReaderThemeMode.Light -> lightSemanticColors
        ReaderThemeMode.Dark -> darkSemanticColors
    }

/**
 * Pure zero-chroma monochrome neutral grayscale palette for Open/Free builds.
 * Every color strictly satisfies R == G == B.
 */
private val lightFastMdColorScheme: ColorScheme = lightColorScheme(
    primary = Color(0xFF1F1F1F),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFE5E5E5),
    onPrimaryContainer = Color(0xFF121212),
    secondary = Color(0xFF4A4A4A),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFEDEDED),
    onSecondaryContainer = Color(0xFF1A1A1A),
    tertiary = Color(0xFF333333),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFDCDCDC),
    onTertiaryContainer = Color(0xFF121212),
    background = Color(0xFFFFFFFF),
    onBackground = Color(0xFF121212),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF121212),
    surfaceVariant = Color(0xFFF0F0F0),
    onSurfaceVariant = Color(0xFF4D4D4D),
    surfaceTint = Color(0xFF1F1F1F),
    inverseSurface = Color(0xFF1E1E1E),
    inverseOnSurface = Color(0xFFF5F5F5),
    inversePrimary = Color(0xFFE0E0E0),
    outline = Color(0xFF767676),
    outlineVariant = Color(0xFFC8C8C8),
    scrim = Color(0xFF000000),
    error = Color(0xFF262626),
    onError = Color(0xFFFFFFFF),
    errorContainer = Color(0xFFE3E3E3),
    onErrorContainer = Color(0xFF121212),
)

private val darkFastMdColorScheme: ColorScheme = darkColorScheme(
    primary = Color(0xFFE8E8E8),
    onPrimary = Color(0xFF121212),
    primaryContainer = Color(0xFF2E2E2E),
    onPrimaryContainer = Color(0xFFF5F5F5),
    secondary = Color(0xFFC4C4C4),
    onSecondary = Color(0xFF1A1A1A),
    secondaryContainer = Color(0xFF262626),
    onSecondaryContainer = Color(0xFFEAEAEA),
    tertiary = Color(0xFFD4D4D4),
    onTertiary = Color(0xFF141414),
    tertiaryContainer = Color(0xFF3A3A3A),
    onTertiaryContainer = Color(0xFFF5F5F5),
    background = Color(0xFF0F0F0F),
    onBackground = Color(0xFFECECEC),
    surface = Color(0xFF0F0F0F),
    onSurface = Color(0xFFECECEC),
    surfaceVariant = Color(0xFF242424),
    onSurfaceVariant = Color(0xFFBDBDBD),
    surfaceTint = Color(0xFFE8E8E8),
    inverseSurface = Color(0xFFE8E8E8),
    inverseOnSurface = Color(0xFF141414),
    inversePrimary = Color(0xFF222222),
    outline = Color(0xFF8C8C8C),
    outlineVariant = Color(0xFF3D3D3D),
    scrim = Color(0xFF000000),
    error = Color(0xFFD9D9D9),
    onError = Color(0xFF121212),
    errorContainer = Color(0xFF333333),
    onErrorContainer = Color(0xFFF2F2F2),
)

private val lightSemanticColors = FastMdSemanticColors(
    background = Color(0xFFFFFFFF),
    foreground = Color(0xFF121212),
    muted = Color(0xFF595959),
    border = Color(0xFFC8C8C8),
    codeBackground = Color(0xFFF2F2F2),
    quoteBorder = Color(0xFF3A3A3A),
    link = Color(0xFF1F1F1F),
    danger = Color(0xFF262626),
    success = Color(0xFF333333),
)

private val darkSemanticColors = FastMdSemanticColors(
    background = Color(0xFF0F0F0F),
    foreground = Color(0xFFECECEC),
    muted = Color(0xFFBDBDBD),
    border = Color(0xFF3D3D3D),
    codeBackground = Color(0xFF1E1E1E),
    quoteBorder = Color(0xFFD0D0D0),
    link = Color(0xFFE8E8E8),
    danger = Color(0xFFD9D9D9),
    success = Color(0xFFC8C8C8),
)
