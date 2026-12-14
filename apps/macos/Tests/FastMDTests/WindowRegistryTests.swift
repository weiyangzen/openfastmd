import AppKit
import Foundation
import Testing
@testable import FastMD

@MainActor
private final class MockSaveCopyPresenter: SaveCopyDialogPresenting {
    var nextOutcome: SaveCopyDialogOutcome = .cancelled
    var deferCompletion = false
    private(set) var lastSuggestedFilename: String?
    private(set) var lastMediaType: String?
    private(set) var presentedWindow: NSWindow?
    private var pendingCompletion: (@MainActor (SaveCopyDialogOutcome) -> Void)?

    func presentSavePanel(
        attachedTo window: NSWindow,
        suggestedFilename: String,
        mediaType: String,
        completion: @escaping @MainActor (SaveCopyDialogOutcome) -> Void
    ) {
        presentedWindow = window
        lastSuggestedFilename = suggestedFilename
        lastMediaType = mediaType
        if deferCompletion {
            pendingCompletion = completion
        } else {
            completion(nextOutcome)
        }
    }

    func completeDeferred(with outcome: SaveCopyDialogOutcome) {
        let cb = pendingCompletion
        pendingCompletion = nil
        cb?(outcome)
    }
}

@Suite
struct WindowRegistryTests {
    private func makeWorkspace() throws -> (root: URL, dataDir: URL, docA: URL, docB: URL, docC: URL, outside: URL) {
        let base = FileManager.default.temporaryDirectory
            .appendingPathComponent("fastmd-reg-tests-\(UUID().uuidString)", isDirectory: true)
        let root = base.appendingPathComponent("work", isDirectory: true)
        let sub = root.appendingPathComponent("sub", isDirectory: true)
        let dataDir = base.appendingPathComponent("appdata", isDirectory: true)
        try FileManager.default.createDirectory(at: sub, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)

        let docA = root.appendingPathComponent("a.md")
        let docB = sub.appendingPathComponent("b.md")
        let docC = sub.appendingPathComponent("c.md")
        let outside = base.appendingPathComponent("outside.md")
        try "# Doc A\n\n[B](sub/b.md)\n".write(to: docA, atomically: true, encoding: .utf8)
        try "# Doc B\n\n[Back](../a.md)\n[C](c.md)\n".write(to: docB, atomically: true, encoding: .utf8)
        try "# Doc C\n".write(to: docC, atomically: true, encoding: .utf8)
        try "# Outside\n".write(to: outside, atomically: true, encoding: .utf8)
        return (root, dataDir, docA, docB, docC, outside)
    }

    @Test
    @MainActor
    func allFourParentChildPinCombinationsHonorIndependentSurvivors() throws {
        let cases: [(Bool, Bool, String)] = [
            (false, false, "00"),
            (false, true, "01"),
            (true, false, "10"),
            (true, true, "11"),
        ]

        for (aPinned, bPinned, label) in cases {
            let ws = try makeWorkspace()
            defer { try? FileManager.default.removeItem(at: ws.root.deletingLastPathComponent()) }

            let registry = PreviewWindowRegistry(
                documentBridge: DocumentBridgeService(dataDirectory: ws.dataDir),
                headless: true,
                installClickMonitors: false
            )
            defer { registry.dismissAllForTermination() }

            let winA = try #require(registry.openRoot(fileURL: ws.docA, launchKind: .manager, via: .space))
            #expect(!winA.pinned)
            #expect(winA.panel.level == .normal)

            if aPinned {
                let res = registry.setPinned(id: winA.windowID, pinned: true)
                guard case .success(let ack) = res else {
                    Issue.record("Failed to pin A in case \(label)")
                    continue
                }
                #expect(ack.pinned)
                #expect(winA.panel.level == .floating)
            }

            let nestedRes = registry.openNested(
                from: winA.windowID,
                rawHref: "sub/b.md",
                sourceDocumentId: try #require(winA.currentDocumentID),
                sourceRevision: winA.revision
            )
            guard case .success(let winB) = nestedRes else {
                Issue.record("Failed to open nested B in case \(label)")
                continue
            }
            // B MUST always start unpinned at normal level even if A is pinned!
            #expect(!winB.pinned)
            #expect(winB.panel.level == .normal)
            #expect(winB.parentID == winA.windowID)
            #expect(winA.pinned == aPinned)

            if bPinned {
                let res = registry.setPinned(id: winB.windowID, pinned: true)
                guard case .success(let ack) = res else {
                    Issue.record("Failed to pin B in case \(label)")
                    continue
                }
                #expect(ack.pinned)
                #expect(winB.panel.level == .floating)
            }

            // Focusing A back and forth NEVER closes B (or vice versa)!
            registry.windowDidBecomeKey(id: winA.windowID)
            #expect(registry.sessions[winA.windowID]?.isVisible == true)
            #expect(registry.sessions[winB.windowID]?.isVisible == true)
            registry.windowDidBecomeKey(id: winB.windowID)
            #expect(registry.sessions[winA.windowID]?.isVisible == true)
            #expect(registry.sessions[winB.windowID]?.isVisible == true)

            // Outside click dismisses ONLY clean unpinned windows individually.
            registry.handleOutsideClick(at: NSPoint(x: -5000, y: -5000))
            let survivors = registry.visibleWindowIDs
            var expected = Set<UUID>()
            if aPinned { expected.insert(winA.windowID) }
            if bPinned { expected.insert(winB.windowID) }
            #expect(survivors == expected, "Case \(label) survivor mismatch")
        }
    }

