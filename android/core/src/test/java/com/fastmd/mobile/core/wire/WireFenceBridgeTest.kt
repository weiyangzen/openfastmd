package com.fastmd.mobile.core.wire

import com.fastmd.mobile.core.diagram.DiagramFenceCodec
import com.fastmd.mobile.core.diagram.DiagramFenceLang
import com.fastmd.mobile.core.diagram.ExtractedDiagramFence
import com.fastmd.mobile.core.render.DiagramBridgeAction
import com.fastmd.mobile.core.render.DiagramBridgeDispatchStatus
import com.fastmd.mobile.core.render.DiagramBridgeSession
import com.fastmd.mobile.core.render.DiagramDualViewMode
import com.fastmd.mobile.core.render.DiagramOfflineShellPolicy
import com.fastmd.mobile.core.render.DiagramWebViewClient
import com.fastmd.mobile.core.render.RichRendererRequestBlockReason
import com.fastmd.mobile.core.render.RichRendererRequestKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WireFenceBridgeTest {
    @Test
    fun unifiedFenceExtractionMatchesOracleForMermaidAndMallard() {
        val md = """
            |# Intro
            |
            |```mermaid
            |graph TD
            |  A --> B
            |```
            |
            |~~~~  mallard
            |tree TD
            |  root "R"
            |```
            |~~~~~
            |
            |```js
            |```mermaid
            |ignored
            |```
            |
            |```mermaid extra
            |ignored
            |```
            |
            |````markdown
            |```mallard
            |ignored
            |```
            |````
            |
            |```mallard
            |```
        """.trimMargin()

        val fences = DiagramFenceCodec.extractDiagramFences(md)
        assertEquals(3, fences.size)
        assertEquals(
            ExtractedDiagramFence(0, DiagramFenceLang.Mermaid, 3, 6, "graph TD\n  A --> B"),
            fences[0],
        )
        assertEquals(
            ExtractedDiagramFence(1, DiagramFenceLang.Mallard, 8, 12, "tree TD\n  root \"R\"\n```"),
            fences[1],
        )
        assertEquals(
            ExtractedDiagramFence(2, DiagramFenceLang.Mallard, 29, 30, ""),
            fences[2],
        )

        val unclosed = "~~~mermaid\nflowchart LR\n  x --> y"
        assertEquals(
            listOf(ExtractedDiagramFence(0, DiagramFenceLang.Mermaid, 1, 4, "flowchart LR\n  x --> y")),
            DiagramFenceCodec.extractDiagramFences(unclosed),
        )
    }

    @Test
    fun mallardMetadataIsPreservedAcrossProseAndBodyEdits() {
        val md = """
            |# Header
            |
            |Editable prose line.
            |
            |```mallard
            |---
            |title: Pipeline
            |mallard:
            |  view: split
            |  canvas:
            |    nodes: { plan: [120, 80] }
            |---
            |tree TD
            |  root "Plan"
            |```
        """.trimMargin()

        val before = DiagramFenceCodec.extractDiagramFences(md)
        assertEquals(1, before.size)
        val split = DiagramFenceCodec.splitFrontmatter(before[0].source)
        assertTrue(split.hasMallardMetadata)
        assertTrue(split.mallardBlock?.contains("nodes: { plan: [120, 80] }") == true)
        assertEquals("tree TD\n  root \"Plan\"", split.bodySource)

        val edited = DiagramFenceCodec.applyDocumentEdit(3, 4, listOf("Updated prose."), md)
        val after = DiagramFenceCodec.extractDiagramFences(edited)
        assertEquals(before[0].source, after[0].source)

        val updatedFence = DiagramFenceCodec.preservingMallardMetadata(
            before[0].source,
            "tree TD\n  root \"Updated\"",
        )
        val resplit = DiagramFenceCodec.splitFrontmatter(updatedFence)
        assertEquals(split.frontmatterText, resplit.frontmatterText)
        assertEquals(split.mallardBlock, resplit.mallardBlock)
        assertEquals("tree TD\n  root \"Updated\"", resplit.bodySource)
    }

    @Test
    fun wireFormatCodecValidatesAllNineKindsAndRejectsMalformedCases() {
        val cases = listOf(
            Triple("sourcePatch", """{"fenceIndex":0,"mallard":{"canvas":{"nodes":{"plan":[10,20]}}}}""", true),
            Triple("sourcePatch", """{"fenceIndex":2,"source":{"startLine":3,"endLine":4,"lines":["  a --> b"]}}""", true),
            Triple("sourcePatch", """{"fenceIndex":0}""", false),
            Triple("sourcePatch", """{"fenceIndex":-1,"mallard":{}}""", false),
            Triple("sourcePatch", """{"fenceIndex":0,"mallard":null}""", false),
            Triple("sourcePatch", """{"fenceIndex":0,"source":{"startLine":5,"endLine":4,"lines":[]}}""", false),
            Triple("sourcePatch", """{"fenceIndex":0,"mallard":{},"sidecar":"x.json"}""", false),
            Triple("fingerprint", """{"mtimeMs":1733400000000,"byteSize":120}""", true),
            Triple("fingerprint", """{"mtimeMs":1,"byteSize":1.5}""", false),
            Triple("documentEdit", """{"startLine":1,"endLine":1,"lines":["inserted"]}""", true),
            Triple("documentEdit", """{"startLine":0,"endLine":1,"lines":[]}""", false),
            Triple("saveRequest", """{"documentId":"doc-1","expectedFingerprint":{"mtimeMs":1733400000000,"byteSize":120},"edit":{"startLine":2,"endLine":3,"lines":["x"]}}""", true),
            Triple("saveRequest", """{"documentId":"doc-1","edit":{"startLine":2,"endLine":3,"lines":[]}}""", false),
            Triple("saveResult", """{"documentId":"doc-1","status":"saved","fingerprint":{"mtimeMs":1733400000000,"byteSize":120}}""", true),
            Triple("saveResult", """{"documentId":"doc-1","status":"conflict","message":"changed on disk"}""", true),
            Triple("saveResult", """{"documentId":"doc-1","status":"saved"}""", false),
            Triple("saveResult", """{"documentId":"doc-1","status":"overwritten","fingerprint":{"mtimeMs":1733400000000,"byteSize":120}}""", false),
            Triple("documentOpened", """{"documentId":"doc-1","displayName":"a.md","redactedPath":"~/notes/a.md","openedAt":"2026-12-05T10:00:00Z","via":"space"}""", true),
            Triple("documentOpened", """{"documentId":"doc-1","displayName":"a.md","redactedPath":"/srv/notes/a.md","openedAt":"2026-12-05T10:00:00Z","via":"space"}""", false),
            Triple("documentOpened", """{"documentId":"doc-1","displayName":"a.md","redactedPath":"D:\\notes\\a.md","openedAt":"2026-12-05T10:00:00Z","via":"picker"}""", false),
            Triple("documentOpened", """{"documentId":"doc-1","displayName":"a.md","redactedPath":"~/a.md","openedAt":"2026-02-29T10:00:00Z","via":"picker"}""", false),
            Triple("documentOpened", """{"documentId":"doc-1","displayName":"a.md","redactedPath":"~/a.md","openedAt":"2026-12-05T10:00:00Z","via":"selection"}""", false),
            Triple("appDataRequest", """{"op":"put","key":"history.v1","value":"[]"}""", true),
            Triple("appDataRequest", """{"op":"clear"}""", true),
            Triple("appDataRequest", """{"op":"put","key":"history.v1"}""", false),
            Triple("appDataRequest", """{"op":"get","key":"../secrets"}""", false),
            Triple("recentLedger", """{"entries":[{"entryId":"r1","displayName":"a.md","redactedPath":"~/notes/a.md","lastOpenedAt":"2026-12-05T10:00:00Z","missing":false}]}""", true),
            Triple("recentLedger", """{"entries":[{"entryId":"r1","displayName":"a.md","redactedPath":"~/notes/a.md","lastOpenedAt":"2026-12-05T10:00:00Z"}]}""", false),
            Triple("recentLedger", """{"entries":[{"entryId":"r1","displayName":"a.md","redactedPath":"~/notes/a.md","lastOpenedAt":"2026-12-05T10:00:00Z","missing":1}]}""", false),
            Triple("bridgeMessage", """{"v":1,"id":"m1","kind":"request","type":"loadDocument","payload":{"documentId":"doc-1"}}""", true),
            Triple("bridgeMessage", """{"v":2,"id":"m1","kind":"request","type":"loadDocument","payload":{}}""", false),
            Triple("bridgeMessage", """{"v":true,"id":"m1","kind":"request","type":"loadDocument","payload":{}}""", false),
            Triple("bridgeMessage", """{"v":1,"id":"m1","kind":"event","type":"","payload":{}}""", false),
        )

        cases.forEach { (kind, json, expectedValid) ->
            val res = WireFormatCodec.validateJson(kind, json)
            assertEquals("Wire case $kind: $json -> ${res.errors}", expectedValid, res.ok)
        }

        val encoded = WireFormatCodec.encodeSaveResult(
            WireSaveResult(
                documentId = "d1",
                status = WireSaveStatus.Saved,
                fingerprint = WireFingerprint(mtimeMs = 10.0, byteSize = 5L),
            ),
        )
        val decoded = WireFormatCodec.decodeSaveResult(encoded)
        assertEquals(5L, decoded.fingerprint?.byteSize)
    }

    @Test
    fun diagramBridgeSessionAndWebViewClientEnforceReadOnlyAndZeroNetwork() {
        var session = DiagramBridgeSession()
        assertTrue(session.isReadOnly)
        assertEquals(0, session.networkRequestCount)

        session = session.apply(DiagramBridgeAction.PinchZoom(8.0))
        assertEquals(DiagramBridgeSession.MAX_ZOOM_SCALE, session.zoomScale, 0.001)
        session = session.apply(DiagramBridgeAction.PinchZoom(0.1))
        assertEquals(DiagramBridgeSession.MIN_ZOOM_SCALE, session.zoomScale, 0.001)
        session = session.apply(DiagramBridgeAction.TreeFold("gate"))
        session = session.apply(DiagramBridgeAction.TreeFold("alpha", collapsed = true))
        assertEquals(listOf("alpha", "gate"), session.collapsedNodeIds)
        session = session.apply(DiagramBridgeAction.TreeFold("gate"))
        assertEquals(listOf("alpha"), session.collapsedNodeIds)
        session = session.apply(DiagramBridgeAction.DualViewToggle())
        assertEquals(DiagramDualViewMode.Matrix, session.dualViewMode)

        val (afterSave, saveStatus) = session.dispatchBridgeJson(
            """{"v":1,"id":"1","kind":"request","type":"saveDocument","payload":{}}""",
        )
        assertEquals(DiagramBridgeDispatchStatus.RejectedReadOnly, saveStatus)
        assertEquals(session, afterSave)

        val (afterAction, actionStatus) = session.dispatchBridgeJson(
            """{"v":1,"id":"2","kind":"event","type":"diagramAction","payload":{"action":"dualViewToggle","mode":"graph"}}""",
        )
        assertEquals(DiagramBridgeDispatchStatus.Handled, actionStatus)
        assertEquals(DiagramDualViewMode.Graph, afterAction.dualViewMode)

        val (_, invalidStatus) = session.dispatchBridgeJson("{not valid json")
        assertEquals(DiagramBridgeDispatchStatus.RejectedInvalidWire, invalidStatus)

        val html = DiagramOfflineShellPolicy.renderOfflineDiagramHtml("tree TD\n  root \"A\"", "mallard", afterAction)
        assertTrue(html.contains("Content-Security-Policy"))
        assertTrue(html.contains("default-src 'none'"))
        assertTrue(html.contains("data-readonly=\"true\""))

        val blockedReasons = mutableListOf<RichRendererRequestBlockReason>()
        val client = DiagramWebViewClient(onBlockedRequest = { _, reason -> blockedReasons += reason })
        assertFalse(client.evaluateRequest("https://cdn.example/diagram.js", isForMainFrame = false).allowed)
        assertFalse(
            client.evaluateRequest(
                "file:///android_asset/fastmd-renderers/diagram-shell.html",
                isForMainFrame = false,
                requestHeaders = mapOf("Sec-Fetch-Dest" to "iframe"),
            ).allowed,
        )
        assertFalse(DiagramOfflineShellPolicy.allowsRequest("javascript:alert(1)", RichRendererRequestKind.Navigation).allowed)
        assertEquals(listOf(RichRendererRequestBlockReason.NetworkRequest, RichRendererRequestBlockReason.Iframe), blockedReasons)
    }
}
