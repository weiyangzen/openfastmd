package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.wire.JsonCodec
import com.fastmd.mobile.core.wire.JsonValue
import java.io.File
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Manages atomic local persistence and full disk deletion of history and offline BM25 search index files.
 */
class HistoryPersistence(
    val directory: File,
    historyFileName: String = DEFAULT_HISTORY_FILE_NAME,
    searchIndexFileName: String = DEFAULT_SEARCH_INDEX_FILE_NAME,
    maximumByteCount: Int = DEFAULT_MAXIMUM_BYTE_COUNT,
) {
    val historyFile: File = File(directory, historyFileName)
    val searchIndexFile: File = File(directory, searchIndexFileName)
    val maximumByteCount: Int = maxOf(1024, maximumByteCount)

    fun historyFileExists(): Boolean = historyFile.exists()

    fun searchIndexFileExists(): Boolean = searchIndexFile.exists()

    fun loadEntries(): List<HistoryEntry> {
        if (!historyFile.exists()) return emptyList()
        validateReadableFile(historyFile)
        val bytes = historyFile.readBytes()
        if (bytes.size > maximumByteCount) {
            throw HistoryStorageException.PayloadTooLarge(bytes.size, maximumByteCount)
        }
        val parsed = JsonCodec.parse(bytes.toString(Charsets.UTF_8)) as? JsonValue.ObjectValue
            ?: return emptyList()
        val items = (parsed.entries["entries"] as? JsonValue.ArrayValue)?.items.orEmpty()
        return items.mapNotNull(HistoryEntry::fromJsonValue)
    }

    fun loadSearchIndex(): BM25SearchIndex? {
        if (!searchIndexFile.exists()) return null
        validateReadableFile(searchIndexFile)
        val bytes = searchIndexFile.readBytes()
        if (bytes.size > maximumByteCount) {
            throw HistoryStorageException.PayloadTooLarge(bytes.size, maximumByteCount)
        }
        val parsed = JsonCodec.parse(bytes.toString(Charsets.UTF_8))
        return BM25SearchIndex.fromJsonValue(parsed)
    }

    fun save(
        entries: List<HistoryEntry>,
        searchIndex: BM25SearchIndex,
    ) {
        ensureWritableDirectory()
        val historyPayload = JsonValue.ObjectValue(
            linkedMapOf(
                "schemaVersion" to JsonValue.NumberValue("1", 1.0),
                "entries" to JsonValue.ArrayValue(entries.map { it.toJsonValue() }),
            ),
        )
        val historyBytes = JsonCodec.stringify(historyPayload).toByteArray(Charsets.UTF_8)
        val indexBytes = JsonCodec.stringify(searchIndex.toJsonValue()).toByteArray(Charsets.UTF_8)

        validatePayloadSize(historyBytes)
        validatePayloadSize(indexBytes)

        writeAtomically(historyBytes, historyFile)
        writeAtomically(indexBytes, searchIndexFile)
    }

    /**
     * Removes both the persisted history file and offline search index file from disk.
     */
    fun clearAllFiles() {
        if (isSymbolicLink(directory)) {
            throw HistoryStorageException.SymlinkRejected(directory.path)
        }
        for (target in listOf(historyFile, searchIndexFile)) {
            if (isSymbolicLink(target)) {
                throw HistoryStorageException.SymlinkRejected(target.path)
            }
            if (target.exists() && !target.delete()) {
                throw HistoryStorageException.UnreadableLocation(target.path)
            }
        }
    }

    private fun ensureWritableDirectory() {
        if (isSymbolicLink(directory)) {
            throw HistoryStorageException.SymlinkRejected(directory.path)
        }
        if (directory.exists()) {
            if (!directory.isDirectory) {
                throw HistoryStorageException.NonRegularFile(directory.path)
            }
            return
        }
        if (!directory.mkdirs() && !directory.isDirectory) {
            throw HistoryStorageException.UnreadableLocation(directory.path)
        }
        directory.setReadable(false, false)
        directory.setReadable(true, true)
        directory.setWritable(false, false)
        directory.setWritable(true, true)
        directory.setExecutable(false, false)
        directory.setExecutable(true, true)
    }

    private fun validateReadableFile(file: File) {
        if (isSymbolicLink(directory)) {
            throw HistoryStorageException.SymlinkRejected(directory.path)
        }
        if (isSymbolicLink(file)) {
            throw HistoryStorageException.SymlinkRejected(file.path)
        }
        if (!file.isFile) {
            throw HistoryStorageException.NonRegularFile(file.path)
        }
    }

    private fun validatePayloadSize(bytes: ByteArray) {
        if (bytes.size > maximumByteCount) {
            throw HistoryStorageException.PayloadTooLarge(bytes.size, maximumByteCount)
        }
    }

    private fun writeAtomically(bytes: ByteArray, target: File) {
        if (isSymbolicLink(target)) {
            throw HistoryStorageException.SymlinkRejected(target.path)
        }
        val tempFile = File(directory, ".${target.name}.tmp.${System.nanoTime()}")
        try {
            tempFile.writeBytes(bytes)
            tempFile.setReadable(false, false)
            tempFile.setReadable(true, true)
            tempFile.setWritable(false, false)
            tempFile.setWritable(true, true)
            try {
                Files.move(
                    tempFile.toPath(),
                    target.toPath(),
                    StandardCopyOption.REPLACE_EXISTING,
                    StandardCopyOption.ATOMIC_MOVE,
                )
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(
                    tempFile.toPath(),
                    target.toPath(),
                    StandardCopyOption.REPLACE_EXISTING,
                )
            }
        } finally {
            if (tempFile.exists()) {
                tempFile.delete()
            }
        }
    }

    private fun isSymbolicLink(file: File): Boolean =
        try {
            Files.isSymbolicLink(file.toPath())
        } catch (_: Exception) {
            false
        }

    companion object {
        const val DEFAULT_MAXIMUM_BYTE_COUNT = 8 * 1024 * 1024
        const val DEFAULT_HISTORY_FILE_NAME = "history.json"
        const val DEFAULT_SEARCH_INDEX_FILE_NAME = "search-index.json"
    }
}
