import Foundation
import XCTest
@testable import FastMDMobileCore

final class ReaderAndEditorTests: XCTestCase {
    func testReaderScreenEngineStatesSearchAndOffMainActor() async {
        let engine = IOSReaderScreenEngine()
        let empty = engine.emptyState(recentDocuments: [IOSRecentDocumentSummary(identifier: "id-1", displayName: "/path/to/note.md")])
        XCTAssertTrue(empty.isEmpty)
        XCTAssertEqual(empty.recentDocuments.first?.displayName, "note.md")
        XCTAssertTrue(engine.lazyRenderingPolicy.satisfiesStageOneLazyBlockRendering)

        let source = "# Title\n\nAlpha needle and Needle again."
        let roHandle = MobileDocumentHandle(identifier: "id:ro", displayName: "ro.md", origin: .shareText, access: .readOnly)
        let roDoc = MarkdownLoadResult(handle: roHandle, metadata: MobileFileMetadata(displayName: "ro.md", byteCount: source.utf8.count), source: source, encoding: .utf8, lineEnding: .lf, loadedAt: Date())

        let states = await engine.renderLoadedDocumentStates(roDoc, selectedFontTier: .large, themeScheme: .dark)
        XCTAssertEqual(states.map(\.readerState), [.loading, .rendering, .readOnly])
        let ready = states.last!
        XCTAssertEqual(ready.themeScheme, .dark)
        XCTAssertTrue(ready.isSearchAvailable)

        let offRender = await engine.renderDocumentOffMainActor(roDoc)
        XCTAssertTrue(offRender.execution.stayedOffMainThread)

        let searching = engine.searchingState(from: ready, query: "needle")
        XCTAssertEqual(searching.searchState?.resultCount, 2)
        XCTAssertEqual(searching.searchState?.resultSummary, "1 of 2")
        let next = engine.nextSearchMatch(from: searching)
        XCTAssertEqual(next.searchState?.resultSummary, "2 of 2")
        let prev = engine.previousSearchMatch(from: next)
        XCTAssertEqual(prev.searchState?.resultSummary, "1 of 2")
        let cleared = engine.clearSearch(from: next)
        XCTAssertEqual(cleared.readerState, .readOnly)

        let offSearch = await engine.searchingStateOffMainActor(from: ready, query: "Alpha")
        XCTAssertTrue(offSearch.execution.stayedOffMainThread)
        XCTAssertEqual(offSearch.value.searchState?.resultCount, 1)
    }

    func testDisplayNamePolicyNavigationAndRestoration() {
        let policy = IOSDisplayNamePolicy(maximumCharacterCount: 24)
        XCTAssertEqual(policy.displayName(for: nil), "Untitled Markdown")
        XCTAssertEqual(policy.displayName(for: "/a/b/hello\nworld.md"), "hello world.md")
        let truncated = policy.displayName(for: String(repeating: "a", count: 40) + ".md")
        XCTAssertLessThanOrEqual(truncated.count, 24)
        XCTAssertTrue(truncated.hasSuffix(".md"))

        let engine = IOSReaderScreenEngine()
        let load = makeLoadResult(source: "# Doc\n\nBody")
        let ready = engine.readyState(loadResult: load, renderedBlocks: [])
        let nav = IOSReaderNavigationEngine()
        let searchState = engine.searchingState(from: ready, query: "Doc")
        if case .closeSearch(let closed) = nav.backAction(for: IOSReaderNavigationContext(state: searchState)) {
            XCTAssertFalse(closed.isSearchVisible)
        } else { XCTFail("Expected closeSearch") }

        let editor = IOSSourceEditorEngine()
        let dirtyCtx = editor.updateSource(in: editor.beginFullSourceEditing(loadResult: load, from: ready), currentSource: "# Edited")
        if case .requestDiscardConfirmation(.source) = nav.backAction(for: dirtyCtx) {} else { XCTFail("Expected discard confirmation") }

        let snap = IOSReaderRuntimeRestorationCoordinator().capture(state: dirtyCtx.state, activeDocument: load, scrollPosition: IOSReaderScrollPosition(anchorBlockID: nil, yOffsetWithinBlock: 12), editSession: dirtyCtx.editSession)
        XCTAssertEqual(snap.dirtyEditBuffer, "# Edited")
        XCTAssertFalse(snap.storesDocumentContentPersistently)
    }

