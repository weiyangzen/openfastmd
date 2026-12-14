package com.fastmd.mobile.core.navigation

import com.fastmd.mobile.core.render.MarkdownBlockKind
import com.fastmd.mobile.core.render.MarkdownRenderBlock
import java.io.ByteArrayOutputStream
import java.net.URI
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets
import java.text.Normalizer
import java.util.Locale

sealed interface ClassifiedReaderLink {
    data class Anchor(val fragment: String) : ClassifiedReaderLink
    data class External(val href: String) : ClassifiedReaderLink
    data class NestedMarkdown(
        val rawHref: String,
        val parts: List<String>,
        val fragment: String,
    ) : ClassifiedReaderLink

    data object Blocked : ClassifiedReaderLink
}

object RelativeLinkClassifier {
    private const val MAX_RAW_BYTES = 4096
    private const val MAX_SEGMENTS = 128

    private val unsafeChars = Regex("""[\u0000-\u001F\u007F-\u009F\\]""")
    private val forbiddenPartChars = Regex("""[/:?#%*"<>|]|[. ]$""")
    private val reservedDeviceName = Regex("""^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)""", RegexOption.IGNORE_CASE)
    private val schemePrefix = Regex("""^[A-Za-z][A-Za-z0-9+.-]*:""")
    private val httpsPrefix = Regex("""^https://""", RegexOption.IGNORE_CASE)
    private val markdownSuffix = Regex("""\.md$""", RegexOption.IGNORE_CASE)

    fun classify(raw: String): ClassifiedReaderLink {
        if (raw.isEmpty() || raw != raw.trim() || unsafeChars.containsMatchIn(raw)) {
            return ClassifiedReaderLink.Blocked
        }
        if (raw.toByteArray(StandardCharsets.UTF_8).size > MAX_RAW_BYTES) {
            return ClassifiedReaderLink.Blocked
        }

        if (httpsPrefix.containsMatchIn(raw)) {
            return classifyExternalHttps(raw)
        }
        if (schemePrefix.containsMatchIn(raw) || raw.startsWith("//")) {
            return ClassifiedReaderLink.Blocked
        }

        val hashIndex = raw.indexOf('#')
        val rawFragment = if (hashIndex < 0) "" else raw.substring(hashIndex + 1)
        val decodedFragment = decodePercentStrictUtf8(rawFragment)?.let(::normalizeNfc)
            ?: return ClassifiedReaderLink.Blocked
        if (unsafeChars.containsMatchIn(decodedFragment)) {
            return ClassifiedReaderLink.Blocked
        }
        if (hashIndex == 0) {
            return ClassifiedReaderLink.Anchor(decodedFragment)
        }

        val pathPart = if (hashIndex < 0) raw else raw.substring(0, hashIndex)
        if (pathPart.contains('?') || pathPart.startsWith('/')) {
            return ClassifiedReaderLink.Blocked
        }
        val segments = pathPart.split('/')
        if (segments.isEmpty() || segments.size > MAX_SEGMENTS) {
            return ClassifiedReaderLink.Blocked
        }

        val parts = ArrayList<String>(segments.size)
        for (segment in segments) {
            val decoded = decodePercentStrictUtf8(segment)?.let(::normalizeNfc)
                ?: return ClassifiedReaderLink.Blocked
            if (decoded == "." || decoded == "..") {
                if (segment != decoded) {
                    return ClassifiedReaderLink.Blocked
                }
            } else {
                if (
                    decoded.isEmpty() ||
                    unsafeChars.containsMatchIn(decoded) ||
                    forbiddenPartChars.containsMatchIn(decoded) ||
                    reservedDeviceName.containsMatchIn(decoded)
                ) {
                    return ClassifiedReaderLink.Blocked
                }
            }
            parts.add(decoded)
        }

        val leaf = parts.lastOrNull() ?: return ClassifiedReaderLink.Blocked
        if (!markdownSuffix.containsMatchIn(leaf)) {
            return ClassifiedReaderLink.Blocked
        }

        return ClassifiedReaderLink.NestedMarkdown(
            rawHref = raw,
            parts = parts,
            fragment = decodedFragment,
        )
    }

