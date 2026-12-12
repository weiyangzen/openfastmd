import Foundation
import XCTest
@testable import FastMDMobileCore

final class WireFenceBridgeTests: XCTestCase {
    func testUnifiedFenceExtractionMatchesOracleForMermaidAndMallard() {
        let md = """
        # Intro

        ```mermaid
        graph TD
          A --> B
        ```

        ~~~~  mallard
        tree TD
          root "R"
        ```
        ~~~~~

        ```js
        ```mermaid
        ignored
        ```

        ```mermaid extra
        ignored
        ```

        ````markdown
        ```mallard
        ignored
        ```
        ````

        ```mallard
        ```
        """
        let fences = DiagramFenceCodec.extractDiagramFences(from: md)
        XCTAssertEqual(fences.count, 3)
        XCTAssertEqual(fences[0], ExtractedDiagramFence(index: 0, lang: .mermaid, startLine: 3, endLine: 6, source: "graph TD\n  A --> B"))
        XCTAssertEqual(fences[1], ExtractedDiagramFence(index: 1, lang: .mallard, startLine: 8, endLine: 12, source: "tree TD\n  root \"R\"\n```"))
        XCTAssertEqual(fences[2], ExtractedDiagramFence(index: 2, lang: .mallard, startLine: 29, endLine: 30, source: ""))

        let unclosed = "~~~mermaid\nflowchart LR\n  x --> y"
        XCTAssertEqual(DiagramFenceCodec.extractDiagramFences(from: unclosed), [
            ExtractedDiagramFence(index: 0, lang: .mermaid, startLine: 1, endLine: 4, source: "flowchart LR\n  x --> y")
        ])
    }

    func testMallardMetadataPreservedAcrossProseAndBodyEdits() throws {
        let md = """
        # Header

        Editable prose line.

        ```mallard
        ---
        title: Pipeline
        mallard:
          view: split
          canvas:
            nodes: { plan: [120, 80] }
        ---
        tree TD
          root "Plan"
        ```
        """
        let before = DiagramFenceCodec.extractDiagramFences(from: md)
        XCTAssertEqual(before.count, 1)
        let split = DiagramFenceCodec.splitFrontmatter(in: before[0].source)
        XCTAssertTrue(split.hasMallardMetadata)
        XCTAssertTrue(split.mallardBlock?.contains("nodes: { plan: [120, 80] }") == true)
        XCTAssertEqual(split.bodySource, "tree TD\n  root \"Plan\"")

        // Editing prose leaves the mallard fence and its metadata byte-identical.
        let edited = try DiagramFenceCodec.applyDocumentEdit(startLine: 3, endLine: 4, replacementLines: ["Updated prose."], to: md)
        let after = DiagramFenceCodec.extractDiagramFences(from: edited)
        XCTAssertEqual(after[0].source, before[0].source)

        // Updating body through preserving helper keeps mallard: header verbatim.
        let updatedFence = DiagramFenceCodec.preservingMallardMetadata(in: before[0].source, replacingBodyWith: "tree TD\n  root \"Updated\"")
        let resplit = DiagramFenceCodec.splitFrontmatter(in: updatedFence)
        XCTAssertEqual(resplit.frontmatterText, split.frontmatterText)
        XCTAssertEqual(resplit.mallardBlock, split.mallardBlock)
        XCTAssertEqual(resplit.bodySource, "tree TD\n  root \"Updated\"")
    }

