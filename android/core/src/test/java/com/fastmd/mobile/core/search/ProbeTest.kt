package com.fastmd.mobile.core.search

import com.fastmd.mobile.core.wire.JsonCodec
import com.fastmd.mobile.core.wire.JsonValue
import java.io.File
import org.junit.Assert.fail
import org.junit.Test

class ProbeTest {
    @Test
    fun testAcceptanceProbe() {
        val inPath = System.getenv("FASTMD_PROBE_IN")
        if (inPath.isNullOrBlank()) {
            return
        }
        val outPath = System.getenv("FASTMD_PROBE_OUT")
        if (outPath.isNullOrBlank()) {
            fail("FASTMD_PROBE_OUT must be set when FASTMD_PROBE_IN is set")
            return
        }

        val root = JsonCodec.parse(File(inPath).readText(Charsets.UTF_8)) as? JsonValue.ObjectValue
            ?: run {
                fail("Malformed probe input JSON object")
                return
            }

        val op = (root.entries["op"] as? JsonValue.StringValue)?.value
        if (op != "rank") {
            fail("Unsupported probe op: $op")
            return
        }

        val fixture = root.entries["fixture"] as? JsonValue.ObjectValue
            ?: run {
                fail("Missing rank fixture payload")
                return
            }

        val specObj = (fixture.entries["spec"] as? JsonValue.ObjectValue)?.entries.orEmpty()
        val k = (specObj["k"] as? JsonValue.NumberValue)?.exactLong?.toInt() ?: 5
        val k1 = (specObj["k1"] as? JsonValue.NumberValue)?.doubleValue ?: BM25Parameters.Standard.k1
        val b = (specObj["b"] as? JsonValue.NumberValue)?.doubleValue ?: BM25Parameters.Standard.b

        val documents = (fixture.entries["documents"] as? JsonValue.ArrayValue)?.items.orEmpty()
            .mapNotNull { node ->
                val obj = (node as? JsonValue.ObjectValue)?.entries ?: return@mapNotNull null
                val id = (obj["id"] as? JsonValue.StringValue)?.value ?: return@mapNotNull null
                val title = (obj["title"] as? JsonValue.StringValue)?.value.orEmpty()
                val body = (obj["body"] as? JsonValue.StringValue)?.value.orEmpty()
                SearchDocumentInput(id = id, title = title, body = body)
            }

        val index = BM25SearchIndex(
            documents = documents,
            parameters = BM25Parameters(k1 = k1, b = b, tieEpsilon = BM25Parameters.Standard.tieEpsilon),
        )

        val results = linkedMapOf<String, JsonValue>()
        val queries = (fixture.entries["queries"] as? JsonValue.ArrayValue)?.items.orEmpty()
        for (queryNode in queries) {
            val obj = (queryNode as? JsonValue.ObjectValue)?.entries ?: continue
            val qid = (obj["id"] as? JsonValue.StringValue)?.value ?: continue
            val qtext = (obj["text"] as? JsonValue.StringValue)?.value.orEmpty()
            val rankedIds = index.query(qtext, limit = k).map { JsonValue.StringValue(it.id) }
            results[qid] = JsonValue.ArrayValue(rankedIds)
        }

        val outObj = JsonValue.ObjectValue(
            linkedMapOf("results" to JsonValue.ObjectValue(results)),
        )
        File(outPath).writeText(JsonCodec.stringify(outObj), Charsets.UTF_8)
    }
}
