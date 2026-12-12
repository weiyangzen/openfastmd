package com.fastmd.mobile.feature.history

import com.fastmd.mobile.core.reader.ReaderThemeMode
import com.fastmd.mobile.core.search.DocumentOpenTrigger
import com.fastmd.mobile.core.search.HistoryOpenRequest
import com.fastmd.mobile.core.search.HistoryPanelPresentation
import com.fastmd.mobile.core.search.HistoryPersistence
import com.fastmd.mobile.core.search.HistoryStore
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HistoryUiStateTest {
    private fun req(id: String, name: String, path: String, title: String, body: String, ts: Long = 100L, localPath: String? = null) =
        HistoryOpenRequest(id, name, path, title, body, openedAtEpochMillis = ts, localFilePath = localPath, trigger = DocumentOpenTrigger.ExplicitOpen)

    @Test
    fun controllerDefaultsCollapsedAndSearchesWithOfflineBm25AndTrie() {
        val dir = Files.createTempDirectory("fastmd-feature-history-").toFile()
        try {
            val store = HistoryStore(HistoryPersistence(dir))
            val controller = HistoryDrawerController(store)

            assertTrue(controller.currentState.isCollapsed)
            assertEquals(HistoryPanelPresentation.Collapsed, controller.currentState.presentation)
            assertEquals("No Recent", controller.currentState.emptyStateMessage)

            store.recordOpen(req("d1", "diagram-notes.md", "/Users/example/Docs/diagram-notes.md", "Diagram Notes", "Mermaid and Mallard diagrams offline.", 1000L))
            store.recordOpen(req("d2", "release.md", "/Users/example/Docs/release.md", "Release", "Matrix checklist.", 2000L))

            controller.expand()
            assertFalse(controller.currentState.isCollapsed)
            assertEquals(2, controller.currentState.displayedEntries.size)

            controller.onQueryChange("diag")
            assertEquals(listOf("d1"), controller.currentState.displayedEntries.map { it.id })

            controller.onQueryChange("zebra")
            assertTrue(controller.currentState.displayedEntries.isEmpty())
            assertEquals("No Results", controller.currentState.emptyStateMessage)

            controller.clearSearch()
            assertEquals(2, controller.currentState.displayedEntries.size)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun missingEntryShowsNoticeInsteadOfOpeningAndClearConfirmationDeletesFiles() {
        val dir = Files.createTempDirectory("fastmd-feature-history-clear-").toFile()
        try {
            val docFile = File(dir, "vanish.md").apply { writeText("# Vanish\n\nTemporary note.", Charsets.UTF_8) }
            val persistence = HistoryPersistence(File(dir, "appdata"))
            val store = HistoryStore(persistence)
            store.recordOpen(req("doc-vanish", "vanish.md", docFile.absolutePath, "Vanish", "Temporary note.", localPath = docFile.absolutePath))

            val controller = HistoryDrawerController(store)
            controller.expand()

            assertTrue(docFile.delete())
            controller.refresh()
            val missingEntry = controller.currentState.displayedEntries.single()
            assertTrue(missingEntry.missing)

            val openedIds = mutableListOf<String>()
            controller.selectEntry(missingEntry) { openedIds += it.id }
            assertTrue(openedIds.isEmpty())
            assertNotNull(controller.currentState.missingNoticeEntry)

            controller.dismissMissingNotice()
            assertNull(controller.currentState.missingNoticeEntry)

            controller.requestClearHistory()
            assertTrue(controller.currentState.confirmClearPresented)
            controller.cancelClearHistory()
            assertFalse(controller.currentState.confirmClearPresented)
            assertTrue(persistence.historyFileExists())

            controller.requestClearHistory()
            controller.confirmClearHistory()
            assertTrue(controller.currentState.entries.isEmpty())
            assertFalse(persistence.historyFileExists() || persistence.searchIndexFileExists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun keyboardNavigationMovesAcrossDisplayedEntriesAndThemeIsMonochrome() {
        val dir = Files.createTempDirectory("fastmd-feature-history-nav-").toFile()
        try {
            val store = HistoryStore(HistoryPersistence(dir))
            store.recordOpen(req("doc-a", "a.md", "/Users/example/a.md", "Alpha", "Alpha content", 100L))
            store.recordOpen(req("doc-b", "b.md", "/Users/example/b.md", "Beta", "Beta content", 200L))

            val controller = HistoryDrawerController(store)
            controller.expand()
            assertEquals(0, controller.currentState.selectedIndex)

            controller.moveSelectionNext()
            assertEquals(1, controller.currentState.selectedIndex)
            controller.moveSelectionPrevious()
            assertEquals(0, controller.currentState.selectedIndex)
            controller.moveSelectionLast()
            assertEquals(1, controller.currentState.selectedIndex)

            val activated = mutableListOf<String>()
            assertTrue(controller.activateSelected { activated += it.id })
            assertEquals(listOf("doc-a"), activated)

            for (mode in ReaderThemeMode.entries) {
                val p = ZenMonochromePalette.forThemeMode(mode)
                for (color in listOf(p.background, p.surface, p.secondarySurface, p.primaryText, p.secondaryText)) {
                    assertEquals(color.red, color.green, 0.0001f)
                    assertEquals(color.green, color.blue, 0.0001f)
                }
            }
        } finally {
            dir.deleteRecursively()
        }
    }
}
