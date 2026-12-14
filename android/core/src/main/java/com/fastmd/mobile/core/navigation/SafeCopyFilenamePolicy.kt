package com.fastmd.mobile.core.navigation

import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.text.Normalizer
import java.util.UUID

object SafeCopyFilenamePolicy {
    const val MAX_STEM_UTF8_BYTES: Int = 100
    const val MAX_COPY_BYTES: Int = 32 * 1024 * 1024
    const val TICKET_TTL_MILLIS: Long = 60_000L
    const val DEFAULT_MEDIA_TYPE: String = "text/html"
    const val DEFAULT_EXTENSION: String = ".html"

    private val stripKnownSuffixes = Regex("""\.(?:md|markdown|mdown|mkd|html|htm)$""", RegexOption.IGNORE_CASE)
    private val reservedDeviceNames = Regex("""^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)""", RegexOption.IGNORE_CASE)

    fun normalizeFilename(
        displayName: String?,
        extension: String = DEFAULT_EXTENSION,
    ): String {
        val cleanExtension = when {
            extension.isBlank() -> DEFAULT_EXTENSION
            extension.startsWith('.') -> extension.lowercase()
            else -> ".${extension.lowercase()}"
        }
        val raw = displayName.orEmpty()
        val leaf = raw.substringAfterLast('/').substringAfterLast('\\')
        val nfc = Normalizer.normalize(leaf, Normalizer.Form.NFC)
        val withoutKnownExt = stripKnownSuffixes.replace(nfc, "")

        val filtered = buildString(withoutKnownExt.length) {
            var index = 0
            while (index < withoutKnownExt.length) {
                val cp = withoutKnownExt.codePointAt(index)
                val count = Character.charCount(cp)
                if (!isForbiddenFilenameCodePoint(cp)) {
                    appendCodePoint(cp)
                }
                index += count
            }
        }.trim().trimEnd('.', ' ')

        val bounded = truncateUtf8AtScalarBoundary(filtered, MAX_STEM_UTF8_BYTES)
            .trim()
            .trimEnd('.', ' ')

        val safeStem = if (bounded.isEmpty() || reservedDeviceNames.containsMatchIn(bounded)) {
            "document"
        } else {
            bounded
        }
        return "$safeStem$cleanExtension"
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val hex = CharArray(digest.size * 2)
        val digits = "0123456789abcdef"
        for (i in digest.indices) {
            val v = digest[i].toInt() and 0xFF
            hex[i * 2] = digits[v ushr 4]
            hex[i * 2 + 1] = digits[v and 0x0F]
        }
        return String(hex)
    }

    fun isSameTargetAsSource(
        destinationUri: String,
        sourceUri: String?,
    ): Boolean {
        if (sourceUri.isNullOrBlank()) {
            return false
        }
        return destinationUri.trim() == sourceUri.trim()
    }

    private fun isForbiddenFilenameCodePoint(cp: Int): Boolean {
        if (cp <= 0x1F || cp in 0x7F..0x9F) return true
        if (cp == '/'.code || cp == '\\'.code || cp == ':'.code || cp == '*'.code ||
            cp == '?'.code || cp == '"'.code || cp == '<'.code || cp == '>'.code || cp == '|'.code
        ) {
            return true
        }
        // Bidi control characters (RLO, LRO, PDF, LRM, RLM, ALM, isolates)
        return cp == 0x061C || cp == 0x200E || cp == 0x200F ||
            cp in 0x202A..0x202E || cp in 0x2066..0x2069
    }

    private fun truncateUtf8AtScalarBoundary(
        input: String,
        maxUtf8Bytes: Int,
    ): String {
        val builder = StringBuilder()
        var usedBytes = 0
        var index = 0
        while (index < input.length) {
            val cp = input.codePointAt(index)
            val charCount = Character.charCount(cp)
            val byteCost = when {
                cp <= 0x7F -> 1
                cp <= 0x7FF -> 2
                cp <= 0xFFFF -> 3
                else -> 4
            }
            if (usedBytes + byteCost > maxUtf8Bytes) {
                break
            }
            builder.appendCodePoint(cp)
            usedBytes += byteCost
            index += charCount
        }
        return builder.toString()
    }
}

data class SaveCopyTicket(
    val ticketId: String,
    val documentKey: String,
    val revision: String,
    val suggestedName: String,
    val mediaType: String,
    val bytes: ByteArray,
    val sha256: String,
    val createdAtMillis: Long,
    val expiresAtMillis: Long,
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is SaveCopyTicket) return false
        return ticketId == other.ticketId &&
            documentKey == other.documentKey &&
            revision == other.revision &&
            suggestedName == other.suggestedName &&
            mediaType == other.mediaType &&
            sha256 == other.sha256 &&
            bytes.contentEquals(other.bytes) &&
            createdAtMillis == other.createdAtMillis &&
            expiresAtMillis == other.expiresAtMillis
    }

    override fun hashCode(): Int {
        var result = ticketId.hashCode()
        result = 31 * result + documentKey.hashCode()
        result = 31 * result + revision.hashCode()
        result = 31 * result + suggestedName.hashCode()
        result = 31 * result + sha256.hashCode()
        return result
    }
}

