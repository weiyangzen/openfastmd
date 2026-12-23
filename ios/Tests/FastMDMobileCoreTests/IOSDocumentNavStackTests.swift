import Foundation
import XCTest
@testable import FastMDMobileCore

private struct VectorFile: Decodable {
    let version: Int
    let steps: [VectorStep]
}

private struct VectorStep: Decodable {
    let intent: String
    let target: String?
    let failure: String?
    let scrollBefore: Double?
    let scrollTo: Double?
    let cursor: Int
    let keys: [String]
    let offsets: [Double]
}

private enum TestNavError: Error, Equatable {
    case denied
}

private final class MutableBox<T>: @unchecked Sendable {
    var value: T
    init(_ value: T) { self.value = value }
}

final class IOSDocumentNavStackTests: XCTestCase {
    private static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // FastMDMobileCoreTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // ios
            .deletingLastPathComponent() // repo root
    }

    private func makeDoc(
        _ name: String,
        revision: String = "1",
        access: IOSNavAccess = .read,
        grantRef: String? = nil
    ) -> IOSNavDocument {
        IOSNavDocument(
            documentKey: name,
            uri: "file:///tmp/\(name).md",
            displayName: "\(name).md",
            revision: revision,
            grantRef: grantRef,
            access: access
        )
    }

    func testMatchesCrossPlatformV1NavigationVectorsExactly() async throws {
        let vectorsURL = Self.repoRoot
            .appendingPathComponent("packages")
            .appendingPathComponent("platform")
            .appendingPathComponent("fastmd-diagram-port")
            .appendingPathComponent("src")
            .appendingPathComponent("navigation")
            .appendingPathComponent("vectors.v1.json")
        let data = try Data(contentsOf: vectorsURL)
        let vectors = try JSONDecoder().decode(VectorFile.self, from: data)
        XCTAssertEqual(vectors.version, 1)

        let liveOffset = MutableBox<Double>(0)
        let conflict = MutableBox<Bool>(false)
        let stack = IOSDocumentNavStack(
            guardPolicy: IOSNavigationGuard(
                isDirty: { conflict.value },
                prompt: { .save },
                save: { false },
                capture: { IOSScrollAnchor(blockIndex: 0, offsetPx: liveOffset.value) }
            )
        )

        for step in vectors.steps {
            if let before = step.scrollBefore {
                liveOffset.value = before
            }
            conflict.value = (step.failure == "conflict")

            let loader: () async throws -> IOSNavDocument = {
                if step.failure == "denied" {
                    throw TestNavError.denied
                }
                return self.makeDoc(step.target!)
            }

            if step.failure == "denied" {
                do {
                    switch step.intent {
                    case "root": _ = try await stack.openRoot(loader)
                    case "nested": _ = try await stack.navigateNested(loader)
                    default: XCTFail("Unexpected denied intent: \(step.intent)")
                    }
                    XCTFail("Expected denied error")
                } catch let err as TestNavError {
                    XCTAssertEqual(err, .denied)
                }
            } else {
                let ok: Bool
                switch step.intent {
                case "root": ok = try await stack.openRoot(loader)
                case "nested": ok = try await stack.navigateNested(loader)
                case "back": ok = try await stack.goBack()
                case "forward": ok = try await stack.goForward()
                default:
                    XCTFail("Unknown intent \(step.intent)")
                    ok = false
                }
                XCTAssertEqual(ok, step.failure == nil)
            }

            if step.failure == nil {
                liveOffset.value = step.scrollTo ?? (stack.current?.anchor.offsetPx ?? 0)
            }
            XCTAssertEqual(stack.cursor, step.cursor)
            XCTAssertEqual(stack.canGoBack, step.cursor > 0)
            XCTAssertEqual(stack.canGoForward, step.cursor + 1 < step.keys.count)
            XCTAssertEqual(stack.entries.map(\.documentKey), step.keys)
            XCTAssertEqual(
                stack.entries.enumerated().map { idx, entry in
                    idx == stack.cursor ? liveOffset.value : entry.anchor.offsetPx
                },
                step.offsets
            )
        }
    }

    func testDirtyGuardDeferredForwardTruncationAndSelfLinks() async throws {
        let anchorBox = MutableBox(IOSScrollAnchor.origin)
        let dirtyBox = MutableBox(false)
        let promptBox = MutableBox(IOSDirtyPromptDecision.cancel)
        let saveBox = MutableBox(false)
        let targetCalls = MutableBox(0)

        let stack = IOSDocumentNavStack(
            guardPolicy: IOSNavigationGuard(
                isDirty: { dirtyBox.value },
                prompt: { promptBox.value },
                save: { saveBox.value },
                capture: { anchorBox.value }
            )
        )

        let emptyBack = try await stack.goBack()
        let emptyForward = try await stack.goForward()
        XCTAssertFalse(emptyBack)
        XCTAssertFalse(emptyForward)

        _ = try await stack.openRoot(makeDoc("A"))
        anchorBox.value = IOSScrollAnchor(blockIndex: 2, offsetPx: 120)
        _ = try await stack.navigateNested(makeDoc("B"))
        anchorBox.value = IOSScrollAnchor(blockIndex: 4, offsetPx: 480)
        _ = try await stack.goBack()
        XCTAssertEqual(stack.current?.anchor, IOSScrollAnchor(blockIndex: 2, offsetPx: 120))
        XCTAssertTrue(stack.canGoForward)

        // Cancel preserves forward branch
        dirtyBox.value = true
        promptBox.value = .cancel
        let canceled = try await stack.navigateNested {
            targetCalls.value += 1
            return self.makeDoc("C")
        }
        XCTAssertFalse(canceled)
        XCTAssertEqual(targetCalls.value, 0)
        XCTAssertEqual(stack.entries.map(\.documentKey), ["A", "B"])

        // Failed save never invokes loader and preserves forward branch
        promptBox.value = .save
        saveBox.value = false
        let failedSave = try await stack.navigateNested {
            targetCalls.value += 1
            return self.makeDoc("C")
        }
        XCTAssertFalse(failedSave)
        XCTAssertEqual(targetCalls.value, 0)
        XCTAssertTrue(stack.canGoForward)

        // Successful save commits and truncates forward branch only after C succeeds
        saveBox.value = true
        let committed = try await stack.navigateNested {
            targetCalls.value += 1
            return self.makeDoc("C")
        }
        XCTAssertTrue(committed)
        XCTAssertEqual(targetCalls.value, 1)
        XCTAssertEqual(stack.entries.map(\.documentKey), ["A", "C"])
        XCTAssertFalse(stack.canGoForward)

        // Self-link creates fresh visitId
        dirtyBox.value = false
        let visit1 = stack.current?.visitId
        _ = try await stack.navigateNested(makeDoc("C"))
        XCTAssertNotEqual(visit1, stack.current?.visitId)

        let closed = try await stack.closeReader()
        XCTAssertTrue(closed)
        XCTAssertEqual(stack.cursor, -1)
    }

    func testSnapshotCacheEightVersionsSixteenMiBAndMemoryWarningEviction() {
        let cache = IOSSnapshotCache<Int>()
        for i in 0..<8 {
            XCTAssertTrue(cache.put("k\(i)", value: i, bytes: 128, documentKey: "doc\(i)"))
        }
        XCTAssertEqual(cache.get("k0"), 0) // Promote k0
        XCTAssertTrue(cache.put("k8", value: 8, bytes: 128, documentKey: "doc8"))
        XCTAssertEqual(cache.count, 8)
        XCTAssertNil(cache.get("k1")) // k1 evicted as LRU
        XCTAssertEqual(cache.get("k0"), 0)

        XCTAssertTrue(cache.put("exact", value: 42, bytes: 16 * 1024 * 1024))
        XCTAssertEqual(cache.count, 1)
        XCTAssertFalse(cache.put("tooBig", value: 43, bytes: 16 * 1024 * 1024 + 1))

        let key1 = IOSSnapshotCache<Int>.snapshotKey(for: makeDoc("A", access: .read, grantRef: "g1"))
        let key2 = IOSSnapshotCache<Int>.snapshotKey(for: makeDoc("A", access: .write, grantRef: "g1"))
        let key3 = IOSSnapshotCache<Int>.snapshotKey(for: makeDoc("A", access: .read, grantRef: "g2"))
        XCTAssertNotEqual(key1, key2)
        XCTAssertNotEqual(key1, key3)

        cache.onMemoryWarning()
        XCTAssertEqual(cache.count, 0)
        XCTAssertEqual(cache.totalBytes, 0)
    }

    func testPerSceneIsolationKeepsNavStacksCachesAndOffsetsCompletelySeparate() async throws {
        let sceneA = IOSReaderSceneSession()
        let sceneB = IOSReaderSceneSession()
        XCTAssertNotEqual(sceneA.sceneID, sceneB.sceneID)

        _ = try await sceneA.navStack.openRoot(makeDoc("A1"))
        sceneA.updateScrollAnchor(IOSScrollAnchor(blockIndex: 3, offsetPx: 220))
        _ = try await sceneA.navStack.navigateNested(makeDoc("A2"))

        _ = try await sceneB.navStack.openRoot(makeDoc("B1"))
        sceneB.updateScrollAnchor(IOSScrollAnchor(blockIndex: 1, offsetPx: 40))

        let loadA = MarkdownLoadResult(
            handle: MobileDocumentHandle(identifier: "a1", displayName: "A1.md", origin: .documentPicker, access: .readOnly),
            metadata: MobileFileMetadata(displayName: "A1.md", byteCount: 8),
            source: "# SceneA",
            encoding: .utf8,
            lineEnding: .lf,
            loadedAt: Date()
        )
        let snapA = IOSCachedSceneSnapshot(loadResult: loadA, renderedBlocks: [], contentSHA256: "revA")
        sceneA.snapshotCache.put("a1", value: snapA, bytes: snapA.accountedBytes)
        sceneB.snapshotCache.put("b1", value: snapA, bytes: snapA.accountedBytes)

        // Memory warning in Scene A must NOT touch Scene B or lose Scene A's nav offsets
        sceneA.handleMemoryWarning()
        XCTAssertEqual(sceneA.snapshotCache.count, 0)
        XCTAssertEqual(sceneB.snapshotCache.count, 1)
        XCTAssertEqual(sceneA.navStack.entries.count, 2)
        XCTAssertEqual(sceneA.navStack.entries[0].anchor.offsetPx, 220)
        XCTAssertEqual(sceneB.navStack.entries.map(\.documentKey), ["B1"])
    }

    func testFolderGrantVerificationRequiresDigestMatchAndBlocksSymlinkEscapes() throws {
        let tempRoot = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let outsideDir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let decoyDir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: tempRoot.appendingPathComponent("sub"), withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: outsideDir, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: decoyDir, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: tempRoot)
            try? FileManager.default.removeItem(at: outsideDir)
            try? FileManager.default.removeItem(at: decoyDir)
        }

        let rootSource = Data("# Real Root\n\n[child](sub/child.md)".utf8)
        let rootURL = tempRoot.appendingPathComponent("note.md")
        let childURL = tempRoot.appendingPathComponent("sub/child.md")
        let decoyURL = decoyDir.appendingPathComponent("note.md")
        let secretURL = outsideDir.appendingPathComponent("secret.md")
        let symlinkURL = tempRoot.appendingPathComponent("escape.md")

        try rootSource.write(to: rootURL)
        try Data("# Child".utf8).write(to: childURL)
        try Data("# Different content same filename".utf8).write(to: decoyURL)
        try Data("# Secret".utf8).write(to: secretURL)
        try FileManager.default.createSymbolicLink(at: symlinkURL, withDestinationURL: secretURL)

        let identity = IOSSourceFileIdentity(
            url: rootURL,
            displayName: "note.md",
            byteCount: rootSource.count,
            contentSHA256: IOSSaveCopyFilenamePolicy.sha256Hex(rootSource)
        )
        let resolver = IOSFolderGrantResolver()

        // Decoy folder with same filename but different digest MUST be rejected
        if case .verified = resolver.verifySource(identity, inFolder: decoyDir, isSecurityScoped: false) {
            XCTFail("Decoy folder must be rejected when digest does not match")
        }

        // Verified folder resolves sub/child.md and ../note.md, blocks symlink and escape
        guard case .verified(let grant) = resolver.verifySource(identity, inFolder: tempRoot, isSecurityScoped: false) else {
            XCTFail("Expected verified folder grant")
            return
        }
        XCTAssertEqual(grant.sourceBreadcrumbs, ["note.md"])

        if case .resolved(let url, let breadcrumbs) = resolver.resolveRelativeMarkdown(grant: grant, currentBreadcrumbs: ["note.md"], relativeParts: ["sub", "child.md"]) {
            XCTAssertEqual(url.lastPathComponent, "child.md")
            XCTAssertEqual(breadcrumbs, ["sub", "child.md"])
        } else {
            XCTFail("Expected sub/child.md to resolve")
        }

        if case .resolved(let parentURL, _) = resolver.resolveRelativeMarkdown(grant: grant, currentBreadcrumbs: ["sub", "child.md"], relativeParts: ["..", "note.md"]) {
            XCTAssertEqual(parentURL.lastPathComponent, "note.md")
        } else {
            XCTFail("Expected ../note.md to resolve within grant")
        }

        if case .resolved = resolver.resolveRelativeMarkdown(grant: grant, currentBreadcrumbs: ["note.md"], relativeParts: ["escape.md"]) {
            XCTFail("Symlink target must be blocked")
        }
        if case .resolved = resolver.resolveRelativeMarkdown(grant: grant, currentBreadcrumbs: ["note.md"], relativeParts: ["..", "secret.md"]) {
            XCTFail("Parent escape outside granted folder must be blocked")
        }
    }

    func testCleanSubtitlePreservesReadOnlyWithoutSubtitleHeuristicsAndNoNetDebugText() throws {
        let engine = IOSReaderScreenEngine()
        let source = "# Title\n\nNeedle text"
        let roDoc = MarkdownLoadResult(
            handle: MobileDocumentHandle(identifier: "ro", displayName: "ro.md", origin: .documentPicker, access: .readOnly),
            metadata: MobileFileMetadata(displayName: "ro.md", byteCount: source.utf8.count),
            source: source,
            encoding: .utf8,
            lineEnding: .lf,
            loadedAt: Date()
        )
        let blocks = MarkdownNativeRenderer().render(document: MarkdownParserAdapter().parse(source), source: source)
        let ready = engine.readyState(loadResult: roDoc, renderedBlocks: blocks)

        // Subtitle must be clean (no byte counts, no Net 0)
        XCTAssertNil(ready.subtitle)
        XCTAssertEqual(ready.readerState, .readOnly)
        XCTAssertEqual(ready.access, .readOnly)

        // Even with localized or nil subtitle, clearing search preserves .readOnly
        let localizedRO = IOSReaderScreenState(
            readerState: .readOnly,
            title: ready.title,
            subtitle: "Nur Lesen",
            access: .readOnly,
            renderedBlocks: blocks,
            isSearchAvailable: true
        )
        let searching = engine.searchingState(from: localizedRO, query: "Needle")
        XCTAssertEqual(engine.clearSearch(from: searching).readerState, .readOnly)
        if case .closeSearch(let closed) = IOSReaderNavigationEngine().backAction(for: IOSReaderNavigationContext(state: searching)) {
            XCTAssertEqual(closed.readerState, .readOnly)
        } else {
            XCTFail("Expected closeSearch")
        }

        // Verify host view source removed raw "· Net " debug string and has no desktop Pin/tier chrome
        let hostViewURL = Self.repoRoot.appendingPathComponent("ios/App/MobileReaderHostView.swift")
        let hostViewSource = try String(contentsOf: hostViewURL, encoding: .utf8)
        XCTAssertFalse(hostViewSource.contains("· Net "))
        XCTAssertFalse(hostViewSource.contains("Runtime Posture"))
        XCTAssertFalse(hostViewSource.contains("fastmd.reader.networkCount"))
    }

    func testRelativeMarkdownLinksRemainTappableDuringActiveSearchHighlights() {
        let source = "Read the [nested guide](./guide.md) right now."
        let parsed = MarkdownParserAdapter().parse(source)
        let blocks = MarkdownNativeRenderer().render(document: parsed, source: source)
        let paragraph = blocks[0]

        let linkRun = paragraph.inlineRuns.first { $0.linkDecision?.normalizedURLString == "./guide.md" }
        XCTAssertNotNil(linkRun)
        XCTAssertEqual(linkRun?.linkDecision?.kind, .allowed)

        // Search query overlaps directly inside the link label ("guide")
        let searchState = IOSReaderSearchEngine().search(query: "guide", in: blocks)
        let blockRanges = searchState.matches.filter { $0.blockID == paragraph.id }.map(\.range)
        XCTAssertEqual(blockRanges.count, 1)

        let segments = IOSInlineHighlightPlanner.segments(runs: paragraph.inlineRuns, searchRanges: blockRanges)
        let highlightedLink = segments.first { $0.isSearchMatch && $0.text == "guide" }
        XCTAssertNotNil(highlightedLink)
        XCTAssertEqual(highlightedLink?.linkDecision?.normalizedURLString, "./guide.md")
        XCTAssertEqual(highlightedLink?.linkDecision?.kind, .allowed)

        // Unhighlighted part of the link ("nested ") also remains linked
        let unhighlightedLink = segments.first { !$0.isSearchMatch && $0.text == "nested " }
        XCTAssertEqual(unhighlightedLink?.linkDecision?.normalizedURLString, "./guide.md")

        // Verify relative link security vectors match links.ts
        for blocked in [
            "foo.exe", "/foo.md", "//a.md", "a%2fb.md", "%252e%252e/a.md",
            "%2e./a.md", "a%5cb.md", "a.md?x", "https://u:p@host", "file:a.md",
            "NUL.md", "a//b.md", "%ff.md"
        ] {
            XCTAssertEqual(IOSReaderLinkClassifier.classify(blocked), .blocked, "Expected blocked for \(blocked)")
        }
        if case .nestedMarkdown(_, let parts, let fragment) = IOSReaderLinkClassifier.classify("../foo%20bar.md#here") {
            XCTAssertEqual(parts, ["..", "foo bar.md"])
            XCTAssertEqual(fragment, "here")
        } else {
            XCTFail("Expected nestedMarkdown")
        }
    }

    func testSaveCopyFilenamePolicyTicketsAndTempFileCleanup() throws {
        XCTAssertEqual(IOSSaveCopyFilenamePolicy.normalizeFilename(displayName: "dir/report.md"), "report.html")
        XCTAssertEqual(IOSSaveCopyFilenamePolicy.normalizeFilename(displayName: "CON.md"), "document.html")
        XCTAssertEqual(IOSSaveCopyFilenamePolicy.normalizeFilename(displayName: "  ... "), "document.html")
        XCTAssertEqual(IOSSaveCopyFilenamePolicy.normalizeFilename(displayName: "sa\u{202E}fe.md"), "safe.html")

        let longCJK = String(repeating: "中", count: 60) + ".md"
        let normalized = IOSSaveCopyFilenamePolicy.normalizeFilename(displayName: longCJK)
        XCTAssertTrue(normalized.hasSuffix(".html"))
        let stem = String(normalized.dropLast(".html".count))
        XCTAssertLessThanOrEqual(stem.utf8.count, 100)

        var clock = Date(timeIntervalSince1970: 1_700_000_000)
        let store = IOSSaveCopyTicketStore(now: { clock })
        let html = IOSNeutralCopyHtmlRenderer.renderDocumentHTML(title: "Doc", markdownSource: "<script>bad()</script>")
        let htmlText = try XCTUnwrap(String(data: html, encoding: .utf8))
        XCTAssertFalse(htmlText.contains("<script>"))
        XCTAssertTrue(htmlText.contains("default-src 'none'"))

        guard case .valid(let ticket) = store.stage(displayName: "Doc.md", data: html, documentKey: "docA", revision: "rev1") else {
            XCTFail("Expected valid ticket")
            return
        }
        XCTAssertEqual(ticket.suggestedName, "Doc.html")
        XCTAssertEqual(ticket.mediaType, "text/html")

        // Revision mismatch rejected
        if case .valid = store.consume(ticketId: ticket.ticketId, activeDocumentKey: "docA", activeRevision: "rev2") {
            XCTFail("Stale revision must be rejected")
        }

        // Single-use + temp file creation & cleanup
        guard case .valid(let ticket2) = store.stage(displayName: "Doc.md", data: html, documentKey: "docA", revision: "rev1"),
              case .valid(let consumed) = store.consume(ticketId: ticket2.ticketId, activeDocumentKey: "docA", activeRevision: "rev1") else {
            XCTFail("Expected valid consume")
            return
        }
        if case .valid = store.consume(ticketId: ticket2.ticketId, activeDocumentKey: "docA", activeRevision: "rev1") {
            XCTFail("Reused ticket must be rejected")
        }

        let tempFile = try IOSSaveCopyTempFile(ticket: consumed)
        XCTAssertTrue(FileManager.default.fileExists(atPath: tempFile.fileURL.path))
        tempFile.cleanup()
        XCTAssertFalse(FileManager.default.fileExists(atPath: tempFile.fileURL.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: tempFile.jobDirectoryURL.path))

        // Expiry after 60s
        guard case .valid(let ticket3) = store.stage(displayName: "Doc.md", data: html, documentKey: "docA", revision: "rev1") else {
            XCTFail("Expected valid ticket3")
            return
        }
        clock = clock.addingTimeInterval(61)
        if case .valid = store.consume(ticketId: ticket3.ticketId, activeDocumentKey: "docA", activeRevision: "rev1") {
            XCTFail("Expired ticket must be rejected")
        }

        // Source overwrite guard
        XCTAssertTrue(IOSSaveCopyFilenamePolicy.isSameTargetAsSource(
            destinationURL: URL(fileURLWithPath: "/tmp/a.md"),
            sourceURL: URL(fileURLWithPath: "/tmp/a.md")
        ))
        XCTAssertFalse(IOSSaveCopyFilenamePolicy.isSameTargetAsSource(
            destinationURL: URL(fileURLWithPath: "/tmp/a.html"),
            sourceURL: URL(fileURLWithPath: "/tmp/a.md")
        ))

        // Saved location formatter & PDF staging ticket
        XCTAssertEqual(
            IOSSaveCopyFilenamePolicy.formatSavedLocation(
                destinationURL: URL(fileURLWithPath: "/var/mobile/Documents/guide.pdf"),
                fallbackName: "guide.pdf"
            ),
            "Documents/guide.pdf"
        )
        let scene = IOSReaderSceneSession()
        let pdfBytes = Data("%PDF-1.4\n%%EOF\n".utf8)
        guard case .valid(let pdfTicket) = scene.stagePdfSaveCopy(
            displayName: "guide.md",
            markdownSource: "# Guide",
            pdfData: pdfBytes
        ) else {
            XCTFail("Expected valid PDF ticket")
            return
        }
        XCTAssertEqual(pdfTicket.suggestedName, "guide.pdf")
        XCTAssertEqual(pdfTicket.mediaType, "application/pdf")
    }
}
