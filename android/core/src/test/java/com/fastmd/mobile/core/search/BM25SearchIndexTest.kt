package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.wire.JsonCodec
import com.fastmd.mobile.core.wire.JsonValue
import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BM25SearchIndexTest {
    @Test
    fun reproducesGoldenSearchRankFixtureTokenizationAndQueries() {
        val fixtureFile = locateGoldenSearchFixture()
        val root = JsonCodec.parse(fixtureFile.readText(Charsets.UTF_8)) as JsonValue.ObjectValue

        val specObj = (root.entries["spec"] as JsonValue.ObjectValue).entries
        val k = (specObj["k"] as JsonValue.NumberValue).exactLong!!.toInt()
        val k1 = (specObj["k1"] as JsonValue.NumberValue).doubleValue
        val b = (specObj["b"] as JsonValue.NumberValue).doubleValue

        val tokenizeCases = (root.entries["tokenize_cases"] as JsonValue.ArrayValue).items
        for (node in tokenizeCases) {
            val obj = (node as JsonValue.ObjectValue).entries
            val text = (obj["text"] as JsonValue.StringValue).value
            val expected = (obj["tokens"] as JsonValue.ArrayValue).items.map {
                (it as JsonValue.StringValue).value
            }
            assertEquals("Fixture tokenize mismatch for $text", expected, SearchTokenizer.tokenize(text))
        }

        val documents = (root.entries["documents"] as JsonValue.ArrayValue).items.map { node ->
            val obj = (node as JsonValue.ObjectValue).entries
            SearchDocumentInput(
                id = (obj["id"] as JsonValue.StringValue).value,
                title = (obj["title"] as JsonValue.StringValue).value,
                body = (obj["body"] as JsonValue.StringValue).value,
            )
        }

        val index = BM25SearchIndex(
            documents = documents,
            parameters = BM25Parameters(k1 = k1, b = b, tieEpsilon = 1e-9),
        )
        assertEquals(documents.size, index.documentCount)

        val queries = (root.entries["queries"] as JsonValue.ArrayValue).items
        for (node in queries) {
            val obj = (node as JsonValue.ObjectValue).entries
            val qid = (obj["id"] as JsonValue.StringValue).value
            val qtext = (obj["text"] as JsonValue.StringValue).value
            val expectedIds = (obj["expected"] as JsonValue.ArrayValue).items.map {
                (it as JsonValue.StringValue).value
            }
            val expectedScores = (obj["scores"] as JsonValue.ArrayValue).items.map {
                (it as JsonValue.NumberValue).doubleValue
            }

            val hits = index.query(qtext, limit = k)
            assertEquals(
                "Ranking order mismatch for $qid ($qtext)",
                expectedIds,
                hits.map { it.id },
            )
            assertEquals("Hit count mismatch for $qid", expectedScores.size, hits.size)
            for (i in hits.indices) {
                assertTrue(
                    "Score mismatch for $qid rank $i: got ${hits[i].score}, want ${expectedScores[i]}",
                    abs(hits[i].score - expectedScores[i]) < 1e-6,
                )
            }
        }
    }

    @Test
    fun triePrefixLookupTrailingSpaceTieBreakingAndTitleBodyBoundary() {
        val trie = TriePrefixIndex(listOf("diagnostics", "diagram", "diagrams", "dark"))
        assertEquals(listOf("diagnostics", "diagram", "diagrams"), trie.termsWithPrefix("diag"))
        assertEquals(emptyList<String>(), trie.termsWithPrefix(""))
        assertEquals(emptyList<String>(), trie.termsWithPrefix("zzz"))

        // Title and body must never fuse CJK bigrams across their boundary.
        val boundaryIndex = BM25SearchIndex(
            listOf(
                SearchDocumentInput(id = "split", title = "行为", body = "树"),
                SearchDocumentInput(id = "merged", title = "行为树", body = ""),
            ),
        )
        assertEquals(listOf("merged"), boundaryIndex.query("为树", limit = 5).map { it.id })

        val docs = listOf(
            SearchDocumentInput(id = "b-doc", title = "Note", body = "diagram alpha"),
            SearchDocumentInput(id = "a-doc", title = "Note", body = "diagram alpha"),
            SearchDocumentInput(id = "c-doc", title = "Note", body = "diagrams beta"),
        )
        val index = BM25SearchIndex(docs)

        assertEquals(listOf("a-doc", "b-doc"), index.query("diagram ", limit = 5).map { it.id })
        assertEquals(listOf("c-doc", "a-doc", "b-doc"), index.query("diagram", limit = 5).map { it.id })
        assertEquals(emptyList<SearchHit>(), index.query("diag ", limit = 5))
        assertEquals(3, index.query("diag", limit = 5).size)

        assertEquals(emptyList<SearchHit>(), BM25SearchIndex(emptyList()).query("diagram", limit = 5))
        val blankIndex = BM25SearchIndex(listOf(SearchDocumentInput(id = "empty", title = "---", body = "...")))
        assertEquals(emptyList<SearchHit>(), blankIndex.query("diagram", limit = 5))
    }

    @Test
    fun roundTripsThroughJsonCodecWithoutChangingRankings() {
        val index = BM25SearchIndex(
            listOf(
                SearchDocumentInput(id = "d1", title = "Mallard spec", body = "Hypergraph incidence matrix."),
                SearchDocumentInput(id = "d2", title = "Offline history", body = "Trie prefix and BM25."),
            ),
        )
        val json = JsonCodec.stringify(index.toJsonValue())
        val restored = BM25SearchIndex.fromJsonValue(JsonCodec.parse(json))
        assertEquals(index, restored)
        assertEquals(index.query("hyper", limit = 5), restored.query("hyper", limit = 5))
    }

    private fun locateGoldenSearchFixture(): File {
        var cursor: File? = File(".").canonicalFile
        while (cursor != null) {
            val candidate = File(cursor, "Tests/acceptance/golden/search_rank_fixture.json")
            if (candidate.isFile) {
                return candidate
            }
            cursor = cursor.parentFile
        }
        error("Unable to locate Tests/acceptance/golden/search_rank_fixture.json")
    }
}
