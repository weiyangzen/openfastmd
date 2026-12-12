package com.fastmd.mobile.core.search

import java.text.Normalizer
import java.util.Locale

enum class SearchTokenClass {
    Word,
    Cjk,
}

data class SearchTokenRun(
    val kind: SearchTokenClass,
    val text: String,
)

data class ParsedSearchQuery(
    val fullTerms: List<String>,
    val prefix: String?,
)

/**
 * Deterministic offline tokenizer shared by history/library BM25 ranking and in-document search.
 */
object SearchTokenizer {
    fun normalize(text: String): String {
        if (text.isEmpty()) return ""
        return Normalizer.normalize(text, Normalizer.Form.NFKC).lowercase(Locale.ROOT)
    }

    fun classify(codePoint: Int): SearchTokenClass? {
        if (codePoint in 0x61..0x7A || codePoint in 0x30..0x39) {
            return SearchTokenClass.Word
        }
        if (codePoint in 0x3040..0x30FF ||
            codePoint in 0x3400..0x4DBF ||
            codePoint in 0x4E00..0x9FFF
        ) {
            return SearchTokenClass.Cjk
        }
        return null
    }

    fun endsWithWordScalar(normalizedText: String): Boolean {
        if (normalizedText.isEmpty()) return false
        val lastCodePoint = normalizedText.codePointBefore(normalizedText.length)
        return classify(lastCodePoint) == SearchTokenClass.Word
    }

    fun runs(text: String): List<SearchTokenRun> {
        val normalized = normalize(text)
        if (normalized.isEmpty()) return emptyList()

        val result = mutableListOf<SearchTokenRun>()
        var currentKind: SearchTokenClass? = null
        val currentRun = StringBuilder()

        fun flush() {
            val kind = currentKind
            if (kind != null && currentRun.isNotEmpty()) {
                result += SearchTokenRun(kind = kind, text = currentRun.toString())
                currentRun.setLength(0)
            }
        }

        var index = 0
        while (index < normalized.length) {
            val codePoint = normalized.codePointAt(index)
            val charCount = Character.charCount(codePoint)
            val nextKind = classify(codePoint)
            if (nextKind != currentKind) {
                flush()
                currentKind = nextKind
            }
            if (nextKind != null) {
                currentRun.appendCodePoint(codePoint)
            }
            index += charCount
        }
        flush()
        return result
    }

    fun tokenize(text: String): List<String> {
        val tokens = mutableListOf<String>()
        for (run in runs(text)) {
            if (run.kind == SearchTokenClass.Word) {
                tokens += run.text
                continue
            }
            val codePoints = run.text.toCodePointList()
            if (codePoints.size == 1) {
                tokens += run.text
            } else if (codePoints.size > 1) {
                for (i in 0 until codePoints.size - 1) {
                    val bigram = StringBuilder(4)
                        .appendCodePoint(codePoints[i])
                        .appendCodePoint(codePoints[i + 1])
                        .toString()
                    tokens += bigram
                }
            }
        }
        return tokens
    }

    fun parseQuery(text: String): ParsedSearchQuery {
        val normalized = normalize(text)
        val tokens = tokenize(text)
        if (tokens.isEmpty()) {
            return ParsedSearchQuery(fullTerms = emptyList(), prefix = null)
        }

        val prefix = if (endsWithWordScalar(normalized)) tokens.last() else null
        val fullSlice = if (prefix == null) tokens else tokens.dropLast(1)
        val seen = LinkedHashSet<String>(fullSlice.size)
        for (token in fullSlice) {
            seen.add(token)
        }
        return ParsedSearchQuery(fullTerms = seen.toList(), prefix = prefix)
    }

    fun highlightTerms(query: String): List<String> {
        val tokens = tokenize(query)
        if (tokens.isEmpty()) return emptyList()
        val seen = LinkedHashSet<String>(tokens.size)
        for (token in tokens) {
            seen.add(token)
        }
        return seen.toList()
    }

    fun highlightRanges(text: String, query: String): List<IntRange> {
        val terms = highlightTerms(query)
        if (terms.isEmpty() || text.isEmpty()) return emptyList()

        val normBuilder = StringBuilder(text.length)
        val starts = ArrayList<Int>(text.length)
        val ends = ArrayList<Int>(text.length)

        var offset = 0
        while (offset < text.length) {
            val cp = text.codePointAt(offset)
            val charCount = Character.charCount(cp)
            val piece = normalize(text.substring(offset, offset + charCount))
            for (ch in piece) {
                normBuilder.append(ch)
                starts += offset
                ends += offset + charCount
            }
            offset += charCount
        }

        val normalizedText = normBuilder.toString()
        if (normalizedText.isEmpty()) return emptyList()

        val rawRanges = mutableListOf<IntRange>()
        for (term in terms) {
            if (term.isEmpty()) continue
            var searchFrom = 0
            while (searchFrom <= normalizedText.length - term.length) {
                val found = normalizedText.indexOf(term, startIndex = searchFrom)
                if (found < 0) break
                val origStart = starts[found]
                val origEndExclusive = ends[found + term.length - 1]
                if (origEndExclusive > origStart) {
                    rawRanges += origStart until origEndExclusive
                }
                searchFrom = found + term.length
            }
        }
        return mergeOverlappingRanges(rawRanges)
    }

    private fun mergeOverlappingRanges(ranges: List<IntRange>): List<IntRange> {
        if (ranges.size <= 1) return ranges
        val sorted = ranges.sortedWith(compareBy<IntRange> { it.first }.thenByDescending { it.last })
        val merged = mutableListOf<IntRange>()
        for (range in sorted) {
            val last = merged.lastOrNull()
            if (last != null && range.first <= last.last + 1) {
                merged[merged.lastIndex] = last.first..maxOf(last.last, range.last)
            } else {
                merged += range
            }
        }
        return merged
    }

    private fun String.toCodePointList(): List<Int> {
        val out = ArrayList<Int>(length)
        var index = 0
        while (index < length) {
            val cp = codePointAt(index)
            out += cp
            index += Character.charCount(cp)
        }
        return out
    }
}
