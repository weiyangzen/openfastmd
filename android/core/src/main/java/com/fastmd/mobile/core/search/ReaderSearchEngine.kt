package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.render.MarkdownRenderModel

data class ReaderSearchSummary(
    val query: String,
    val resultCount: Int,
    val activeResultIndex: Int?,
) {
    init {
        require(query.isNotBlank()) { "Search query cannot be blank." }
        require(resultCount >= 0) { "Search result count cannot be negative." }
        require(activeResultIndex == null || activeResultIndex in 0 until resultCount) {
            "Active search result index must reference an existing result."
        }
    }
}

object ReaderSearchEngine {
    fun summarize(
        renderModel: MarkdownRenderModel,
        query: String,
        preferredActiveResultIndex: Int? = 0,
    ): ReaderSearchSummary? {
        val trimmedQuery = query.trim()
        if (trimmedQuery.isBlank()) {
            return null
        }

        val resultCount = renderModel.blocks.sumOf { block ->
            countMatches(block.plainText, trimmedQuery)
        }
        val activeResultIndex = if (resultCount == 0) {
            null
        } else {
            preferredActiveResultIndex
                ?.coerceIn(0, resultCount - 1)
                ?: 0
        }

        return ReaderSearchSummary(
            query = trimmedQuery,
            resultCount = resultCount,
            activeResultIndex = activeResultIndex,
        )
    }

    fun next(summary: ReaderSearchSummary): ReaderSearchSummary =
        summary.copy(activeResultIndex = summary.activeResultIndex.nextIn(summary.resultCount))

    fun previous(summary: ReaderSearchSummary): ReaderSearchSummary =
        summary.copy(activeResultIndex = summary.activeResultIndex.previousIn(summary.resultCount))

    fun tokenize(text: String): List<String> = SearchTokenizer.tokenize(text)

    fun highlightTerms(query: String): List<String> = SearchTokenizer.highlightTerms(query)

    fun highlightRanges(text: String, query: String): List<IntRange> =
        SearchTokenizer.highlightRanges(text, query)

    fun countMatches(
        text: String,
        query: String,
    ): Int {
        val trimmedQuery = query.trim()
        if (text.isEmpty() || trimmedQuery.isBlank()) {
            return 0
        }
        val normalizedQuery = SearchTokenizer.normalize(trimmedQuery)
        val normalizedText = SearchTokenizer.normalize(text)
        if (normalizedQuery.isEmpty() || normalizedText.length < normalizedQuery.length) {
            return 0
        }

        var count = 0
        var index = 0
        while (index <= normalizedText.length - normalizedQuery.length) {
            val found = normalizedText.indexOf(normalizedQuery, startIndex = index)
            if (found < 0) break
            count += 1
            index = found + normalizedQuery.length
        }
        return count
    }

    private fun Int?.nextIn(resultCount: Int): Int? =
        if (this == null || resultCount == 0) {
            null
        } else {
            (this + 1) % resultCount
        }

    private fun Int?.previousIn(resultCount: Int): Int? =
        if (this == null || resultCount == 0) {
            null
        } else {
            (this - 1 + resultCount) % resultCount
        }
}
