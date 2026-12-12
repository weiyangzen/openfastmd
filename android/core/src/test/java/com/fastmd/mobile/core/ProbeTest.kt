package com.fastmd.mobile.core

import com.fastmd.mobile.core.diagram.DiagramFenceCodec
import com.fastmd.mobile.core.wire.JsonCodec
import com.fastmd.mobile.core.wire.JsonValue
import com.fastmd.mobile.core.wire.WireFormatCodec
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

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

        val inputText = File(inPath).readText(Charsets.UTF_8)
        val root = JsonCodec.parse(inputText) as? JsonValue.ObjectValue
        if (root == null) {
            fail("Malformed probe input JSON object")
            return
        }
        val op = (root.entries["op"] as? JsonValue.StringValue)?.value
        if (op == null) {
            fail("Missing probe op")
            return
        }

        val outputObj: JsonValue.ObjectValue = when (op) {
            "fences" -> {
                val docs = (root.entries["documents"] as? JsonValue.ArrayValue)?.items.orEmpty()
                val outDocs = docs.mapNotNull { docNode ->
                    val doc = docNode as? JsonValue.ObjectValue ?: return@mapNotNull null
                    val name = (doc.entries["name"] as? JsonValue.StringValue)?.value.orEmpty()
                    val markdown = (doc.entries["markdown"] as? JsonValue.StringValue)?.value.orEmpty()
                    val fences = DiagramFenceCodec.extractDiagramFences(markdown).map { fence ->
                        JsonValue.ObjectValue(
                            linkedMapOf(
                                "lang" to JsonValue.StringValue(fence.lang.wireValue),
                                "startLine" to JsonValue.NumberValue(fence.startLine.toString(), fence.startLine.toDouble()),
                                "endLine" to JsonValue.NumberValue(fence.endLine.toString(), fence.endLine.toDouble()),
                            ),
                        )
                    }
                    JsonValue.ObjectValue(
                        linkedMapOf(
                            "name" to JsonValue.StringValue(name),
                            "fences" to JsonValue.ArrayValue(fences),
                        ),
                    )
                }
                JsonValue.ObjectValue(linkedMapOf("documents" to JsonValue.ArrayValue(outDocs)))
            }

            "wire" -> {
                val cases = (root.entries["cases"] as? JsonValue.ArrayValue)?.items.orEmpty()
                val outCases = cases.mapNotNull { entryNode ->
                    val entry = entryNode as? JsonValue.ObjectValue ?: return@mapNotNull null
                    val name = (entry.entries["name"] as? JsonValue.StringValue)?.value.orEmpty()
                    val kind = (entry.entries["kind"] as? JsonValue.StringValue)?.value.orEmpty()
                    val value = entry.entries["value"]
                    val valid = if (value != null) {
                        WireFormatCodec.validate(kind, value).ok
                    } else {
                        false
                    }
                    JsonValue.ObjectValue(
                        linkedMapOf(
                            "name" to JsonValue.StringValue(name),
                            "valid" to JsonValue.BooleanValue(valid),
                        ),
                    )
                }
                JsonValue.ObjectValue(linkedMapOf("cases" to JsonValue.ArrayValue(outCases)))
            }

            else -> {
                fail("Unsupported probe op: $op")
                return
            }
        }

        File(outPath).writeText(JsonCodec.stringify(outputObj), Charsets.UTF_8)
    }
}
