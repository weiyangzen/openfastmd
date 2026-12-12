package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.diagnostics.DiagnosticsRedactionPolicy
import com.fastmd.mobile.core.wire.WireFormatCodec
import com.fastmd.mobile.core.wire.WireKind
import com.fastmd.mobile.core.wire.WireOpenVia
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HistoryStoreTest {
    private fun req(
        id: String,
        name: String,
        path: String,
        title: String,
        body: String,
        via: WireOpenVia = WireOpenVia.Picker,
        localPath: String? = null,
        trigger: DocumentOpenTrigger = DocumentOpenTrigger.ExplicitOpen,
    ) = HistoryOpenRequest(
        documentId = id, displayName = name, sourcePath = path, title = title,
        bodyText = body, via = via, localFilePath = localPath, trigger = trigger,
    )

    @Test
    fun recordsOnlyExplicitOpensAndNeverPassiveSelectionOrPreview() {
        val dir = Files.createTempDirectory("fastmd-history-explicit-").toFile()
        try {
            val persistence = HistoryPersistence(dir)
            val store = HistoryStore(persistence = persistence)

            assertTrue(store.isPanelCollapsed)
            assertFalse(store.isSemanticRecallEnabled)
            assertFalse(store.semanticRecallConfiguration.allowsNetworkDownloads)
            assertEquals(emptyList<SearchHit>(), store.semanticRecallProvider.recallCandidates("notes", 5))

            store.handlePassiveSelectionChanged(listOf("doc-1", "doc-2"))
            assertFalse(store.recordOpen(req("doc-1", "passive.md", "/Users/example/Docs/passive.md", "Passive", "passive selection", trigger = DocumentOpenTrigger.PassiveSelection)))
            assertFalse(store.recordOpen(req("doc-2", "preview.md", "/Users/example/Docs/preview.md", "Preview", "passive preview", trigger = DocumentOpenTrigger.PassivePreview)))
            assertTrue(store.currentEntries.isEmpty())
            assertFalse(persistence.historyFileExists())
            assertFalse(persistence.searchIndexFileExists())

            assertTrue(store.recordOpen(req(HistoryEntry.opaqueIdentifier("/Users/example/Docs/notes.md"), "notes.md", "/Users/example/Docs/notes.md", "Architecture Notes", "Trie prefix search with BM25 ranking offline.")))
            assertEquals(1, store.currentEntries.size)
            assertTrue(persistence.historyFileExists())
            assertTrue(persistence.searchIndexFileExists())

            val reloaded = HistoryStore(persistence = persistence)
            assertEquals(1, reloaded.currentEntries.size)
            assertEquals("notes.md", reloaded.currentEntries.first().sanitizedDisplayName)
            assertEquals("~/notes.md", reloaded.currentEntries.first().sanitizedRedactedPath)
            assertEquals(listOf("notes.md"), reloaded.search("bm25", limit = 5).map { it.entry.sanitizedDisplayName })
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun clearRemovesBothHistoryAndSearchIndexFilesFromDisk() {
        val dir = Files.createTempDirectory("fastmd-history-clear-").toFile()
        try {
            val persistence = HistoryPersistence(dir)
            val store = HistoryStore(persistence = persistence)
            store.recordOpen(req("doc-spec", "spec.md", "/Users/example/Docs/spec.md", "Mallard Spec", "Hypergraph and Petri net semantics."))
            assertTrue(persistence.historyFile.exists() && persistence.searchIndexFile.exists())

            store.clear()
            assertTrue(store.currentEntries.isEmpty())
            assertEquals(emptyList<HistorySearchResult>(), store.search("hypergraph", limit = 5))
            assertFalse(persistence.historyFile.exists())
            assertFalse(persistence.searchIndexFile.exists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun missingFileStateIsFlaggedWithoutCrashingWhenSourceDeleted() {
        val dir = Files.createTempDirectory("fastmd-history-missing-").toFile()
        try {
            val docFile = File(dir, "ephemeral.md").apply { writeText("# Ephemeral\n\nLocal offline document.", Charsets.UTF_8) }
            val persistence = HistoryPersistence(File(dir, "appdata"))
            val store = HistoryStore(persistence = persistence)

            assertTrue(store.recordOpen(req(HistoryEntry.opaqueIdentifier(docFile.absolutePath), "ephemeral.md", docFile.absolutePath, "Ephemeral", "Local offline document.", localPath = docFile.absolutePath)))
            assertFalse(store.currentEntries.first().missing)
            assertTrue(docFile.delete())

            val refreshed = store.refreshAvailability()
            assertEquals(1, refreshed.size)
            assertTrue(refreshed.first().missing)

            val reloaded = HistoryStore(persistence = persistence)
            assertTrue(reloaded.currentEntries.single().missing)
            assertTrue(reloaded.search("ephemeral", limit = 5).single().entry.missing)

            val ledgerEntry = reloaded.wireLedger().entries.single()
            assertTrue(ledgerEntry.missing && !ledgerEntry.redactedPath.startsWith("/"))
            val valid = WireFormatCodec.validateJson(
                WireKind.RecentLedger,
                """{"entries":[{"entryId":"${ledgerEntry.entryId}","displayName":"${ledgerEntry.displayName}","redactedPath":"${ledgerEntry.redactedPath}","lastOpenedAt":"${ledgerEntry.lastOpenedAt}","missing":${ledgerEntry.missing}}]}""",
            )
            assertTrue("Wire recentLedger invalid: ${valid.errors}", valid.ok)

            reloaded.clear()
            assertTrue(HistoryStore(persistence = persistence).currentEntries.isEmpty())
            assertFalse(persistence.historyFileExists() || persistence.searchIndexFileExists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun pathRedactionAndDiagnosticsContainNoRawPersonalPathsOrPrivateIps() {
        assertEquals("~/secret.md", PathRedactor.redact("/Users/example/Private/secret.md"))
        assertEquals("~/url.md", PathRedactor.redact("file:///Users/example/Private/url.md"))
        assertEquals("~/note.md", PathRedactor.redact("content://com.android.externalstorage/document/note.md"))
        assertEquals("~/todo.md", PathRedactor.redact("/home/tester/notes/todo.md"))
        assertEquals("~/plan.md", PathRedactor.redact("C:\\Users\\alice\\Docs\\plan.md"))
        assertEquals("notes/relative.md", PathRedactor.redact("notes/relative.md"))

        val opaque = HistoryEntry.opaqueIdentifier("/Users/example/Private/secret.md")
        assertTrue(opaque.startsWith("hist:") && !opaque.contains("example") && !opaque.contains("secret"))

        val sampleIp = listOf("192", "168", "100", "42").joinToString(".")
        val secondIp = listOf("10", "0", "0", "7").joinToString(".")
        val scrubbed = PathRedactor.redactMessage("Failed reading /Users/example/Secrets/key.md from $sampleIp and $secondIp")
        assertFalse(scrubbed.contains("/" + "Users/") || scrubbed.contains(sampleIp) || scrubbed.contains(secondIp))
        assertTrue(scrubbed.contains("~/key.md") && scrubbed.contains("[redacted-ip]"))

        val dir = Files.createTempDirectory("fastmd-history-diag-").toFile()
        try {
            val store = HistoryStore(persistence = HistoryPersistence(dir))
            store.recordOpen(req("doc-private", "private.md", "/Users/example/Desktop/private.md", "Private", "Confidential content"))
            store.clear()

            val report = store.diagnostics()
            val text = report.toRedactedText()
            DiagnosticsRedactionPolicy.requireRedacted(text)
            assertFalse(text.contains("/" + "Users/") || text.contains("/" + "home/") || text.contains("://"))
            assertFalse(report.semanticRecallEnabled)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun semanticRecallConfigEnforcesOfflineZeroNetworkInvariant() {
        val cfg = SemanticRecallConfiguration(isEnabled = true, allowsNetworkDownloads = true)
        assertTrue(cfg.isEnabled && !cfg.allowsNetworkDownloads)
        val defaultCfg = SemanticRecallConfiguration.DisabledDefault
        assertFalse(defaultCfg.isEnabled || defaultCfg.allowsNetworkDownloads)
    }
}
