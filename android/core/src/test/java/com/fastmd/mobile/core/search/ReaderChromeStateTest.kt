package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.document.DocumentOrigin
import com.fastmd.mobile.core.document.MarkdownDocument
import com.fastmd.mobile.core.error.FastMdErrorCode
import com.fastmd.mobile.core.markdown.StructuredMarkdownParser
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.reader.ReaderUiState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReaderChromeStateTest {
    @Test
    fun defaultsCollapsedAndMonochromeAlignedWithPhase2() {
        val chrome = ZenReaderChromeConfiguration.Phase2Quiet
        assertTrue(chrome.keepsHistoryFoldedByDefault)
        assertEquals(HistoryPanelPresentation.Collapsed, chrome.defaultHistoryPresentation)

        val light = ZenReaderPaletteTokens.paletteFor(ReaderThemeMode.Light)
        val dark = ZenReaderPaletteTokens.paletteFor(ReaderThemeMode.Dark)
        assertEquals(0xFFFFFFFFL, light.backgroundArgb)
        assertEquals(0xFF000000L, dark.backgroundArgb)
        assertZeroChroma(light)
        assertZeroChroma(dark)

        assertNull(ZenReaderChromeDensity.forWidthDp(393).historyPaneWidthDp)
        assertFalse(ZenReaderChromeDensity.forWidthDp(393).showsSubtitle)
        assertEquals(300, ZenReaderChromeDensity.forWidthDp(1280).historyPaneWidthDp)
    }

    @Test
    fun errorChromeRedactsHomePathsAndPrivateIps() {
        val sampleIp = listOf("172", "16", "0", "9").joinToString(".")
        val chrome = ZenReaderChromeState.fromReaderState(
            uiState = ReaderUiState.Error(
                code = FastMdErrorCode.ReadIoFailure,
                message = "Cannot read /Users/example/Docs/secret.md on $sampleIp",
                recoverable = true,
            ),
            themeMode = ReaderThemeMode.Dark,
            widthDp = 412,
        )

        val surface = chrome.surfaceKind as ZenReaderQuietSurfaceKind.Error
        assertTrue(chrome.isHistoryCollapsed)
        assertEquals(ZenReaderPaletteTokens.PureDark, chrome.palette)
        assertFalse(surface.redactedMessage!!.contains("/" + "Users/"))
        assertFalse(surface.redactedMessage!!.contains(sampleIp))
        assertTrue(surface.redactedMessage!!.contains("~/secret.md"))
    }

    @Test
    fun readyChromeUsesDocumentTitleAndLineCount() {
        val doc = MarkdownDocument(
            title = "Readme",
            source = "# Readme\n\nBody",
            origin = DocumentOrigin.AppCreated,
            isWritable = false,
        )
        val ready = ReaderUiState.Ready(
            document = doc,
            renderModel = StructuredMarkdownParser.parse(doc.source),
            fontTier = FontTier.Default,
        )
        val chrome = ZenReaderChromeState.fromReaderState(ready, widthDp = 800)
        assertEquals(ZenReaderQuietSurfaceKind.Document, chrome.surfaceKind)
        assertEquals("Readme", chrome.toolbarTitle)
        assertEquals("3 lines", chrome.toolbarSubtitle)
    }

    private fun assertZeroChroma(palette: ZenReaderPaletteTokens) {
        for (argb in listOf(
            palette.backgroundArgb,
            palette.surfaceArgb,
            palette.secondarySurfaceArgb,
            palette.primaryTextArgb,
            palette.secondaryTextArgb,
            palette.borderArgb,
        )) {
            val r = (argb ushr 16) and 0xFF
            val g = (argb ushr 8) and 0xFF
            val b = argb and 0xFF
            assertEquals("Expected neutral R=G for 0x${argb.toString(16)}", r, g)
            assertEquals("Expected neutral G=B for 0x${argb.toString(16)}", g, b)
        }
    }
}