    fun resolveSiblingPath(
        base: List<String>,
        parts: List<String>,
    ): List<String> {
        val resolved = ArrayList<String>(base.dropLast(1))
        for (part in parts) {
            when (part) {
                "." -> Unit
                ".." -> {
                    if (resolved.isEmpty()) {
                        throw IllegalArgumentException("Outside the selected folder")
                    }
                    resolved.removeAt(resolved.lastIndex)
                }

                else -> resolved.add(part)
            }
        }
        if (resolved.isEmpty()) {
            throw IllegalArgumentException("Outside the selected folder")
        }
        return resolved
    }

    fun hasCredentialsInUrl(raw: String): Boolean =
        try {
            val uri = URI(raw)
            !uri.rawUserInfo.isNullOrEmpty()
        } catch (_: Exception) {
            false
        }

    fun slugifyHeading(text: String): String {
        val normalized = normalizeNfc(text).lowercase(Locale.ROOT).trim()
        val builder = StringBuilder(normalized.length)
        var lastWasHyphen = false
        var index = 0
        while (index < normalized.length) {
            val codePoint = normalized.codePointAt(index)
            val charCount = Character.charCount(codePoint)
            when {
                Character.isWhitespace(codePoint) || codePoint == '-'.code -> {
                    if (builder.isNotEmpty() && !lastWasHyphen) {
                        builder.append('-')
                        lastWasHyphen = true
                    }
                }

                codePoint == '_'.code ||
                    Character.isLetterOrDigit(codePoint) ||
                    Character.getType(codePoint).let { type ->
                        type == Character.NON_SPACING_MARK.toInt() ||
                            type == Character.COMBINING_SPACING_MARK.toInt() ||
                            type == Character.ENCLOSING_MARK.toInt()
                    } -> {
                    builder.appendCodePoint(codePoint)
                    lastWasHyphen = false
                }
            }
            index += charCount
        }
        val cleaned = builder.toString().trim('-')
        return cleaned.ifEmpty { "section" }
    }

    fun resolveAnchorBlockIndex(
        blocks: List<MarkdownRenderBlock>,
        rawFragment: String,
    ): Int? {
        val target = normalizeNfc(rawFragment).lowercase(Locale.ROOT).trim()
        if (target.isEmpty()) {
            return null
        }
        val slugCounts = HashMap<String, Int>()
        blocks.forEachIndexed { index, block ->
            when (block.kind) {
                MarkdownBlockKind.Heading -> {
                    val baseSlug = slugifyHeading(block.plainText)
                    val count = (slugCounts[baseSlug] ?: 0) + 1
                    slugCounts[baseSlug] = count
                    val uniqueSlug = if (count == 1) baseSlug else "$baseSlug-$count"
                    if (uniqueSlug == target) {
                        return index
                    }
                }

                MarkdownBlockKind.Footnote -> {
                    val label = block.attributes["label"]?.let(::normalizeNfc)?.lowercase(Locale.ROOT)
                    if (label != null && (target == label || target == "fn-$label" || target == "fn$label")) {
                        return index
                    }
                }

                else -> Unit
            }
        }
        return null
    }

    private fun classifyExternalHttps(raw: String): ClassifiedReaderLink =
        try {
            val uri = URI(raw)
            val host = uri.host
            if (host.isNullOrBlank() || !uri.rawUserInfo.isNullOrEmpty()) {
                ClassifiedReaderLink.Blocked
            } else {
                ClassifiedReaderLink.External(uri.toASCIIString())
            }
        } catch (_: Exception) {
            ClassifiedReaderLink.Blocked
        }

    private fun normalizeNfc(input: String): String =
        Normalizer.normalize(input, Normalizer.Form.NFC)

    private fun decodePercentStrictUtf8(input: String): String? {
        if (!input.contains('%')) {
            return input
        }
        val out = ByteArrayOutputStream(input.length)
        var i = 0
        while (i < input.length) {
            val ch = input[i]
            if (ch == '%') {
                if (i + 2 >= input.length) {
                    return null
                }
                val hi = Character.digit(input[i + 1], 16)
                val lo = Character.digit(input[i + 2], 16)
                if (hi < 0 || lo < 0) {
                    return null
                }
                out.write((hi shl 4) or lo)
                i += 3
            } else {
                val bytes = ch.toString().toByteArray(StandardCharsets.UTF_8)
                out.write(bytes)
                i += 1
            }
        }
        return try {
            val decoder = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
            decoder.decode(ByteBuffer.wrap(out.toByteArray())).toString()
        } catch (_: Exception) {
            null
        }
    }
}
