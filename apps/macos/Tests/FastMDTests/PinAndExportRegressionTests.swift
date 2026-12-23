import AppKit
import Foundation
import Testing
import WebKit
@testable import FastMD

@Suite
struct PinAndExportRegressionTests {
    @MainActor
    private final class CapturingSavePresenter: SaveCopyDialogPresenting {
        struct Call {
            let window: NSWindow
            let filename: String
            let mediaType: String
            let initialDirectory: URL?
        }
        var calls: [Call] = []
        var nextOutcome: SaveCopyDialogOutcome = .cancelled

        func presentSavePanel(
            attachedTo window: NSWindow,
            suggestedFilename: String,
            mediaType: String,
            completion: @escaping @MainActor (SaveCopyDialogOutcome) -> Void
        ) {
            presentSavePanel(
                attachedTo: window,
                suggestedFilename: suggestedFilename,
                mediaType: mediaType,
                initialDirectory: nil,
                completion: completion
            )
        }

        func presentSavePanel(
            attachedTo window: NSWindow,
            suggestedFilename: String,
            mediaType: String,
            initialDirectory: URL?,
            completion: @escaping @MainActor (SaveCopyDialogOutcome) -> Void
        ) {
            calls.append(Call(window: window, filename: suggestedFilename, mediaType: mediaType, initialDirectory: initialDirectory))
            completion(nextOutcome)
        }
    }

    @Test
    @MainActor
    func unpinRestoresManagerTriggerWhenNoOtherTriggerExistsAndSaveCopyReturnsSavedPathAndInitialDir() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("fastmd-pin-unpin-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let mdURL = dir.appendingPathComponent("notes.md")
        try "# Notes\n\nBody.\n".write(to: mdURL, atomically: true, encoding: .utf8)

        let presenter = CapturingSavePresenter()
        let registry = PreviewWindowRegistry(
            documentBridge: DocumentBridgeService(dataDirectory: dir.appendingPathComponent("data")),
            saveCopyPresenter: presenter,
            headless: true,
            installClickMonitors: false
        )
        defer { registry.dismissAllForTermination() }

        let win = try #require(registry.toggleManagerTrigger(fileURL: mdURL))
        let router = try #require(win.routerForTesting)
        #expect(registry.triggerID == win.windowID)

        // Pin -> detaches trigger
        let pinRes = registry.setPinned(id: win.windowID, pinned: true)
        guard case .success(let pinAck) = pinRes else { Issue.record("Expected pin success"); return }
        #expect(pinAck.pinned == true)
        #expect(win.panel.level == .floating)
        #expect(registry.triggerID == nil)

        // Unpin -> lowers level back to normal and restores manager trigger ownership
        let unpinRes = registry.setPinned(id: win.windowID, pinned: false)
        guard case .success(let unpinAck) = unpinRes else { Issue.record("Expected unpin success"); return }
        #expect(unpinAck.pinned == false)
        #expect(win.panel.level == .normal)
        #expect(registry.triggerID == win.windowID)

        // Save copy passes initialDirectory and returns exact savedPath
        let outURL = dir.appendingPathComponent("exported-notes.html")
        presenter.nextOutcome = .selected(outURL)
        var saveReply: [String: Any]?
        router.dispatchV2Command(
            command: "save_copy",
            rawRequest: [
                "v": 2,
                "id": UUID().uuidString.lowercased(),
                "sessionId": win.sessionID.uuidString.lowercased(),
                "revision": win.revision,
                "ticket": UUID().uuidString.lowercased(),
                "suggestedName": "notes.html",
                "mediaType": "text/html",
                "offset": 0,
                "bytes": Array("<!doctype html><html><body>ok</body></html>".utf8).map(Int.init),
                "final": true,
            ]
        ) { saveReply = $0 }

        #expect((saveReply?["ok"] as? Bool) == true)
        let val = try #require(saveReply?["value"] as? [String: Any])
        #expect((val["outcome"] as? String) == "saved")
        #expect((val["savedPath"] as? String) == outURL.path)
        #expect(presenter.calls.last?.initialDirectory?.standardizedFileURL.resolvingSymlinksInPath() == dir.standardizedFileURL.resolvingSymlinksInPath())
        #expect(FileManager.default.fileExists(atPath: outURL.path))
    }

    @Test
    @MainActor
    func liveWebViewPinUnpinAfterSaveAndHtmlPdfExportWithLocalImages() async throws {
        // Only run full live WebBundle check when WebBundle is present (via env or repo ui/dist).
        let bundleDir = ProcessInfo.processInfo.environment["FASTMD_WEB_BUNDLE_DIR"]
        guard let bundleDir, FileManager.default.fileExists(atPath: bundleDir + "/index.html") else {
            return
        }

        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("fastmd-live-e2e-\(UUID().uuidString)")
        let assetsDir = dir.appendingPathComponent("assets", isDirectory: true)
        try FileManager.default.createDirectory(at: assetsDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        // Create a valid 2x2 PNG image referenced via relative path.
        let rep = try #require(NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: 2,
            pixelsHigh: 2,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ))
        let pngData = try #require(rep.representation(using: .png, properties: [:]))
        try pngData.write(to: assetsDir.appendingPathComponent("fig.png"))

        let mdURL = dir.appendingPathComponent("report.md")
        let markdown = """
        # Export & Pin Report

        ![Local Diagram](./assets/fig.png)

        ```mallard
        flowchart LR
          A --> B
        ```
        """
        try markdown.write(to: mdURL, atomically: true, encoding: .utf8)

