import FastMDMobileCore
import Foundation
import XCTest
@testable import FastMDMobileHistory

final class HistoryStoreTests: XCTestCase {
    func testHistoryWritesOnlyOnExplicitOpenAndNotOnPassiveSelection() throws {
        let dir = try makeTempDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }

        let persistence = HistoryPersistence(directoryURL: dir)
        let store = HistoryStore(persistence: persistence)

        XCTAssertTrue(store.isPanelCollapsed)
        XCTAssertFalse(store.isSemanticRecallEnabled)
        XCTAssertEqual(store.semanticRecallProvider.recallCandidates(for: "anything", limit: 5), [])

        // Passive selection & passive preview must NOT write history or touch disk.
        store.handlePassiveSelectionChanged(documentIDs: ["doc-1", "doc-2"])
        let passiveSelection = store.recordOpen(HistoryOpenRequest(
            displayName: "passive.md",
            sourcePath: "/Users/example/Documents/passive.md",
            bodyText: "passive selection content",
            trigger: .passiveSelection
        ))
        let passivePreview = store.recordOpen(HistoryOpenRequest(
            displayName: "preview.md",
            sourcePath: "/Users/example/Documents/preview.md",
            bodyText: "passive preview content",
            trigger: .passivePreview
        ))

        XCTAssertFalse(passiveSelection)
        XCTAssertFalse(passivePreview)
        XCTAssertTrue(store.entries.isEmpty)
        XCTAssertFalse(persistence.historyFileExists())
        XCTAssertFalse(persistence.searchIndexFileExists())

        // Explicit open records entry, builds offline index, and persists both files.
        let explicit = store.recordOpen(HistoryOpenRequest(
            displayName: "notes.md",
            sourcePath: "/Users/example/Documents/notes.md",
            title: "Architecture Notes",
            bodyText: "Trie prefix search with BM25 ranking offline.",
            via: .picker,
            trigger: .explicitOpen
        ))
        XCTAssertTrue(explicit)
        XCTAssertEqual(store.entries.count, 1)
        XCTAssertTrue(persistence.historyFileExists())
        XCTAssertTrue(persistence.searchIndexFileExists())