    @Test
    @MainActor
    func finderSpaceAndSelectionChangeCloseUnpinnedTriggerWithoutClosingPinnedChild() throws {
        let ws = try makeWorkspace()
        defer { try? FileManager.default.removeItem(at: ws.root.deletingLastPathComponent()) }

        let registry = PreviewWindowRegistry(
            documentBridge: DocumentBridgeService(dataDirectory: ws.dataDir),
            headless: true,
            installClickMonitors: false
        )
        defer { registry.dismissAllForTermination() }

        let winA = try #require(registry.toggleManagerTrigger(fileURL: ws.docA))
        #expect(registry.triggerID == winA.windowID)

        guard case .success(let winB) = registry.openNested(
            from: winA.windowID,
            rawHref: "sub/b.md",
            sourceDocumentId: try #require(winA.currentDocumentID),
            sourceRevision: winA.revision
        ) else {
            Issue.record("Expected nested B to open")
            return
        }
        _ = registry.setPinned(id: winB.windowID, pinned: true)
        #expect(winB.pinned)
        #expect(!winA.pinned)

        // Pressing Space in Finder closes ONLY unpinned trigger A; pinned B stays alive!
        let afterToggle = registry.toggleManagerTrigger(fileURL: ws.docA)
        #expect(afterToggle == nil)
        #expect(registry.sessions[winA.windowID] == nil)
        #expect(registry.sessions[winB.windowID]?.isVisible == true)

        // From surviving pinned B, open nested C, then unpin B: unpinning does NOT dismiss B or affect C!
        guard case .success(let winC) = registry.openNested(
            from: winB.windowID,
            rawHref: "c.md",
            sourceDocumentId: try #require(winB.currentDocumentID),
            sourceRevision: winB.revision
        ) else {
            Issue.record("Expected nested C from B to open")
            return
        }
        guard case .success(let unpinAck) = registry.setPinned(id: winB.windowID, pinned: false) else {
            Issue.record("Unpin B failed")
            return
        }
        #expect(!unpinAck.pinned)
        #expect(winB.panel.level == .normal)
        #expect(registry.sessions[winB.windowID]?.isVisible == true)
        #expect(registry.sessions[winC.windowID]?.isVisible == true)
    }