    func testWireFormatCodecValidatesAllNineKindsAndEdgeCases() throws {
        XCTAssertTrue(WireFormatCodec.validate(kind: .sourcePatch, value: ["fenceIndex": 0, "mallard": ["view": "split"]]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .sourcePatch, value: ["fenceIndex": 0]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .sourcePatch, value: ["fenceIndex": 0, "mallard": NSNull()]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .sourcePatch, value: ["fenceIndex": 0, "mallard": [:], "sidecar": "x"]).ok)

        XCTAssertTrue(WireFormatCodec.validate(kind: .fingerprint, value: ["mtimeMs": 1733400000000, "byteSize": 120]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .fingerprint, value: ["mtimeMs": 1, "byteSize": 1.5]).ok)

        XCTAssertTrue(WireFormatCodec.validate(kind: .documentEdit, value: ["startLine": 1, "endLine": 1, "lines": ["a"]]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .documentEdit, value: ["startLine": 0, "endLine": 1, "lines": []]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .documentEdit, value: ["startLine": 3, "endLine": 2, "lines": []]).ok)

        XCTAssertTrue(WireFormatCodec.validate(kind: .saveResult, value: ["documentId": "d1", "status": "conflict", "message": "changed"]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .saveResult, value: ["documentId": "d1", "status": "saved"]).ok)

        XCTAssertTrue(WireFormatCodec.validate(kind: .documentOpened, value: ["documentId": "d1", "displayName": "a.md", "redactedPath": "~/a.md", "openedAt": "2026-12-05T10:00:00Z", "via": "picker"]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .documentOpened, value: ["documentId": "d1", "displayName": "a.md", "redactedPath": "/abs/a.md", "openedAt": "2026-12-05T10:00:00Z", "via": "picker"]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .documentOpened, value: ["documentId": "d1", "displayName": "a.md", "redactedPath": "D:\\a.md", "openedAt": "2026-12-05T10:00:00Z", "via": "picker"]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .documentOpened, value: ["documentId": "d1", "displayName": "a.md", "redactedPath": "a.md", "openedAt": "2026-02-29T10:00:00Z", "via": "share"]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .documentOpened, value: ["documentId": "d1", "displayName": "a.md", "redactedPath": "a.md", "openedAt": "2026-12-05T10:00:00Z", "via": "selection"]).ok)

        XCTAssertTrue(WireFormatCodec.validate(kind: .appDataRequest, value: ["op": "clear"]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .appDataRequest, value: ["op": "put", "key": "k1"]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .appDataRequest, value: ["op": "get", "key": "../bad"]).ok)

        XCTAssertTrue(WireFormatCodec.validate(kind: .recentLedger, value: ["entries": [["entryId": "r1", "displayName": "a.md", "redactedPath": "a.md", "lastOpenedAt": "2026-12-05T10:00:00Z", "missing": false]]]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .recentLedger, value: ["entries": [["entryId": "r1", "displayName": "a.md", "redactedPath": "a.md", "lastOpenedAt": "2026-12-05T10:00:00Z", "missing": 1]]]).ok)

        XCTAssertTrue(WireFormatCodec.validate(kind: .bridgeMessage, value: ["v": 1, "id": "m1", "kind": "request", "type": "loadDocument", "payload": ["documentId": "d1"]]).ok)
        XCTAssertFalse(WireFormatCodec.validate(kind: .bridgeMessage, value: ["v": true, "id": "m1", "kind": "request", "type": "loadDocument", "payload": [:]]).ok)

        let encoded = try WireFormatCodec.encode(WireSaveResult(documentId: "d1", status: .saved, fingerprint: WireFingerprint(mtimeMs: 10, byteSize: 5)), kind: .saveResult)
        let decoded = try WireFormatCodec.decode(WireSaveResult.self, kind: .saveResult, from: encoded)
        XCTAssertEqual(decoded.fingerprint?.byteSize, 5)
    }

    func testDiagramBridgeSessionAndOfflineWKWebViewPolicy() throws {
        var session = DiagramBridgeSession()
        XCTAssertTrue(session.isReadOnly)
        XCTAssertEqual(session.networkRequestCount, 0)

        session.apply(.pinchZoom(scale: 8.0))
        XCTAssertEqual(session.zoomScale, DiagramBridgeSession.maxZoomScale)
        session.apply(.pinchZoom(scale: 0.1))
        XCTAssertEqual(session.zoomScale, DiagramBridgeSession.minZoomScale)
        session.apply(.treeFold(nodeID: "gate", collapsed: nil))
        session.apply(.treeFold(nodeID: "alpha", collapsed: true))
        XCTAssertEqual(session.collapsedNodeIDs, ["alpha", "gate"])
        session.apply(.treeFold(nodeID: "gate", collapsed: nil))
        XCTAssertEqual(session.collapsedNodeIDs, ["alpha"])
        session.apply(.dualViewToggle(mode: nil))
        XCTAssertEqual(session.dualViewMode, .matrix)

        let writeReq: [String: Any] = ["v": 1, "id": "1", "kind": "request", "type": "saveDocument", "payload": [:]]
        XCTAssertEqual(session.canDispatchBridgeMessage(writeReq), .rejectedReadOnly)

        let html = DiagramOfflineShellPolicy.renderShellHTML(title: "Graph")
        XCTAssertTrue(html.contains("Content-Security-Policy"))
        XCTAssertTrue(html.contains("default-src 'none'"))

        let root = URL(fileURLWithPath: "/App/BundledDiagrams")
        XCTAssertTrue(DiagramOfflineShellPolicy.allowsNavigationURL(URL(string: "fastmd-local://shell/index"), bundledRoot: root))
        XCTAssertFalse(DiagramOfflineShellPolicy.allowsNavigationURL(URL(string: "https://example.com"), bundledRoot: root))
        XCTAssertFalse(DiagramOfflineShellPolicy.allowsNavigationURL(URL(string: "fastmd-local://shell/../secret"), bundledRoot: root))
        XCTAssertFalse(DiagramOfflineShellPolicy.allowsNavigationURL(URL(string: "fastmd-local://shell/sub"), bundledRoot: root, isMainFrame: false))

        #if canImport(WebKit)
        let coord = DiagramBridgeCoordinator(bundledRoot: root)
        let actionStatus = coord.handleBridgePayload(["v": 1, "id": "2", "kind": "event", "type": "diagramAction", "payload": ["action": "dualViewToggle", "mode": "matrix"]])
        XCTAssertEqual(actionStatus, .handled)
        XCTAssertEqual(coord.session.dualViewMode, .matrix)
        XCTAssertEqual(coord.handleBridgePayload(["v": 1, "id": "3", "kind": "event", "type": "sourcePatch", "payload": [:]]), .rejectedReadOnly)
        #endif
    }
}