        let presenter = CapturingSavePresenter()
        let registry = PreviewWindowRegistry(
            documentBridge: DocumentBridgeService(dataDirectory: dir.appendingPathComponent("data")),
            saveCopyPresenter: presenter,
            headless: false,
            installClickMonitors: false
        )
        defer { registry.dismissAllForTermination() }

        let ctrl = try #require(registry.openRoot(fileURL: mdURL, launchKind: .manager, via: .space))
        for _ in 0..<100 {
            let title = try? await ctrl.webView.evaluateJavaScript("document.querySelector('[data-role=\"doc-title\"]')?.textContent || ''") as? String
            if title == "report.md" { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        try await Task.sleep(for: .milliseconds(250))

        // 1. Pin window
        _ = try? await ctrl.webView.evaluateJavaScript("document.querySelector('[data-action=\"pin-toggle\"]')?.click()")
        try await Task.sleep(for: .milliseconds(250))
        #expect(ctrl.pinned == true)
        #expect(ctrl.panel.level == .floating)

        // 2. Simulate save revision bump (previously broke unpinning with silent STALE!)
        ctrl.refreshAfterExternalOrBridgeSave(at: mdURL)
        try await Task.sleep(for: .milliseconds(250))

        // 3. Unpin MUST succeed immediately after save!
        _ = try? await ctrl.webView.evaluateJavaScript("document.querySelector('[data-action=\"pin-toggle\"]')?.click()")
        try await Task.sleep(for: .milliseconds(300))
        #expect(ctrl.pinned == false)
        #expect(ctrl.panel.level == .normal)
        let pressedAfterUnpin = try? await ctrl.webView.evaluateJavaScript("document.querySelector('[data-action=\"pin-toggle\"]')?.getAttribute('aria-pressed')") as? String
        #expect(pressedAfterUnpin == "false")

        // 4. Export HTML with embedded local image -> opens folder picker at doc dir, writes file, shows path + Show in Finder!
        let outHtml = dir.appendingPathComponent("report-exported.html")
        presenter.nextOutcome = .selected(outHtml)
        let htmlBtnFound = try? await ctrl.webView.evaluateJavaScript("""
        (() => {
          const btn = Array.from(document.querySelectorAll('.reader-actions button')).find(b => /HTML/i.test(b.textContent || ''));
          if (btn) { btn.click(); return true; }
          return false;
        })()
        """) as? Bool
        if htmlBtnFound == true {
            for _ in 0..<60 {
                if FileManager.default.fileExists(atPath: outHtml.path) { break }
                try await Task.sleep(for: .milliseconds(50))
            }
            try await Task.sleep(for: .milliseconds(200))
            #expect(FileManager.default.fileExists(atPath: outHtml.path))
            let htmlText = try String(contentsOf: outHtml, encoding: .utf8)
            #expect(htmlText.contains("data:image/png;base64,"))
            #expect(presenter.calls.last?.initialDirectory?.standardizedFileURL.resolvingSymlinksInPath() == dir.standardizedFileURL.resolvingSymlinksInPath())
            let htmlBanner = try? await ctrl.webView.evaluateJavaScript("document.querySelector('[data-role=\"status-banner\"]')?.textContent || ''") as? String
            #expect(htmlBanner?.contains(outHtml.path) == true)
            #expect(htmlBanner?.contains("Show in Finder") == true)
        }

        // 5. Export PDF -> renders offscreen HTML to PDF, opens folder picker at doc dir, writes valid %PDF-, shows path!
        let outPdf = dir.appendingPathComponent("report-exported.pdf")
        presenter.nextOutcome = .selected(outPdf)
        let pdfBtnFound = try? await ctrl.webView.evaluateJavaScript("""
        (() => {
          const btn = Array.from(document.querySelectorAll('.reader-actions button')).find(b => /PDF/i.test(b.textContent || ''));
          if (btn) { btn.click(); return true; }
          return false;
        })()
        """) as? Bool
        if pdfBtnFound == true {
            for _ in 0..<80 {
                if FileManager.default.fileExists(atPath: outPdf.path) { break }
                try await Task.sleep(for: .milliseconds(50))
            }
            try await Task.sleep(for: .milliseconds(200))
            #expect(FileManager.default.fileExists(atPath: outPdf.path))
            let pdfBytes = try Data(contentsOf: outPdf)
            #expect(pdfBytes.starts(with: Data("%PDF-".utf8)))
            #expect(pdfBytes.count > 1000)
            #expect(presenter.calls.last?.mediaType == "application/pdf")
            #expect(presenter.calls.last?.initialDirectory?.standardizedFileURL.resolvingSymlinksInPath() == dir.standardizedFileURL.resolvingSymlinksInPath())
            let pdfBanner = try? await ctrl.webView.evaluateJavaScript("document.querySelector('[data-role=\"status-banner\"]')?.textContent || ''") as? String
            #expect(pdfBanner?.contains(outPdf.path) == true)
            #expect(pdfBanner?.contains("Exported PDF") == true)

            // 6. Cancel PDF export -> leaves no error banner (clears prior banner first)
            _ = try? await ctrl.webView.evaluateJavaScript("document.querySelector('[data-action=\"status-dismiss\"]')?.click()")
            presenter.nextOutcome = .cancelled
            _ = try? await ctrl.webView.evaluateJavaScript("""
            Array.from(document.querySelectorAll('.reader-actions button')).find(b => /PDF/i.test(b.textContent || ''))?.click()
            """)
            try await Task.sleep(for: .milliseconds(500))
            let cancelBannerHidden = try? await ctrl.webView.evaluateJavaScript("document.querySelector('[data-role=\"status-banner\"]')?.hidden") as? Bool
            #expect(cancelBannerHidden == true)
        }
    }
}