    func testSourceEditorBlockEditorDirtyDraftAndSaveErrors() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let url = dir.appendingPathComponent("note.md")
        let source = "# First\n\nSecond block\n\nThird block"
        try source.data(using: .utf8)?.write(to: url)
        let load = makeLoadResult(source: source)
        let engine = IOSReaderScreenEngine()
        let blocks = MarkdownNativeRenderer().render(document: MarkdownParserAdapter().parse(source), source: source)
        let ready = engine.readyState(loadResult: load, renderedBlocks: blocks)
        let editor = IOSSourceEditorEngine()

        // Runtime surface selection
        let runtime = IOSSourceEditorRuntimePolicy()
        XCTAssertEqual(runtime.surface(for: IOSSourceEditorRuntimeProfile(sourceUTF8ByteCount: 100)), .swiftUITextEditor)
        XCTAssertEqual(runtime.surface(for: IOSSourceEditorRuntimeProfile(sourceUTF8ByteCount: 2_000_000)), .uiKitTextKitTextView)

        // Block edit
        let blockCtx = try editor.beginBlockSourceEditing(loadResult: load, block: blocks[1], from: ready)
        let updatedBlock = editor.updateBlockSource(in: blockCtx, currentSource: "Updated block")
        let applied = try editor.applyBlockEdit(from: updatedBlock, to: load)
        XCTAssertEqual(applied.source, "# First\n\nUpdated block\n\nThird block")

        // Stale range fails closed
        let staleLoad = makeLoadResult(source: "# Changed\n\nDifferent\n\nThird block")
        XCTAssertThrowsError(try editor.applyBlockEdit(from: updatedBlock, to: staleLoad)) { err in
            XCTAssertEqual(err as? IOSBlockSourceEditError, .sourceRangeMismatch)
        }

        // Full save success + external mutation conflict
        let fullCtx = editor.updateSource(in: editor.beginFullSourceEditing(loadResult: load, from: ready), currentSource: "# Saved")
        let saved = editor.saveFullSourceEdit(from: fullCtx, activeDocument: load, destinationURL: url)
        XCTAssertNil(saved.error)
        XCTAssertEqual(saved.saveResult?.savedSource, "# Saved")

        let dirtyFull = editor.updateSource(in: editor.beginFullSourceEditing(loadResult: load, from: ready), currentSource: "# Conflict")
        let conflict = editor.saveFullSourceEdit(from: dirtyFull, activeDocument: load, destinationURL: url)
        XCTAssertEqual(conflict.error, .externalMutation(retainedDirtyBuffer: "# Conflict"))

        // Dirty draft store
        let suiteName = "FastMD.Draft.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let draftStore = IOSDirtyEditDraftStore()
        let now = Date(timeIntervalSince1970: 1_777_800_000)
        if case .stored(let draft) = draftStore.captureForBackground(activeDocument: load, editSession: dirtyFull.editSession, now: now, defaults: defaults) {
            XCTAssertEqual(draft.currentSource, "# Conflict")
        } else { XCTFail("Expected stored draft") }
        XCTAssertNil(draftStore.load(now: now.addingTimeInterval(7 * 3600), defaults: defaults))
    }

    func testAccessibilityPolicyAndDiagnosticsRedaction() {
        let a11y = IOSReaderAccessibilityPolicy()
        let audit = a11y.audit(for: IOSReaderScreenState(readerState: .editingSource, title: "a.md", editSession: IOSReaderEditSession(mode: .source, originalSource: "a", currentSource: "b")))
        XCTAssertTrue(audit.hasLabelsForAllIconOnlyControls)
        XCTAssertTrue(audit.voiceOverOrderMatchesVisualOrder)
        XCTAssertTrue(audit.hasAccessibleDirtyEditAlert)
        XCTAssertTrue(a11y.dynamicTypeAudit().validatesAllFourTiers)
        XCTAssertTrue(a11y.dynamicTypeAudit().allMetricsComposeWithDynamicType)

        let snap = IOSDiagnosticsBuilder().snapshot(parseMilliseconds: 1.2, renderMilliseconds: 2.3, searchMilliseconds: nil, saveMilliseconds: nil, byteCount: 512, lastErrorCode: .permissionLost)
        XCTAssertTrue(snap.isRedactedForLocalExport)
        XCTAssertEqual(snap.fileSizeBucket, .small)
        XCTAssertEqual(snap.lastErrorCategory, .permission)
    }

    private func makeLoadResult(source: String, access: MobileDocumentAccess = .readWrite) -> MarkdownLoadResult {
        MarkdownLoadResult(
            handle: MobileDocumentHandle(identifier: "ios:doc:1", displayName: "doc.md", origin: .documentPicker, access: access),
            metadata: MobileFileMetadata(displayName: "doc.md", byteCount: source.utf8.count),
            source: source,
            encoding: .utf8,
            lineEnding: .lf,
            loadedAt: Date()
        )
    }
}
