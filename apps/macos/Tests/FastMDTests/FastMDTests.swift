import Foundation
import AppKit
import Testing
@testable import FastMD

private func makeTempMarkdownURL(
    fileName: String = "preview.md",
    contents: String
) throws -> URL {
    let directory = FileManager.default.temporaryDirectory
        .appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let fileURL = directory.appendingPathComponent(fileName)
    try contents.write(to: fileURL, atomically: true, encoding: .utf8)
    return fileURL
}

@Test
func finderSelectionSnapshotBlocksPreviewTriggersWhileFinderEditsText() {
    let blocked = FinderSelectionSnapshot(
        state: .markdown(url: URL(fileURLWithPath: "/tmp/rename-target.md")),
        finderPid: 42,
        isFinderEditingText: true,
        generation: 1
    )
    let allowed = FinderSelectionSnapshot(
        state: .markdown(url: URL(fileURLWithPath: "/tmp/rename-target.md")),
        finderPid: 42,
        isFinderEditingText: false,
        generation: 2
    )

    #expect(blocked.blocksPreviewTriggers)
    #expect(!allowed.blocksPreviewTriggers)
}

@Test
func finderSelectionRequiresExactlyOneItem() throws {
    #expect(
        FinderSelectionResolver.classify(rawResult: "__FASTMD_SELECTION_COUNT__:0")
            == .ambiguousSelection
    )
    #expect(
        FinderSelectionResolver.classify(rawResult: "__FASTMD_SELECTION_COUNT__:2")
            == .ambiguousSelection
    )
    #expect(FinderSelectionResolver.classify(rawResult: nil) == .unknown)

    let markdownURL = try makeTempMarkdownURL(contents: "# Selected")
    #expect(
        FinderSelectionResolver.classify(rawResult: markdownURL.path)
            == .markdown(url: markdownURL.standardizedFileURL)
    )

    let longExtURL = try makeTempMarkdownURL(fileName: "notes.markdown", contents: "# Long Ext")
    #expect(
        FinderSelectionResolver.classify(rawResult: longExtURL.path)
            == .markdown(url: longExtURL.standardizedFileURL)
    )
}

@Test
func markdownDocumentPolicyRejectsUnsupportedAndInvalidInputs() throws {
    let textURL = try makeTempMarkdownURL(fileName: "preview.txt", contents: "plain")
    #expect(throws: MarkdownDocumentPolicyError.unsupportedExtension) {
        _ = try MarkdownDocumentPolicy.load(fileURL: textURL)
    }

    let directoryURL = FileManager.default.temporaryDirectory
        .appendingPathComponent(UUID().uuidString, isDirectory: true)
        .appendingPathExtension("md")
    try FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
    #expect(throws: MarkdownDocumentPolicyError.notRegularFile) {
        _ = try MarkdownDocumentPolicy.load(fileURL: directoryURL)
    }

    let invalidUTF8URL = try makeTempMarkdownURL(contents: "placeholder")
    try Data([0xff, 0xfe]).write(to: invalidUTF8URL, options: .atomic)
    #expect(throws: MarkdownDocumentPolicyError.invalidUTF8) {
        _ = try MarkdownDocumentPolicy.load(fileURL: invalidUTF8URL)
    }
}

@Test
func markdownDocumentPolicyRejectsOversizedDocuments() throws {
    let fileURL = try makeTempMarkdownURL(contents: "")
    let handle = try FileHandle(forWritingTo: fileURL)
    try handle.truncate(atOffset: UInt64(MarkdownDocumentPolicy.maximumByteCount + 1))
    try handle.close()

    #expect(throws: MarkdownDocumentPolicyError.fileTooLarge(
        actual: MarkdownDocumentPolicy.maximumByteCount + 1,
        maximum: MarkdownDocumentPolicy.maximumByteCount
    )) {
        _ = try MarkdownDocumentPolicy.load(fileURL: fileURL)
    }
}

