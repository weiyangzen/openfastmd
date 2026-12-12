package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.diagnostics.DiagnosticsRedactionPolicy
import com.fastmd.mobile.core.wire.JsonValue
import com.fastmd.mobile.core.wire.WireOpenVia
import com.fastmd.mobile.core.wire.WireRecentLedgerEntry
import java.security.MessageDigest
import java.time.Instant

enum class DocumentOpenTrigger(val wireValue: String) {
    ExplicitOpen("explicit-open"),
    PassiveSelection("passive-selection"),
    PassivePreview("passive-preview"),
}

enum class HistoryPanelPresentation(val wireValue: String) {
    Collapsed("collapsed"),
    Expanded("expanded"),
}

sealed class HistoryStorageException(message: String) : IllegalStateException(message) {
    class SymlinkRejected(rawPath: String) :
        HistoryStorageException("Refused symbolic link at ${PathRedactor.redact(rawPath)}.")

    class NonRegularFile(rawPath: String) :
        HistoryStorageException("Expected regular file at ${PathRedactor.redact(rawPath)}.")

    class PayloadTooLarge(val byteCount: Int, val limit: Int) :
        HistoryStorageException("History store payload ($byteCount bytes) exceeds $limit byte limit.")

    class UnreadableLocation(rawPath: String) :
        HistoryStorageException("Unavailable history storage location ${PathRedactor.redact(rawPath)}.")
}

