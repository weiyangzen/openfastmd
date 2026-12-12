package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.document.MarkdownLoadResult
import com.fastmd.mobile.core.render.MarkdownBlockKind
import com.fastmd.mobile.core.render.MarkdownRenderBlock
import com.fastmd.mobile.core.wire.WireOpenVia
import com.fastmd.mobile.core.wire.WireRecentLedger
import java.io.File
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class HistoryOpenRequest(
    val documentId: String,
    val displayName: String,
    val sourcePath: String,
    val title: String,
    val bodyText: String,
    val via: WireOpenVia = WireOpenVia.Picker,
    val openedAtEpochMillis: Long = System.currentTimeMillis(),
    val byteCount: Long? = null,
    val localFilePath: String? = null,
    val trigger: DocumentOpenTrigger = DocumentOpenTrigger.ExplicitOpen,
) {
    companion object {
        fun fromLoadResult(
            result: MarkdownLoadResult.Loaded,
            sourcePath: String? = null,
            renderedBlocks: List<MarkdownRenderBlock> = emptyList(),
            via: WireOpenVia = WireOpenVia.Picker,
            openedAtEpochMillis: Long = System.currentTimeMillis(),
            trigger: DocumentOpenTrigger = DocumentOpenTrigger.ExplicitOpen,
        ): HistoryOpenRequest {
            val headingTitle = renderedBlocks
                .firstOrNull { it.kind == MarkdownBlockKind.Heading }
                ?.plainText
            val body = if (renderedBlocks.isEmpty()) {
                result.document.source
            } else {
                renderedBlocks.joinToString(" ") { it.plainText }
            }
            val display = result.metadata.displayName ?: result.handle.displayName ?: "${result.document.title}.md"
            val rawRef = sourcePath ?: result.handle.reference.rawReference
            val localPath = when {
                sourcePath != null && sourcePath.startsWith("/") -> sourcePath
                result.handle.reference.scheme == "file" -> try {
                    java.net.URI(rawRef).path?.takeIf { it.startsWith("/") }
                } catch (_: Exception) {
                    null
                }
                else -> null
            }
            return HistoryOpenRequest(
                documentId = HistoryEntry.opaqueIdentifier(result.handle.id.value),
                displayName = display,
                sourcePath = rawRef,
                title = headingTitle ?: result.document.title.ifBlank { display },
                bodyText = body,
                via = via,
                openedAtEpochMillis = openedAtEpochMillis,
                byteCount = result.metadata.sizeBytes ?: result.handle.lastKnownSizeBytes,
                localFilePath = localPath,
                trigger = trigger,
            )
        }
    }
}

/**
 * Offline document history & search store: records only on explicit opens, supports missing-file states,
 * persists history + search index atomically, and deletes both files on clear().
 */
