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
func previewPanelTopChromeDragRegionTracksTheToolbarBand() {
    let windowSize = NSSize(width: 960, height: 720)
    let region = PreviewPanelController.topChromeDragRegion(windowSize: windowSize)

    #expect(region.origin.x == 0)
    #expect(region.origin.y == 662)
    #expect(region.width == 960)
    #expect(region.height == 58)
    #expect(
        PreviewPanelController.isPointInTopChromeDragRegion(
            NSPoint(x: 120, y: 710),
            windowSize: windowSize
        )
    )
    #expect(
        !PreviewPanelController.isPointInTopChromeDragRegion(
            NSPoint(x: 120, y: 650),
            windowSize: windowSize
        )
    )
}

@Test
func previewPanelTopChromeDragRegionClampsForShortWindows() {
    let windowSize = NSSize(width: 320, height: 40)
    let region = PreviewPanelController.topChromeDragRegion(windowSize: windowSize)

    #expect(region.origin.y == 0)
    #expect(region.height == 40)
    #expect(
        PreviewPanelController.isPointInTopChromeDragRegion(
            NSPoint(x: 10, y: 5),
            windowSize: windowSize
        )
    )
}

@Test
func previewPanelTopChromeDragRegionExcludesManualPinControl() {
    let windowSize = NSSize(width: 960, height: 720)
    let pinFrame = NSRect(x: 920, y: 682, width: 24, height: 24)
    let expandedPinHitFrame = pinFrame.insetBy(dx: -6, dy: -6)

    #expect(
        PreviewPanelController.isPointInTopChromeDragRegion(
            NSPoint(x: 120, y: 710),
            windowSize: windowSize,
            excludedControlFrames: [expandedPinHitFrame]
        )
    )
    #expect(
        !PreviewPanelController.isPointInTopChromeDragRegion(
            NSPoint(x: 932, y: 694),
            windowSize: windowSize,
            excludedControlFrames: [expandedPinHitFrame]
        )
    )
}
