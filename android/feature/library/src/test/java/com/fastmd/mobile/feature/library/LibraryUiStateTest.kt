package com.fastmd.mobile.feature.library

import com.fastmd.mobile.core.error.FastMdErrorCode
import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.reader.ReaderUiState
import com.fastmd.mobile.core.search.DocumentOpenTrigger
import com.fastmd.mobile.core.search.HistoryOpenRequest
import com.fastmd.mobile.core.search.HistoryPersistence
import com.fastmd.mobile.core.search.HistoryStore
import com.fastmd.mobile.core.search.ZenReaderChromeDensity
import com.fastmd.mobile.core.search.ZenReaderChromeState
import com.fastmd.mobile.core.search.ZenReaderQuietSurfaceKind
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LibraryUiStateTest {
    private fun req(id: String, name: String, path: String, title: String, body: String, ts: Long = 100L, localPath: String? = null) =
        HistoryOpenRequest(id, name, path, title, body, openedAtEpochMillis = ts, localFilePath = localPath, trigger = DocumentOpenTrigger.ExplicitOpen)

    @Test
    fun startsWithCollapsedHistoryAndTogglesToOfflineBm25Search() {
        val dir = Files.createTempDirectory("fastmd-feature-library-").toFile()
        try {
            val store = HistoryStore(HistoryPersistence(dir))
            store.recordOpen(req("doc-1", "topology.md", "/Users/example/Docs/topology.md", "Topology Spec", "Hypergraph incidence matrix and spectral ordering.", 100L))
            store.recordOpen(req("doc-2", "notes.md", "/Users/example/Docs/notes.md", "Daily Notes", "Plain markdown outline.", 200L))

            val controller = LibraryController(store)
            assertTrue(controller.currentState.isHistoryCollapsed)
            assertEquals(2, controller.currentState.entryCount)

            controller.toggleHistoryPanel()
            assertFalse(controller.currentState.isHistoryCollapsed)

            controller.onQueryChange("hyper")
            assertEquals(listOf("doc-1"), controller.currentState.historyDrawerState.displayedEntries.map { it.id })

            controller.collapseHistoryPanel()
            assertTrue(controller.currentState.isHistoryCollapsed)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun missingFilesAndClearConfirmationStaySafeInLibraryController() {
        val dir = Files.createTempDirectory("fastmd-feature-library-missing-").toFile()
        try {
            val docFile = File(dir, "draft.md").apply { writeText("# Draft\n\nContent.", Charsets.UTF_8) }
            val persistence = HistoryPersistence(File(dir, "appdata"))
            val store = HistoryStore(persistence)
            store.recordOpen(req("doc-draft", "draft.md", docFile.absolutePath, "Draft", "Content.", localPath = docFile.absolutePath))

            val controller = LibraryController(store)
            controller.expandHistoryPanel()
            assertTrue(docFile.delete())
            controller.refresh()
            assertEquals(1, controller.currentState.missingCount)

            val missingEntry = controller.currentState.historyDrawerState.displayedEntries.single()
            val opened = mutableListOf<String>()
            controller.selectEntry(missingEntry) { opened += it.id }
            assertTrue(opened.isEmpty())
            assertEquals(missingEntry.id, controller.currentState.historyDrawerState.missingNoticeEntry?.id)

            controller.requestClearHistory()
            controller.confirmClearHistory()
            assertEquals(0, controller.currentState.entryCount)
            assertFalse(persistence.historyFileExists() || persistence.searchIndexFileExists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun phase2QuietChromeStatesReflectMonochromeEmptyLoadingAndRedactedError() {
        val emptyChrome = ZenReaderChromeState.fromReaderState(ReaderUiState.Empty, ReaderThemeMode.Light, 393)
        assertTrue(emptyChrome.isHistoryCollapsed)
        assertEquals(ZenReaderQuietSurfaceKind.Empty, emptyChrome.surfaceKind)
        assertEquals(ZenReaderChromeDensity.Phone, emptyChrome.density)

        val loadingChrome = ZenReaderChromeState.fromReaderState(ReaderUiState.Loading("/Users/example/Private/guide.md"), ReaderThemeMode.Dark, 800)
        assertEquals("Loading ~/guide.md", (loadingChrome.surfaceKind as ZenReaderQuietSurfaceKind.Progress).title)

        val errChrome = ZenReaderChromeState.fromReaderState(
            ReaderUiState.Error(FastMdErrorCode.ReadIoFailure, "Could not open /Users/example/Private/secret.md", true),
            ReaderThemeMode.Light, 1280,
        )
        val errSurface = errChrome.surfaceKind as ZenReaderQuietSurfaceKind.Error
        assertEquals("Could not open ~/secret.md", errSurface.redactedMessage)
        assertTrue(errSurface.recoverable)
    }
}
