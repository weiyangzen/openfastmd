package com.fastmd.mobile.core.theme

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

@Immutable
data class FastMdSemanticColors(
    val background: Color,
    val foreground: Color,
    val muted: Color,
    val border: Color,
    val codeBackground: Color,
    val quoteBorder: Color,
    val link: Color,
    val danger: Color,
    val success: Color,
)

val LocalFastMdSemanticColors = staticCompositionLocalOf {
    FastMdSemanticColors(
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
}