data class HistoryEntry(
    val id: String,
    val displayName: String,
    val redactedPath: String,
    val title: String,
    val bodyPreview: String,
    val lastOpenedEpochMillis: Long,
    val openCount: Int = 1,
    val missing: Boolean = false,
    val byteCount: Long? = null,
    val via: WireOpenVia = WireOpenVia.Picker,
    internal val localFilePath: String? = null,
) {
    val sanitizedDisplayName: String = sanitizeDisplayName(displayName)
    val sanitizedRedactedPath: String = PathRedactor.redact(redactedPath)
    val sanitizedTitle: String = sanitizeExcerpt(title, MAX_TITLE_CHARS).ifEmpty { sanitizedDisplayName }
    val sanitizedBodyPreview: String = sanitizeExcerpt(bodyPreview, MAX_BODY_CHARS)
    val normalizedOpenCount: Int = maxOf(1, openCount)

    val searchDocument: SearchDocumentInput
        get() = SearchDocumentInput(id = id, title = sanitizedTitle, body = sanitizedBodyPreview)

    fun toWireLedgerEntry(): WireRecentLedgerEntry =
        WireRecentLedgerEntry(
            entryId = id,
            displayName = sanitizedDisplayName,
            redactedPath = sanitizedRedactedPath,
            lastOpenedAt = HistoryTimestampFormatter.iso8601UTC(lastOpenedEpochMillis),
            missing = missing,
        )

    fun updating(
        lastOpenedEpochMillis: Long? = null,
        openCount: Int? = null,
        missing: Boolean? = null,
        title: String? = null,
        bodyPreview: String? = null,
        byteCount: Long? = null,
        via: WireOpenVia? = null,
        localFilePath: String? = null,
    ): HistoryEntry =
        HistoryEntry(
            id = id,
            displayName = sanitizedDisplayName,
            redactedPath = sanitizedRedactedPath,
            title = title ?: sanitizedTitle,
            bodyPreview = bodyPreview ?: sanitizedBodyPreview,
            lastOpenedEpochMillis = lastOpenedEpochMillis ?: this.lastOpenedEpochMillis,
            openCount = openCount ?: normalizedOpenCount,
            missing = missing ?: this.missing,
            byteCount = byteCount ?: this.byteCount,
            via = via ?: this.via,
            localFilePath = localFilePath ?: this.localFilePath,
        )

    fun toJsonValue(): JsonValue.ObjectValue {
        val map = linkedMapOf<String, JsonValue>(
            "id" to JsonValue.StringValue(id),
            "displayName" to JsonValue.StringValue(sanitizedDisplayName),
            "redactedPath" to JsonValue.StringValue(sanitizedRedactedPath),
            "title" to JsonValue.StringValue(sanitizedTitle),
            "bodyPreview" to JsonValue.StringValue(sanitizedBodyPreview),
            "lastOpenedAt" to JsonValue.StringValue(HistoryTimestampFormatter.iso8601UTC(lastOpenedEpochMillis)),
            "openCount" to JsonValue.NumberValue(normalizedOpenCount.toString(), normalizedOpenCount.toDouble()),
            "missing" to JsonValue.BooleanValue(missing),
            "via" to JsonValue.StringValue(via.wireValue),
        )
        byteCount?.let { map["byteCount"] = JsonValue.NumberValue(it.toString(), it.toDouble()) }
        localFilePath?.let { map["localFilePath"] = JsonValue.StringValue(it) }
        return JsonValue.ObjectValue(map)
    }

    companion object {
        private const val MAX_TITLE_CHARS = 160
        private const val MAX_BODY_CHARS = 4096

        fun normalized(
            id: String,
            displayName: String,
            redactedPath: String,
            title: String,
            bodyPreview: String,
            lastOpenedEpochMillis: Long,
            openCount: Int = 1,
            missing: Boolean = false,
            byteCount: Long? = null,
            via: WireOpenVia = WireOpenVia.Picker,
            localFilePath: String? = null,
        ): HistoryEntry {
            val cleanName = sanitizeDisplayName(displayName)
            val cleanTitle = sanitizeExcerpt(title, MAX_TITLE_CHARS).ifEmpty { cleanName }
            return HistoryEntry(
                id = id,
                displayName = cleanName,
                redactedPath = PathRedactor.redact(redactedPath),
                title = cleanTitle,
                bodyPreview = sanitizeExcerpt(bodyPreview, MAX_BODY_CHARS),
                lastOpenedEpochMillis = lastOpenedEpochMillis,
                openCount = maxOf(1, openCount),
                missing = missing,
                byteCount = byteCount,
                via = via,
                localFilePath = localFilePath,
            )
        }

        fun opaqueIdentifier(sourceIdentifier: String): String {
            val digest = MessageDigest.getInstance("SHA-256")
                .digest(sourceIdentifier.toByteArray(Charsets.UTF_8))
            val hex = digest.take(16).joinToString("") { b -> "%02x".format(b) }
            return "hist:$hex"
        }

        fun fromJsonValue(value: JsonValue): HistoryEntry? {
            val obj = (value as? JsonValue.ObjectValue)?.entries ?: return null
            val id = (obj["id"] as? JsonValue.StringValue)?.value?.takeIf { it.isNotBlank() } ?: return null
            val displayName = (obj["displayName"] as? JsonValue.StringValue)?.value ?: "Markdown.md"
            val redactedPath = (obj["redactedPath"] as? JsonValue.StringValue)?.value ?: displayName
            val title = (obj["title"] as? JsonValue.StringValue)?.value ?: displayName
            val bodyPreview = (obj["bodyPreview"] as? JsonValue.StringValue)?.value.orEmpty()
            val lastOpenedAt = (obj["lastOpenedAt"] as? JsonValue.StringValue)?.value
                ?.let { HistoryTimestampFormatter.parseIso8601EpochMillis(it) }
                ?: 0L
            val openCount = (obj["openCount"] as? JsonValue.NumberValue)?.exactLong?.toInt() ?: 1
            val missing = (obj["missing"] as? JsonValue.BooleanValue)?.value ?: false
            val byteCount = (obj["byteCount"] as? JsonValue.NumberValue)?.exactLong
            val via = (obj["via"] as? JsonValue.StringValue)?.value
                ?.let { WireOpenVia.fromWire(it) }
                ?: WireOpenVia.Picker
            val localFilePath = (obj["localFilePath"] as? JsonValue.StringValue)?.value

            return normalized(
                id = id,
                displayName = displayName,
                redactedPath = redactedPath,
                title = title,
                bodyPreview = bodyPreview,
                lastOpenedEpochMillis = lastOpenedAt,
                openCount = openCount,
                missing = missing,
                byteCount = byteCount,
                via = via,
                localFilePath = localFilePath,
            )
        }

        private fun sanitizeDisplayName(raw: String): String {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return "Untitled.md"
            val base = trimmed.substringAfterLast('/').substringAfterLast('\\').trim()
            return base.ifEmpty { "Untitled.md" }
        }

        private fun sanitizeExcerpt(text: String, maxCharacters: Int): String {
            if (text.isEmpty()) return ""
            val sb = StringBuilder(minOf(text.length, maxCharacters))
            var prevSpace = true
            for (ch in text) {
                val mapped = if (ch.isISOControl() || ch.isWhitespace()) ' ' else ch
                if (mapped == ' ') {
                    if (!prevSpace && sb.length < maxCharacters) {
                        sb.append(' ')
                    }
                    prevSpace = true
                } else {
                    if (sb.length >= maxCharacters) break
                    sb.append(mapped)
                    prevSpace = false
                }
            }
            return sb.toString().trim()
        }
    }
}