    @Test
    @MainActor
    func focusedKeyWindowReceivesWidthThemeSpaceAndEscapeExclusively() throws {
        let ws = try makeWorkspace()
        defer { try? FileManager.default.removeItem(at: ws.root.deletingLastPathComponent()) }

        let registry = PreviewWindowRegistry(
            documentBridge: DocumentBridgeService(dataDirectory: ws.dataDir),
            headless: true,
            installClickMonitors: false
        )
        defer { registry.dismissAllForTermination() }

        let winA = try #require(registry.openRoot(fileURL: ws.docA, launchKind: .explicit, via: .explicitPath))
        guard case .success(let winB) = registry.openNested(
            from: winA.windowID,
            rawHref: "sub/b.md",
            sourceDocumentId: try #require(winA.currentDocumentID),
            sourceRevision: winA.revision
        ) else {
            Issue.record("Expected B to open")
            return
        }

        let initialTierA = winA.widthTierIndex
        let initialTierB = winB.widthTierIndex
        let initialBgA = winA.backgroundMode
        let initialBgB = winB.backgroundMode

        // Focus A -> width change affects ONLY A.
        registry.windowDidBecomeKey(id: winA.windowID)
        let delta = initialTierA == 0 ? 1 : -1
        #expect(registry.adjustWidthTierForFocused(by: delta, syncWeb: false))
        #expect(winA.widthTierIndex == initialTierA + delta)
        #expect(winB.widthTierIndex == initialTierB)

        // Focus B -> theme toggle affects ONLY B.
        registry.windowDidBecomeKey(id: winB.windowID)
        #expect(registry.toggleBackgroundForFocused(syncWeb: false))
        #expect(winB.backgroundMode == initialBgB.opposite)
        #expect(winA.backgroundMode == initialBgA)

        // Pin B: Space ignores pinned B, explicit Escape closes ONLY focused B leaving A open.
        _ = registry.setPinned(id: winB.windowID, pinned: true)
        #expect(!registry.dismissFocused(reason: .space))
        #expect(registry.sessions[winB.windowID]?.isVisible == true)

        #expect(registry.dismissFocused(reason: .escape))
        #expect(registry.sessions[winB.windowID] == nil)
        #expect(registry.sessions[winA.windowID]?.isVisible == true)
    }