@Test
func markdownDocumentPolicyPreventsOverwritingExternalChanges() throws {
    let fileURL = try makeTempMarkdownURL(contents: "# Initial")
    let loaded = try MarkdownDocumentPolicy.load(fileURL: fileURL)
    try "# External change with another length".write(to: fileURL, atomically: true, encoding: .utf8)

    #expect(throws: MarkdownDocumentPolicyError.changedOnDisk) {
        _ = try MarkdownDocumentPolicy.save(
            markdown: "# FastMD edit",
            to: fileURL,
            expectedFingerprint: loaded.fingerprint,
            expectedMarkdown: loaded.markdown
        )
    }
}

@Test
@MainActor
func localAssetSchemeHandlerConfinesRequestsToDocumentDirectory() throws {
    let fileURL = try makeTempMarkdownURL(contents: "# Document")
    let handler = LocalAssetSchemeHandler()
    handler.setAllowedDocumentURL(fileURL)

    let allowedURL = URL(string: "fastmd-local://document/image.png")!
    let traversalURL = URL(string: "fastmd-local://document/../secret.txt")!
    #expect(handler.resolvedFileURL(for: allowedURL) == fileURL.deletingLastPathComponent().appendingPathComponent("image.png"))
    #expect(handler.resolvedFileURL(for: traversalURL) == nil)
}

@Test
func previewDocumentLoaderCapturesPreviewMetadata() throws {
    let fileURL = try makeTempMarkdownURL(contents: "# Warmed\n\nBody")
    let snapshot = try PreviewDocumentLoader.load(
        fileURL: fileURL,
        selectedWidthTierIndex: 3,
        backgroundMode: .black
    )

    #expect(snapshot.fileURL.standardizedFileURL == fileURL.standardizedFileURL)
    #expect(snapshot.title == "preview.md")
    #expect(snapshot.markdown == "# Warmed\n\nBody")
    #expect(snapshot.contentBaseURL == fileURL.deletingLastPathComponent())
}

@Test
func previewDocumentCacheDropsSnapshotsAfterTheSourceFileChanges() throws {
    let fileURL = try makeTempMarkdownURL(contents: "# Warmed\n\nBody")
    let cache = PreviewDocumentCache()
    let initialSnapshot = try PreviewDocumentLoader.load(
        fileURL: fileURL,
        selectedWidthTierIndex: 1,
        backgroundMode: .white
    )
    cache.store(initialSnapshot)

    let cachedBeforeChange = cache.snapshot(
        for: fileURL,
        selectedWidthTierIndex: 1,
        backgroundMode: .white
    )
    #expect(cachedBeforeChange?.markdown == "# Warmed\n\nBody")

    try "# Changed\n\nBody\n\nAgain".write(to: fileURL, atomically: true, encoding: .utf8)

    let cachedAfterChange = cache.snapshot(
        for: fileURL,
        selectedWidthTierIndex: 1,
        backgroundMode: .white
    )
    #expect(cachedAfterChange == nil)
}

@Test
@MainActor
func previewPanelHasNoDuplicateNativePinButtonOrPinHidingCSS() {
    let controller = PreviewPanelController(headless: true)
    defer { controller.dispose() }

    func containsButton(in view: NSView?) -> Bool {
        guard let view else { return false }
        if view is NSButton { return true }
        return view.subviews.contains { containsButton(in: $0) }
    }

    #expect(!containsButton(in: controller.panel.contentView))
    #expect(!ShellBridgeScript.startScriptSourceForTesting.contains(".pin-toggle"))
    #expect(controller.panel.level == .normal)
    #expect(!controller.pinned)
}

@Test
func previewPanelCascadeKeepsDistinctReachableTitleStrips() {
    let bounds = NSRect(x: 0, y: 0, width: 1280, height: 800)
    let parent = NSRect(x: 100, y: 200, width: 560, height: 420)
    let child1 = PreviewPanelPlacement.cascadePeerFrame(from: parent, existingFrames: [parent], visibleBounds: bounds)
    let child2 = PreviewPanelPlacement.cascadePeerFrame(from: child1, existingFrames: [parent, child1], visibleBounds: bounds)

    #expect(child1.origin != parent.origin)
    #expect(child2.origin != child1.origin)
    #expect(child2.origin != parent.origin)
    #expect(child1.minX >= bounds.minX + 12 && child1.maxX <= bounds.maxX - 12)
    #expect(child2.minY >= bounds.minY + 12 && child2.maxY <= bounds.maxY - 12)
}