data class HistorySearchResult(
    val entry: HistoryEntry,
    val score: Double,
) {
    val id: String
        get() = entry.id
}

data class HistoryDiagnosticEvent(
    val timestamp: String,
    val category: String,
    val redactedPath: String?,
    val message: String,
) {
    val sanitizedRedactedPath: String? = redactedPath?.let(PathRedactor::redact)
    val sanitizedMessage: String = PathRedactor.redactMessage(message)

    fun toJsonValue(): JsonValue.ObjectValue {
        val map = linkedMapOf<String, JsonValue>(
            "timestamp" to JsonValue.StringValue(timestamp),
            "category" to JsonValue.StringValue(category),
            "message" to JsonValue.StringValue(sanitizedMessage),
        )
        sanitizedRedactedPath?.let { map["redactedTarget"] = JsonValue.StringValue(it) }
        return JsonValue.ObjectValue(map)
    }
}

data class HistoryDiagnosticsReport(
    val entryCount: Int,
    val missingCount: Int,
    val indexedTermCount: Int,
    val semanticRecallEnabled: Boolean,
    val historyFilePresent: Boolean,
    val searchIndexFilePresent: Boolean,
    val storageDirectoryRedacted: String,
    val redactedPaths: List<String>,
    val events: List<HistoryDiagnosticEvent>,
) {
    val sanitizedStorageDirectory: String = PathRedactor.redact(storageDirectoryRedacted)
    val sanitizedRedactedPaths: List<String> = redactedPaths.map(PathRedactor::redact)

    fun toRedactedText(): String {
        val lines = buildList {
            add("historyEntries=$entryCount")
            add("missingEntries=$missingCount")
            add("indexedTerms=$indexedTermCount")
            add("semanticRecall=$semanticRecallEnabled")
            add("historyFilePresent=$historyFilePresent")
            add("searchIndexFilePresent=$searchIndexFilePresent")
            add("storageDir=${sanitizedStorageDirectory.take(120)}")
            for (event in events.takeLast(8)) {
                val target = event.sanitizedRedactedPath?.let { " target=$it" }.orEmpty()
                val rawLine = "event=${event.category}$target msg=${event.sanitizedMessage}"
                add(rawLine.take(156))
            }
        }
        return DiagnosticsRedactionPolicy.requireRedacted(lines.joinToString("\n"))
    }
}

object HistoryTimestampFormatter {
    fun iso8601UTC(epochMillis: Long): String =
        Instant.ofEpochMilli(epochMillis).toString()

    fun parseIso8601EpochMillis(text: String): Long? =
        try {
            Instant.parse(text).toEpochMilli()
        } catch (_: Exception) {
            null
        }
}