sealed interface SaveCopyTicketCheck {
    data class Valid(val ticket: SaveCopyTicket) : SaveCopyTicketCheck
    data class Rejected(val reason: String) : SaveCopyTicketCheck
}

class SaveCopyTicketStore(
    private val clockMillis: () -> Long = System::currentTimeMillis,
) {
    private val pending = LinkedHashMap<String, SaveCopyTicket>()

    fun stage(
        displayName: String?,
        bytes: ByteArray,
        documentKey: String,
        revision: String,
        mediaType: String = SafeCopyFilenamePolicy.DEFAULT_MEDIA_TYPE,
        extension: String = SafeCopyFilenamePolicy.DEFAULT_EXTENSION,
    ): SaveCopyTicketCheck {
        if (documentKey.isBlank() || revision.isBlank()) {
            return SaveCopyTicketCheck.Rejected("Missing document revision identity.")
        }
        if (bytes.size > SafeCopyFilenamePolicy.MAX_COPY_BYTES) {
            return SaveCopyTicketCheck.Rejected("Copy exceeds 32 MiB limit.")
        }
        val now = clockMillis()
        val ticket = SaveCopyTicket(
            ticketId = UUID.randomUUID().toString(),
            documentKey = documentKey,
            revision = revision,
            suggestedName = SafeCopyFilenamePolicy.normalizeFilename(displayName, extension),
            mediaType = mediaType,
            bytes = bytes.copyOf(),
            sha256 = SafeCopyFilenamePolicy.sha256Hex(bytes),
            createdAtMillis = now,
            expiresAtMillis = now + SafeCopyFilenamePolicy.TICKET_TTL_MILLIS,
        )
        pending[ticket.ticketId] = ticket
        return SaveCopyTicketCheck.Valid(ticket)
    }

    fun consume(
        ticketId: String,
        activeDocumentKey: String?,
        activeRevision: String?,
    ): SaveCopyTicketCheck {
        val ticket = pending.remove(ticketId)
            ?: return SaveCopyTicketCheck.Rejected("Copy ticket is missing or already consumed.")
        val now = clockMillis()
        if (now > ticket.expiresAtMillis) {
            return SaveCopyTicketCheck.Rejected("Copy ticket expired.")
        }
        if (activeDocumentKey != ticket.documentKey || activeRevision != ticket.revision) {
            return SaveCopyTicketCheck.Rejected("Document changed before copy completed.")
        }
        if (SafeCopyFilenamePolicy.sha256Hex(ticket.bytes) != ticket.sha256) {
            return SaveCopyTicketCheck.Rejected("Copy payload digest mismatch.")
        }
        return SaveCopyTicketCheck.Valid(ticket)
    }

    fun invalidateForDocument(documentKey: String) {
        val toRemove = pending.values.filter { it.documentKey == documentKey }.map { it.ticketId }
        toRemove.forEach(pending::remove)
    }

    fun clear() {
        pending.clear()
    }
}

object NeutralCopyHtmlRenderer {
    fun renderDocumentHtml(
        title: String,
        markdownSource: String,
    ): ByteArray {
        val escapedTitle = escapeHtml(title)
        val escapedBody = escapeHtml(markdownSource)
        val html = buildString {
            append("<!doctype html>\n")
            append("<html lang=\"und\">\n")
            append("<head>\n")
            append("<meta charset=\"utf-8\">\n")
            append("<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline';\">\n")
            append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n")
            append("<title>").append(escapedTitle).append("</title>\n")
            append("<style>body{font-family:system-ui,sans-serif;max-width:48rem;margin:2rem auto;padding:0 1rem;color:#111;background:#fff;}pre{white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,monospace;background:#f5f5f5;padding:1rem;border:1px solid #d4d4d4;border-radius:6px;}</style>\n")
            append("</head>\n")
            append("<body>\n<main><article><h1>").append(escapedTitle).append("</h1><pre>").append(escapedBody).append("</pre></article></main>\n</body>\n</html>\n")
        }
        return html.toByteArray(StandardCharsets.UTF_8)
    }

    private fun escapeHtml(input: String): String =
        buildString(input.length) {
            for (ch in input) {
                when (ch) {
                    '&' -> append("&amp;")
                    '<' -> append("&lt;")
                    '>' -> append("&gt;")
                    '"' -> append("&quot;")
                    '\'' -> append("&#39;")
                    else -> append(ch)
                }
            }
        }
}