class HistoryStore(
    val persistence: HistoryPersistence,
    capacity: Int = 100,
    val semanticRecallConfiguration: SemanticRecallConfiguration = SemanticRecallConfiguration.DisabledDefault,
    val semanticRecallProvider: SemanticRecallProvider = DisabledSemanticRecallProvider(),
    private val existenceCheck: ((HistoryEntry) -> Boolean)? = null,
) {
    val capacity: Int = maxOf(1, capacity)

    private val _entries = MutableStateFlow<List<HistoryEntry>>(emptyList())
    val entries: StateFlow<List<HistoryEntry>> = _entries.asStateFlow()

    private val _searchIndex = MutableStateFlow(BM25SearchIndex())
    val searchIndex: StateFlow<BM25SearchIndex> = _searchIndex.asStateFlow()

    private val _panelPresentation = MutableStateFlow(HistoryPanelPresentation.Collapsed)
    val panelPresentation: StateFlow<HistoryPanelPresentation> = _panelPresentation.asStateFlow()

    private val _diagnosticEvents = MutableStateFlow<List<HistoryDiagnosticEvent>>(emptyList())
    val diagnosticEvents: StateFlow<List<HistoryDiagnosticEvent>> = _diagnosticEvents.asStateFlow()

    init {
        reloadFromDisk()
    }

    val currentEntries: List<HistoryEntry>
        get() = _entries.value

    val currentSearchIndex: BM25SearchIndex
        get() = _searchIndex.value

    val isPanelCollapsed: Boolean
        get() = _panelPresentation.value == HistoryPanelPresentation.Collapsed

    val isSemanticRecallEnabled: Boolean
        get() = semanticRecallConfiguration.isEnabled && semanticRecallProvider.isEnabled

    fun setPanelPresentation(presentation: HistoryPanelPresentation) {
        _panelPresentation.value = presentation
    }

    fun togglePanelPresentation() {
        _panelPresentation.value = if (isPanelCollapsed) {
            HistoryPanelPresentation.Expanded
        } else {
            HistoryPanelPresentation.Collapsed
        }
    }

    fun reloadFromDisk() {
        try {
            val loadedEntries = persistence.loadEntries()
            val bounded = sortedAndBounded(loadedEntries, capacity)
            _entries.value = bounded

            val loadedIndex = persistence.loadSearchIndex()
            _searchIndex.value = if (loadedIndex != null && loadedIndex.documentCount == bounded.size) {
                loadedIndex
            } else {
                BM25SearchIndex(bounded.map { it.searchDocument })
            }
            refreshAvailability(existenceCheck)
        } catch (error: Exception) {
            _entries.value = emptyList()
            _searchIndex.value = BM25SearchIndex()
            recordDiagnostic(
                category = "load-failed",
                redactedPath = persistence.historyFile.path,
                message = "Failed to load history: ${error.message ?: error.javaClass.simpleName}",
            )
        }
    }

    /**
     * Records a history item only when `request.trigger == DocumentOpenTrigger.ExplicitOpen`.
     * Passive selection/preview is a strict no-op.
     */
    fun recordOpen(request: HistoryOpenRequest): Boolean {
        if (request.trigger != DocumentOpenTrigger.ExplicitOpen) {
            return false
        }

        val current = _entries.value
        val existing = current.firstOrNull { it.id == request.documentId }
        val updated = HistoryEntry.normalized(
            id = request.documentId,
            displayName = request.displayName,
            redactedPath = request.sourcePath,
            title = request.title,
            bodyPreview = request.bodyText,
            lastOpenedEpochMillis = maxOf(
                request.openedAtEpochMillis,
                existing?.lastOpenedEpochMillis ?: request.openedAtEpochMillis,
            ),
            openCount = (existing?.normalizedOpenCount ?: 0) + 1,
            missing = false,
            byteCount = request.byteCount ?: existing?.byteCount,
            via = request.via,
            localFilePath = request.localFilePath ?: existing?.localFilePath,
        )

        val nextEntries = sortedAndBounded(
            listOf(updated) + current.filterNot { it.id == request.documentId },
            capacity,
        )
        _entries.value = nextEntries
        _searchIndex.value = BM25SearchIndex(nextEntries.map { it.searchDocument })
        persistState(contextPath = request.sourcePath)
        return true
    }

    /**
     * Passive selection changes must never write history or create index files.
     */
    fun handlePassiveSelectionChanged(@Suppress("UNUSED_PARAMETER") documentIds: List<String>) {
        // Explicit no-op by contract: passive selection never records history.
    }

    /**
     * Updates `missing` status on all entries without throwing if source files have been deleted.
     */
    fun refreshAvailability(exists: ((HistoryEntry) -> Boolean)? = null): List<HistoryEntry> {
        val checker = exists ?: existenceCheck ?: ::defaultFileExists
        val updated = _entries.value.map { entry ->
            val available = try {
                checker(entry)
            } catch (_: Exception) {
                false
            }
            if (available == !entry.missing) {
                entry
            } else {
                entry.updating(missing = !available)
            }
        }
        _entries.value = updated
        return updated
    }

    fun entry(id: String): HistoryEntry? =
        refreshAvailability(existenceCheck).firstOrNull { it.id == id }

    fun search(query: String, limit: Int = 10): List<HistorySearchResult> {
        val trimmed = query.trim()
        if (trimmed.isEmpty() || limit <= 0) return emptyList()

        val refreshed = refreshAvailability(existenceCheck)
        val byId = refreshed.associateBy { it.id }
        val hits = _searchIndex.value.query(trimmed, limit = limit)

        val combined = ArrayList<HistorySearchResult>(hits.size)
        for (hit in hits) {
            val entry = byId[hit.id] ?: continue
            combined += HistorySearchResult(entry = entry, score = hit.score)
        }

        if (isSemanticRecallEnabled && combined.size < limit) {
            val seen = combined.mapTo(HashSet()) { it.id }
            for (candidate in semanticRecallProvider.recallCandidates(trimmed, limit)) {
                if (!seen.add(candidate.id)) continue
                val entry = byId[candidate.id] ?: continue
                combined += HistorySearchResult(entry = entry, score = candidate.score)
                if (combined.size >= limit) break
            }
        }

        return combined
    }

    fun wireLedger(): WireRecentLedger {
        val current = refreshAvailability(existenceCheck)
        return WireRecentLedger(entries = current.map { it.toWireLedgerEntry() })
    }

    /**
     * Clears all entries, resets the offline index, and deletes both history and search index files from disk.
     */
    fun clear() {
        _entries.value = emptyList()
        _searchIndex.value = BM25SearchIndex()
        persistence.clearAllFiles()
        recordDiagnostic(
            category = "history-cleared",
            redactedPath = persistence.directory.path,
            message = "Cleared history and deleted search index.",
        )
    }

    fun diagnostics(): HistoryDiagnosticsReport {
        val current = refreshAvailability(existenceCheck)
        return HistoryDiagnosticsReport(
            entryCount = current.size,
            missingCount = current.count { it.missing },
            indexedTermCount = _searchIndex.value.vocabularyCount,
            semanticRecallEnabled = isSemanticRecallEnabled,
            historyFilePresent = persistence.historyFileExists(),
            searchIndexFilePresent = persistence.searchIndexFileExists(),
            storageDirectoryRedacted = persistence.directory.path,
            redactedPaths = current.map { it.sanitizedRedactedPath },
            events = _diagnosticEvents.value,
        )
    }

    private fun persistState(contextPath: String) {
        try {
            persistence.save(entries = _entries.value, searchIndex = _searchIndex.value)
        } catch (error: Exception) {
            recordDiagnostic(
                category = "save-failed",
                redactedPath = contextPath,
                message = "Failed to persist history: ${error.message ?: error.javaClass.simpleName}",
            )
        }
    }

    private fun recordDiagnostic(
        category: String,
        redactedPath: String?,
        message: String,
    ) {
        val event = HistoryDiagnosticEvent(
            timestamp = HistoryTimestampFormatter.iso8601UTC(System.currentTimeMillis()),
            category = category,
            redactedPath = redactedPath,
            message = message,
        )
        val next = (_diagnosticEvents.value + event).takeLast(64)
        _diagnosticEvents.value = next
    }

    companion object {
        private fun sortedAndBounded(entries: List<HistoryEntry>, limit: Int): List<HistoryEntry> {
            val uniqueById = LinkedHashMap<String, HistoryEntry>(entries.size)
            for (entry in entries) {
                val existing = uniqueById[entry.id]
                if (existing == null || entry.lastOpenedEpochMillis >= existing.lastOpenedEpochMillis) {
                    uniqueById[entry.id] = entry
                }
            }
            return uniqueById.values
                .sortedWith(
                    compareByDescending<HistoryEntry> { it.lastOpenedEpochMillis }
                        .thenBy { it.id },
                )
                .take(limit)
        }

        private fun defaultFileExists(entry: HistoryEntry): Boolean {
            val localPath = entry.localFilePath ?: return true
            return File(localPath).exists()
        }
    }
}
