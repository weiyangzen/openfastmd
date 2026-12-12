package com.fastmd.mobile.core.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SearchTokenizerTest {
    @Test
    fun matchesFixtureTokenizeCases() {
        val cases = listOf(
            "FastMD 预览 Markdown" to listOf("fastmd", "预览", "markdown"),
            "ＦａｓｔＭＤ２" to listOf("fastmd2"),
            "行为树" to listOf("行为", "为树"),
            "图" to listOf("图"),
            "Tab键" to listOf("tab", "键"),
            "e-mail, v1.2!" to listOf("e", "mail", "v1", "2"),
            "ひらがなカタカナ" to listOf("ひら", "らが", "がな", "なカ", "カタ", "タカ", "カナ"),
            "BM25：离线" to listOf("bm25", "离线"),
        )
        for ((input, expected) in cases) {
            assertEquals("Tokenization mismatch for $input", expected, SearchTokenizer.tokenize(input))
        }
    }

    @Test
    fun parseQueryDistinguishesTrailingWordPrefixAndTrailingSeparator() {
        val withPrefix = SearchTokenizer.parseQuery("matrix ord")
        assertEquals(listOf("matrix"), withPrefix.fullTerms)
        assertEquals("ord", withPrefix.prefix)

        val withTrailingSpace = SearchTokenizer.parseQuery("diagnostics shares ")
        assertEquals(listOf("diagnostics", "shares"), withTrailingSpace.fullTerms)
        assertNull(withTrailingSpace.prefix)

        val deduplicated = SearchTokenizer.parseQuery("Tab tab 行为 行为 ")
        assertEquals(listOf("tab", "行为"), deduplicated.fullTerms)
        assertNull(deduplicated.prefix)
    }

    @Test
    fun highlightRangesUseSharedNormalizedTokenizer() {
        val blockText = "FastMD renders 行为树 and Diagrams offline."
        val ranges = ReaderSearchEngine.highlightRanges(blockText, "ＦａｓｔＭＤ 行为")
        val slices = ranges.map { blockText.substring(it.first, it.last + 1) }
        assertEquals(listOf("FastMD", "行为"), slices)
    }
}