    @Test
    func nestedMarkdownResolverEnforcesSandboxAndRejectsTraversalAndSymlinks() throws {
        let ws = try makeWorkspace()
        defer { try? FileManager.default.removeItem(at: ws.root.deletingLastPathComponent()) }

        // Valid relative paths inside authorized root
        let okSub = NestedMarkdownResolver.resolve(rawHref: "sub/b.md#intro", sourceDocumentURL: ws.docA, authorizedRoot: ws.root)
        guard case .success(let r1) = okSub else {
            Issue.record("Expected sub/b.md#intro to resolve")
            return
        }
        #expect(r1.fileURL.lastPathComponent == "b.md")
        #expect(r1.fragment == "intro")

        // Valid parent traversal staying inside authorized root: sub/b.md -> ../a.md
        let okParent = NestedMarkdownResolver.resolve(rawHref: "../a.md", sourceDocumentURL: ws.docB, authorizedRoot: ws.root)
        guard case .success(let r2) = okParent else {
            Issue.record("Expected ../a.md from sub/b.md to resolve inside root")
            return
        }
        #expect(r2.fileURL.lastPathComponent == "a.md")

        // Reject escaping authorized root
        #expect(
            NestedMarkdownResolver.resolve(rawHref: "../outside.md", sourceDocumentURL: ws.docA, authorizedRoot: ws.root)
                == .failure(.outsideRoot)
        )
        #expect(
            NestedMarkdownResolver.resolve(rawHref: "../../outside.md", sourceDocumentURL: ws.docB, authorizedRoot: ws.root)
                == .failure(.outsideRoot)
        )

        // Reject null bytes, encoded traversal, schemes, non-.md, reserved names
        for bad in [
            "sub/b.md\0.txt",
            "%2e%2e/outside.md",
            "sub%2fb.md",
            "%252e%252e/outside.md",
            "/etc/passwd.md",
            "file:///tmp/a.md",
            "https://example.com/a.md",
            "sub/b.md?q=1",
            "sub\\b.md",
            "con.md",
            "nul.md",
            "secret.txt",
            "doc.md.sh",
        ] {
            let res = NestedMarkdownResolver.resolve(rawHref: bad, sourceDocumentURL: ws.docA, authorizedRoot: ws.root)
            if case .success = res {
                Issue.record("Expected \(bad) to be rejected")
            }
        }

        // Reject symlink escape AND symlink leaf
        let linkOutside = ws.root.appendingPathComponent("escape.md")
        try FileManager.default.createSymbolicLink(at: linkOutside, withDestinationURL: ws.outside)
        #expect(
            NestedMarkdownResolver.resolve(rawHref: "escape.md", sourceDocumentURL: ws.docA, authorizedRoot: ws.root)
                == .failure(.outsideRoot)
        )

        let linkInside = ws.root.appendingPathComponent("alias.md")
        try FileManager.default.createSymbolicLink(at: linkInside, withDestinationURL: ws.docB)
        #expect(
            NestedMarkdownResolver.resolve(rawHref: "alias.md", sourceDocumentURL: ws.docA, authorizedRoot: ws.root)
                == .failure(.outsideRoot)
        )
    }

    @Test
    @MainActor
    func bridgeRouterV2ValidatesPinNestedAndSaveCopyIncludingAtomicWriteAndCancel() throws {
        let ws = try makeWorkspace()
        defer { try? FileManager.default.removeItem(at: ws.root.deletingLastPathComponent()) }

        let presenter = MockSaveCopyPresenter()
        let registry = PreviewWindowRegistry(
            documentBridge: DocumentBridgeService(dataDirectory: ws.dataDir),
            saveCopyPresenter: presenter,
            headless: true,
            installClickMonitors: false
        )
        defer { registry.dismissAllForTermination() }

        let winA = try #require(registry.openRoot(fileURL: ws.docA, launchKind: .explicit, via: .explicitPath))
        let router = try #require(winA.routerForTesting)

        // Bootstrap includes v2 session metadata
        let boot = router.currentBootstrapDictionary()
        #expect((boot["shellVersion"] as? Int) == 2)
        let sessionId = try #require(boot["sessionId"] as? String)
        let revision = try #require(boot["revision"] as? UInt64)

        // Reject non-boolean pinned value
        var badPinReply: [String: Any]?
        router.dispatchV2Command(
            command: "set_pinned",
            rawRequest: [
                "v": 2,
                "id": UUID().uuidString.lowercased(),
                "sessionId": sessionId,
                "revision": revision,
                "pinned": 1,
            ]
        ) { badPinReply = $0 }
        #expect((badPinReply?["ok"] as? Bool) == false)
        #expect((badPinReply?["code"] as? String) == "INVALID")

        // Valid set_pinned + request deduplication
        let pinReqID = UUID().uuidString.lowercased()
        let pinReq: [String: Any] = [
            "v": 2,
            "id": pinReqID,
            "sessionId": sessionId,
            "revision": revision,
            "pinned": true,
        ]
        var pinReply1: [String: Any]?
        router.dispatchV2Command(command: "set_pinned", rawRequest: pinReq) { pinReply1 = $0 }
        #expect((pinReply1?["ok"] as? Bool) == true)
        #expect(((pinReply1?["value"] as? [String: Any])?["pinned"] as? Bool) == true)
        #expect(winA.panel.level == .floating)

        // Reusing same request ID with changed args MUST fail INVALID
        var mismatchReply: [String: Any]?
        router.dispatchV2Command(
            command: "set_pinned",
            rawRequest: [
                "v": 2,
                "id": pinReqID,
                "sessionId": sessionId,
                "revision": revision,
                "pinned": false,
            ]
        ) { mismatchReply = $0 }
        #expect((mismatchReply?["ok"] as? Bool) == false)
        #expect((mismatchReply?["code"] as? String) == "INVALID")

        // Multi-chunk save_copy -> atomic write to chosen destination
        let destURL = ws.root.appendingPathComponent("copy-output.html")
        presenter.nextOutcome = .selected(destURL)
        let ticket = UUID().uuidString.lowercased()
        let part1 = Array("<!doctype html><html><body>".utf8).map(Int.init)
        let part2 = Array("<p>Saved Copy</p></body></html>".utf8).map(Int.init)

        var stageReply: [String: Any]?
        router.dispatchV2Command(
            command: "save_copy",
            rawRequest: [
                "v": 2,
                "id": UUID().uuidString.lowercased(),
                "sessionId": sessionId,
                "revision": revision,
                "ticket": ticket,
                "suggestedName": "CON",
                "mediaType": "text/html",
                "offset": 0,
                "bytes": part1,
                "final": false,
            ]
        ) { stageReply = $0 }
        #expect(((stageReply?["value"] as? [String: Any])?["outcome"] as? String) == "staged")

        var finalReply: [String: Any]?
        router.dispatchV2Command(
            command: "save_copy",
            rawRequest: [
                "v": 2,
                "id": UUID().uuidString.lowercased(),
                "sessionId": sessionId,
                "revision": revision,
                "ticket": ticket,
                "suggestedName": "CON",
                "mediaType": "text/html",
                "offset": part1.count,
                "bytes": part2,
                "final": true,
            ]
        ) { finalReply = $0 }
        #expect((finalReply?["ok"] as? Bool) == true)
        #expect(((finalReply?["value"] as? [String: Any])?["outcome"] as? String) == "saved")
        // Reserved Windows name "CON" sanitized to "document.html"
        #expect(presenter.lastSuggestedFilename == "document.html")
        #expect(presenter.presentedWindow === winA.panel)
        let savedText = try String(contentsOf: destURL, encoding: .utf8)
        #expect(savedText == "<!doctype html><html><body><p>Saved Copy</p></body></html>")

        // Attempt to overwrite source .md MUST be denied and preserve original source!
        presenter.nextOutcome = .selected(ws.docA)
        var overwriteReply: [String: Any]?
        router.dispatchV2Command(
            command: "save_copy",
            rawRequest: [
                "v": 2,
                "id": UUID().uuidString.lowercased(),
                "sessionId": sessionId,
                "revision": revision,
                "ticket": UUID().uuidString.lowercased(),
                "suggestedName": "a.html",
                "mediaType": "text/html",
                "offset": 0,
                "bytes": Array("hijack".utf8).map(Int.init),
                "final": true,
            ]
        ) { overwriteReply = $0 }
        #expect((overwriteReply?["ok"] as? Bool) == false)
        #expect((overwriteReply?["code"] as? String) == "OUTSIDE_ROOT")
        #expect(try String(contentsOf: ws.docA, encoding: .utf8).contains("# Doc A"))

        // Cancelled save dialog returns outcome: cancelled
        presenter.nextOutcome = .cancelled
        var cancelReply: [String: Any]?
        router.dispatchV2Command(
            command: "save_copy",
            rawRequest: [
                "v": 2,
                "id": UUID().uuidString.lowercased(),
                "sessionId": sessionId,
                "revision": revision,
                "ticket": UUID().uuidString.lowercased(),
                "suggestedName": "draft.html",
                "mediaType": "text/html",
                "offset": 0,
                "bytes": Array("<p>x</p>".utf8).map(Int.init),
                "final": true,
            ]
        ) { cancelReply = $0 }
        #expect(((cancelReply?["value"] as? [String: Any])?["outcome"] as? String) == "cancelled")
        #expect(winA.modalDepth == 0)

        // Revision change while save sheet is open returns STALE
        presenter.deferCompletion = true
        var staleReply: [String: Any]?
        router.dispatchV2Command(
            command: "save_copy",
            rawRequest: [
                "v": 2,
                "id": UUID().uuidString.lowercased(),
                "sessionId": sessionId,
                "revision": revision,
                "ticket": UUID().uuidString.lowercased(),
                "suggestedName": "stale.html",
                "mediaType": "text/html",
                "offset": 0,
                "bytes": Array("<p>stale</p>".utf8).map(Int.init),
                "final": true,
            ]
        ) { staleReply = $0 }
        #expect(winA.modalDepth == 1)
        winA.refreshAfterExternalOrBridgeSave(at: ws.docA)
        presenter.completeDeferred(with: .selected(ws.root.appendingPathComponent("should-not-write.html")))
        #expect((staleReply?["ok"] as? Bool) == false)
        #expect((staleReply?["code"] as? String) == "STALE")
        #expect(winA.modalDepth == 0)
        #expect(!FileManager.default.fileExists(atPath: ws.root.appendingPathComponent("should-not-write.html").path))
    }

    @Test
    @MainActor
    func routerNestedMarkdownPinDetachDirtyGuardAndSaveCopyEdgeCases() throws {
        let ws = try makeWorkspace()
        defer { try? FileManager.default.removeItem(at: ws.root.deletingLastPathComponent()) }

        let presenter = MockSaveCopyPresenter()
        let registry = PreviewWindowRegistry(
            documentBridge: DocumentBridgeService(dataDirectory: ws.dataDir),
            saveCopyPresenter: presenter,
            headless: true,
            installClickMonitors: false
        )
        defer { registry.dismissAllForTermination() }

        let winA = try #require(registry.toggleManagerTrigger(fileURL: ws.docA))
        let routerA = try #require(winA.routerForTesting)
        let docIdA = try #require(winA.currentDocumentID)

        // open_nested_markdown through v2 router succeeds and spawns peer B
        var nestedOk: [String: Any]?
        routerA.dispatchV2Command(
            command: "open_nested_markdown",
            rawRequest: [
                "v": 2,
                "id": UUID().uuidString.lowercased(),
                "sessionId": winA.sessionID.uuidString.lowercased(),
                "revision": winA.revision,
                "documentId": docIdA,
                "rawHref": "sub/b.md",
            ]
        ) { nestedOk = $0 }
        #expect((nestedOk?["ok"] as? Bool) == true)
        #expect(((nestedOk?["value"] as? [String: Any])?["opened"] as? Bool) == true)
        #expect(registry.sessions.count == 2)

        // open_nested_markdown rejects traversal via bridge
        var traversalReply: [String: Any]?
        routerA.dispatchV2Command(
            command: "open_nested_markdown",
            rawRequest: [
                "v": 2,
                "id": UUID().uuidString.lowercased(),
                "sessionId": winA.sessionID.uuidString.lowercased(),
                "revision": winA.revision,
                "documentId": docIdA,
                "rawHref": "../outside.md",
            ]
        ) { traversalReply = $0 }
        #expect((traversalReply?["ok"] as? Bool) == false)
        #expect((traversalReply?["code"] as? String) == "OUTSIDE_ROOT")

        // Pinning trigger A detaches triggerID so Finder Space opens a third peer without closing A
        _ = registry.setPinned(id: winA.windowID, pinned: true)
        #expect(registry.triggerID == nil)
        let winC = try #require(registry.toggleManagerTrigger(fileURL: ws.docC))
        #expect(registry.sessions[winA.windowID]?.isVisible == true)
        #expect(registry.sessions[winC.windowID]?.isVisible == true)

        // Dirty editing state protects unpinned C from passive outside click and Escape
        winC.updateEditingState(editing: true, dirty: true, saving: false)
        registry.handleOutsideClick(at: NSPoint(x: -5000, y: -5000))
        #expect(registry.sessions[winC.windowID]?.isVisible == true)
        #expect(!registry.dismiss(id: winC.windowID, reason: .escape, force: false))
        #expect(registry.sessions[winC.windowID]?.isVisible == true)

        // SaveCopySessionStore rejects out-of-order offset and expired tickets
        var now = Date(timeIntervalSince1970: 1_000)
        let store = SaveCopySessionStore(clock: { now })
        let ticket = UUID().uuidString.lowercased()
        let badOffset = store.appendChunk(
            ticket: ticket, revision: 1, suggestedName: "out.html", mediaType: "text/html",
            offset: 10, bytes: Data("abc".utf8), isFinal: false
        )
        #expect(badOffset == .failure(.invalid))

        let firstOk = store.appendChunk(
            ticket: ticket, revision: 1, suggestedName: "out.html", mediaType: "text/html",
            offset: 0, bytes: Data("abc".utf8), isFinal: false
        )
        guard case .success(nil) = firstOk else {
            Issue.record("Expected staged nil")
            return
        }
        now = Date(timeIntervalSince1970: 1_065) // > 60s TTL
        let expired = store.appendChunk(
            ticket: ticket, revision: 1, suggestedName: "out.html", mediaType: "text/html",
            offset: 3, bytes: Data("def".utf8), isFinal: true
        )
        #expect(expired == .failure(.invalid))

        // Symlink pointing to source .md is also rejected by SaveCopyService.writeAtomically
        let symToSource = ws.root.appendingPathComponent("sym-to-a.html")
        try FileManager.default.createSymbolicLink(at: symToSource, withDestinationURL: ws.docA)
        let payload = StagedSaveCopyPayload(
            ticket: UUID().uuidString.lowercased(),
            revision: 1,
            suggestedFilename: "sym-to-a.html",
            mediaType: "text/html",
            bytes: Data("<p>bad</p>".utf8),
            sha256Hex: SaveCopyService.sha256Hex(of: Data("<p>bad</p>".utf8))
        )
        let symResult = SaveCopyService.writeAtomically(payload: payload, to: symToSource, sourceDocumentURL: ws.docA)
        guard case .failure(.outsideRoot) = symResult else {
            Issue.record("Expected symlink overwrite of source .md to fail with outsideRoot")
            return
        }
    }
}