        // Reloading from disk preserves entries and search index.
        let reloaded = HistoryStore(persistence: persistence)
        XCTAssertEqual(reloaded.entries.count, 1)
        XCTAssertEqual(reloaded.entries.first?.displayName, "notes.md")
        XCTAssertEqual(reloaded.entries.first?.redactedPath, "~/notes.md")
        XCTAssertEqual(reloaded.search("bm25", limit: 5).map(\.entry.displayName), ["notes.md"])
    }

    func testClearRemovesBothHistoryAndSearchIndexFilesFromDisk() throws {
        let dir = try makeTempDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }

        let persistence = HistoryPersistence(directoryURL: dir)
        let store = HistoryStore(persistence: persistence)
        store.recordOpen(HistoryOpenRequest(
            displayName: "spec.md",
            sourcePath: "/Users/example/Docs/spec.md",
            title: "Mallard Spec",
            bodyText: "Hypergraph and Petri net semantics.",
            trigger: .explicitOpen
        ))

        XCTAssertTrue(FileManager.default.fileExists(atPath: persistence.historyFileURL.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: persistence.searchIndexFileURL.path))

        try store.clear()

        XCTAssertTrue(store.entries.isEmpty)
        XCTAssertEqual(store.search("hypergraph", limit: 5), [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: persistence.historyFileURL.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: persistence.searchIndexFileURL.path))
    }

    func testMissingFileStateIsFlaggedWithoutCrashingWhenSourceDeleted() throws {
        let dir = try makeTempDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }

        let docURL = dir.appendingPathComponent("ephemeral.md")
        try Data("# Ephemeral\n\nLocal offline document.".utf8).write(to: docURL)

        let persistence = HistoryPersistence(directoryURL: dir.appendingPathComponent("appdata", isDirectory: true))
        let store = HistoryStore(persistence: persistence)

        let loadResult = try IOSDocumentFileIO().loadDocument(at: docURL, origin: .documentPicker, access: .readOnly)
        XCTAssertTrue(store.recordOpen(HistoryOpenRequest(
            loadResult: loadResult,
            sourceURL: docURL,
            via: .picker,
            trigger: .explicitOpen
        )))
        XCTAssertEqual(store.entries.first?.missing, false)

        // Delete the underlying file on disk.
        try FileManager.default.removeItem(at: docURL)

        let refreshed = store.refreshAvailability()
        XCTAssertEqual(refreshed.count, 1)
        XCTAssertEqual(refreshed.first?.missing, true)

        // Reloading into a fresh store instance also reconciles missing = true without crashing.
        let reloaded = HistoryStore(persistence: persistence)
        XCTAssertEqual(reloaded.entries.count, 1)
        XCTAssertEqual(reloaded.entries.first?.missing, true)

        // Searching and wire ledger export remain safe and reflect missing = true.
        let searchHits = reloaded.search("ephemeral", limit: 5)
        XCTAssertEqual(searchHits.first?.entry.missing, true)

        let ledger = reloaded.wireLedger()
        let encoded = try WireFormatCodec.encode(ledger, kind: .recentLedger)
        XCTAssertTrue(WireFormatCodec.validateJSON(encoded, kind: .recentLedger).ok)

        try reloaded.clear()
        let afterClear = HistoryStore(persistence: persistence)
        XCTAssertTrue(afterClear.entries.isEmpty)
        XCTAssertFalse(persistence.historyFileExists())
        XCTAssertFalse(persistence.searchIndexFileExists())
    }

    func testPathRedactionAndDiagnosticsContainNoRawPersonalPathsOrPrivateIPs() throws {
        XCTAssertEqual(PathRedactor.redact("/Users/example/Private/secret.md"), "~/secret.md")
        XCTAssertEqual(PathRedactor.redact("file:///Users/example/Private/url.md"), "~/url.md")
        XCTAssertEqual(PathRedactor.redact("/home/tester/notes/todo.md"), "~/todo.md")
        XCTAssertEqual(PathRedactor.redact("C:\\Users\\alice\\Docs\\plan.md"), "~/plan.md")
        XCTAssertEqual(PathRedactor.redact("notes/relative.md"), "notes/relative.md")

        let opaque = HistoryEntry.opaqueIdentifier(for: "/Users/example/Private/secret.md")
        XCTAssertTrue(opaque.hasPrefix("hist:"))
        XCTAssertFalse(opaque.contains("example"))
        XCTAssertFalse(opaque.contains("secret"))

        let sampleIP = ["192", "168", "100", "42"].joined(separator: ".")
        let scrubbed = PathRedactor.redactMessage(
            "Failed reading /Users/example/Secrets/key.md from host \(sampleIP)"
        )
        XCTAssertFalse(scrubbed.contains("/" + "Users/"))
        XCTAssertFalse(scrubbed.contains(sampleIP))
        XCTAssertTrue(scrubbed.contains("~/key.md"))
        XCTAssertTrue(scrubbed.contains("[redacted-ip]"))

        let dir = try makeTempDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }

        let store = HistoryStore(persistence: HistoryPersistence(directoryURL: dir))
        store.recordOpen(HistoryOpenRequest(
            displayName: "private.md",
            sourcePath: "/Users/example/Desktop/private.md",
            bodyText: "Confidential content",
            trigger: .explicitOpen
        ))

        let report = store.diagnostics()
        let reportData = try JSONEncoder().encode(report)
        let jsonText = try XCTUnwrap(String(data: reportData, encoding: .utf8))

        XCTAssertFalse(jsonText.contains("/Users/"))
        XCTAssertFalse(jsonText.contains("/home/"))
        XCTAssertFalse(jsonText.contains("C:\\Users\\"))
        XCTAssertFalse(report.semanticRecallEnabled)
        XCTAssertEqual(report.redactedPaths, ["~/private.md"])
    }

    func testZenReaderChromeDefaultsCollapsedAndMonochrome() {
        let chrome = ZenReaderChromeConfiguration.phase2Quiet
        XCTAssertTrue(chrome.keepsHistoryFoldedByDefault)
        XCTAssertEqual(chrome.defaultHistoryPresentation, .collapsed)

        let light = ZenReaderPaletteTokens.palette(for: .light)
        let dark = ZenReaderPaletteTokens.palette(for: .dark)
        XCTAssertEqual(light.backgroundWhite, 1.0)
        XCTAssertEqual(dark.backgroundWhite, 0.0)
        XCTAssertEqual(ZenReaderChromeDensity.phone.historyPaneWidth, nil)
        XCTAssertEqual(ZenReaderChromeDensity.wide.historyPaneWidth, 300)
    }

    private func makeTempDirectory() throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("fastmd-history-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }
}
