import Foundation
import Testing
@testable import FastMD

@Suite
struct HostBridgeTests {
    private func makeTempDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("fastmd-host-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func readUTF8(at url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let data = try handle.readToEnd() ?? Data()
        return String(decoding: data, as: UTF8.self)
    }

    @Test
    func webBundleSchemeHandlerConfinesAssetsToBundleDirectory() throws {
        let dir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: dir) }

        let bundleDir = dir.appendingPathComponent("WebBundle", isDirectory: true)
        let assetsDir = bundleDir.appendingPathComponent("assets", isDirectory: true)
        try FileManager.default.createDirectory(at: assetsDir, withIntermediateDirectories: true)

        let entryURL = try #require(URL(string: "fastmd-shell://bundle/index.html"))
        let assetURL = try #require(URL(string: "fastmd-shell://bundle/assets/bundle.js"))
        let binaryAssetURL = try #require(URL(string: "fastmd-shell://bundle/assets/data.fm2"))
        let deniedExtURL = try #require(URL(string: "fastmd-shell://bundle/assets/script.sh"))
        let escapeURL = try #require(URL(string: "fastmd-shell://bundle/%2e%2e/secret.js"))
        let rawEscapeURL = try #require(URL(string: "fastmd-shell://bundle/../secret.js"))
        let badHostURL = try #require(URL(string: "fastmd-shell://other/index.html"))

        try "<!doctype html><html></html>".write(
            to: bundleDir.appendingPathComponent(entryURL.lastPathComponent),
            atomically: true,
            encoding: .utf8
        )
        try "console.log(1);".write(
            to: assetsDir.appendingPathComponent(assetURL.lastPathComponent),
            atomically: true,
            encoding: .utf8
        )
        try Data([0x46, 0x4D, 0x32, 0x00]).write(
            to: assetsDir.appendingPathComponent(binaryAssetURL.lastPathComponent)
        )
        try "echo hi".write(
            to: assetsDir.appendingPathComponent(deniedExtURL.lastPathComponent),
            atomically: true,
            encoding: .utf8
        )
        try "secret".write(
            to: dir.appendingPathComponent("secret.js"),
            atomically: true,
            encoding: .utf8
        )

        let located = VendorAssetLoader.locateWebBundleDirectory(overridePath: bundleDir.path)
        #expect(located?.standardizedFileURL == bundleDir.standardizedFileURL.resolvingSymlinksInPath())

        let handler = WebBundleSchemeHandler(bundleRoot: located)
        #expect(handler.resolvedFileURL(for: entryURL)?.lastPathComponent == entryURL.lastPathComponent)
        #expect(handler.resolvedFileURL(for: assetURL)?.lastPathComponent == assetURL.lastPathComponent)
        #expect(handler.resolvedFileURL(for: binaryAssetURL)?.lastPathComponent == binaryAssetURL.lastPathComponent)
        #expect(handler.resolvedFileURL(for: deniedExtURL) == nil)
        #expect(handler.resolvedFileURL(for: escapeURL) == nil)
        #expect(handler.resolvedFileURL(for: rawEscapeURL) == nil)
        #expect(handler.resolvedFileURL(for: badHostURL) == nil)
    }

    @Test
    func documentBridgeServiceHandlesOpenSaveConflictDiagramPatchAppDataAndRedactedLedger() throws {
        let dir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: dir) }

        let dataDir = dir.appendingPathComponent("AppData", isDirectory: true)
        let docURL = dir.appendingPathComponent("guide.md")
        let initial = "# Guide\n\nBody line\n\n```mallard\ntree TD\n  root \"A\"\n```\n"
        try initial.write(to: docURL, atomically: true, encoding: .utf8)

        let service = DocumentBridgeService(dataDirectory: dataDir)
        let session = try service.openLocalMarkdown(fileURL: docURL, via: .space)
        #expect(!session.redactedPath.hasPrefix("/"))
        #expect(session.displayName == "guide.md")

        let loaded = try service.loadDocument(documentId: session.documentId)
        #expect((loaded["text"] as? String) == initial)

        let patched = service.applyDiagramPatch(
            documentId: session.documentId,
            expectedFingerprint: session.fingerprint,
            rawPatch: [
                "fenceIndex": 0,
                "source": ["startLine": 2, "endLine": 3, "lines": ["  root \"B-updated\""]],
            ]
        )
        #expect(patched.status == .saved)
        let diskAfterPatch = try readUTF8(at: docURL)
        #expect(diskAfterPatch.contains("root \"B-updated\""))
        #expect(diskAfterPatch.contains("Body line"))

        let patchFp = try #require(patched.fingerprint)
        let outside = service.applyDiagramPatch(
            documentId: session.documentId,
            expectedFingerprint: patchFp,
            rawPatch: [
                "fenceIndex": 0,
                "source": ["startLine": 99, "endLine": 100, "lines": ["bad"]],
            ]
        )
        #expect(outside.status == .rejected)

        try "# External Edit with changed length\n".write(to: docURL, atomically: true, encoding: .utf8)
        let conflict = service.saveDocument(rawRequest: [
            "documentId": session.documentId,
            "expectedFingerprint": [
                "mtimeMs": patchFp.mtimeMs,
                "byteSize": patchFp.byteSize,
            ],
            "edit": ["startLine": 1, "endLine": 2, "lines": ["# Stale"]],
        ])
        #expect(conflict.status == .conflict)
        #expect((try readUTF8(at: docURL)) == "# External Edit with changed length\n")

        _ = try service.appDataStore.handleRequest(["op": "put", "key": "mode.v1", "value": "black"])
        let got = try service.appDataStore.handleRequest(["op": "get", "key": "mode.v1"])
        #expect((got["value"] as? String) == "black")
        _ = try service.appDataStore.handleRequest(["op": "clear"])
        #expect(!FileManager.default.fileExists(atPath: dataDir.appendingPathComponent("app_data.json").path))

        let ledgerBeforeDelete = service.recentLedgerStore.snapshot()
        #expect(ledgerBeforeDelete.entries.count == 1)
        #expect(!ledgerBeforeDelete.entries[0].missing)
        #expect(!ledgerBeforeDelete.entries[0].redactedPath.hasPrefix("/"))

        try FileManager.default.removeItem(at: docURL)
        let ledgerAfterDelete = service.recentLedgerStore.snapshot()
        #expect(ledgerAfterDelete.entries[0].missing)
    }

    @Test
    func triggerMutexEnforcesSingleEditionHolderAndReleasesCleanly() throws {
        let dir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: dir) }

        let first = TriggerMutexManager(
            runtimeDirectory: dir,
            bundleIdentifier: "io.github.weiyangzen.openfastmd.mac",
            productName: "OpenFastMD"
        )
        let second = TriggerMutexManager(
            runtimeDirectory: dir,
            bundleIdentifier: "ai.zenkit.fastmd.mac",
            productName: "FastMD"
        )

        let firstStatus = first.acquireIfAvailable()
        #expect(firstStatus.acquired)

        let secondStatus = second.acquireIfAvailable()
        #expect(!secondStatus.acquired)
        #expect(secondStatus.holderBundleId == "io.github.weiyangzen.openfastmd.mac")

        first.release()
        let secondAfterRelease = second.acquireIfAvailable()
        #expect(secondAfterRelease.acquired)
        second.release()
    }

    @Test
    func offlineFallbackHTMLDeclaresStrictOfflineCSP() {
        let html = MarkdownRenderer.offlineFallbackHTML(title: "Test")
        #expect(html.contains("Content-Security-Policy"))
        #expect(html.contains("script-src 'none'"))
        #expect(!html.contains("unsafe-eval"))
    }

    @Test
    @MainActor
    func peerTriggerNoticeWindowIsClosableNormalLevelAndDismissesOnOK() {
        let proxy = FastMDAppDelegateProxy()
        #expect(!proxy.hasPrimaryDelegate)

        let window = proxy.makePeerTriggerNoticeWindow(holderName: "FastMD")
        #expect(window.styleMask.contains(.closable))
        #expect(window.level == .normal)
        #expect(proxy.peerNoticeWindow === window)

        let okButton = proxy.peerNoticeOKButton
        #expect(okButton != nil)
        #expect(okButton?.target != nil)
        #expect(okButton?.action != nil)

        okButton?.performClick(nil)
        #expect(proxy.peerNoticeWindow == nil)
        #expect(!window.isVisible)
    }
}
