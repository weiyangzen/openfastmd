import AppKit
import SwiftUI
import UniformTypeIdentifiers

@MainActor
private final class PeerTriggerNoticeWindow: NSWindow {
    var onCancel: (() -> Void)?

    override func cancelOperation(_ sender: Any?) {
        onCancel?()
    }
}

@MainActor
final class FastMDAppDelegateProxy: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var primaryDelegate: AppDelegate?
    private var fallbackRegistry: PreviewWindowRegistry?
    private var secondaryStatusItem: NSStatusItem?
    private var acquiredTriggerMutex = false
    internal private(set) var peerNoticeWindow: NSWindow?
    internal private(set) var peerNoticeOKButton: NSButton?

    internal var hasPrimaryDelegate: Bool {
        primaryDelegate != nil
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let mutexStatus = TriggerMutexManager.shared.acquireIfAvailable()
        acquiredTriggerMutex = mutexStatus.acquired

        if mutexStatus.acquired {
            RuntimeLogger.log("Cross-edition trigger mutex acquired (\(mutexStatus.mutexName)).")
            let delegate = AppDelegate()
            primaryDelegate = delegate
            delegate.applicationDidFinishLaunching(notification)
            openCLIPathsIfPresent()
            return
        }

        let holder = mutexStatus.holderProductName ?? mutexStatus.holderBundleId ?? "another edition"
        RuntimeLogger.markSession("Launch Secondary \(Date())")
        RuntimeLogger.log(
            "Cross-edition trigger mutex held by \(holder) (pid=\(mutexStatus.holderPid ?? -1)); Space listener not installed."
        )
        NSApp.setActivationPolicy(.accessory)
        configureSecondaryStatusItem(holderName: holder)
        presentPeerTriggerAlert(holderName: holder)
        openCLIPathsIfPresent()
    }

    func applicationWillTerminate(_ notification: Notification) {
        if acquiredTriggerMutex {
            primaryDelegate?.applicationWillTerminate(notification)
            TriggerMutexManager.shared.release()
        } else {
            dismissPeerNotice()
            fallbackRegistry?.dismissAllForTermination()
            RuntimeLogger.log("Secondary FastMD edition terminating.")
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls where url.isFileURL && MarkdownDocumentPolicy.isSupportedMarkdownExtension(url.pathExtension) {
            openFallbackDocument(at: url)
            break
        }
    }

    func windowWillClose(_ notification: Notification) {
        if let closing = notification.object as? NSWindow, closing === peerNoticeWindow {
            peerNoticeWindow = nil
            peerNoticeOKButton = nil
        }
    }

    private func openCLIPathsIfPresent() {
        for arg in CommandLine.arguments.dropFirst() {
            guard !arg.hasPrefix("-") else { continue }
            let url = URL(fileURLWithPath: arg)
            if MarkdownDocumentPolicy.isSupportedMarkdownExtension(url.pathExtension),
               FileManager.default.isReadableFile(atPath: url.path) {
                openFallbackDocument(at: url)
                break
            }
        }
    }

    private func openFallbackDocument(at url: URL) {
        if let primaryDelegate {
            primaryDelegate.openExplicitDocument(at: url)
            return
        }
        let registry = ensureFallbackRegistry()
        _ = registry.openRoot(fileURL: url, near: NSEvent.mouseLocation, launchKind: .explicit, via: .openWith)
    }

    private func ensureFallbackRegistry() -> PreviewWindowRegistry {
        if let existing = fallbackRegistry {
            return existing
        }
        let registry = PreviewWindowRegistry()
        fallbackRegistry = registry
        return registry
    }

    private func configureSecondaryStatusItem(holderName: String) {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = item.button {
            button.title = String(RuntimeLogger.productName.prefix(2))
            button.toolTip = "\(RuntimeLogger.productName) (Space Trigger Held by \(holderName))"
        }
        let menu = NSMenu()
        let noticeItem = NSMenuItem(
            title: "Space trigger held by \(holderName)",
            action: nil,
            keyEquivalent: ""
        )
        noticeItem.isEnabled = false
        menu.addItem(noticeItem)
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "Open Markdown File...", action: #selector(openFileDialog), keyEquivalent: "o"))
        menu.addItem(NSMenuItem(title: "Open Runtime Log", action: #selector(openRuntimeLog), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "Quit", action: #selector(quitApp), keyEquivalent: "q"))
        item.menu = menu
        secondaryStatusItem = item
    }

    @discardableResult
    internal func makePeerTriggerNoticeWindow(holderName: String) -> NSWindow {
        dismissPeerNotice()

        let window = PeerTriggerNoticeWindow(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 156),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        window.title = "\(RuntimeLogger.productName): Space Trigger Inactive"
        window.level = .normal
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.onCancel = { [weak self] in
            self?.dismissPeerNotice()
        }

        let content = NSView(frame: NSRect(x: 0, y: 0, width: 420, height: 156))

        let heading = NSTextField(labelWithString: "\(RuntimeLogger.productName): Space Trigger Inactive")
        heading.font = NSFont.boldSystemFont(ofSize: 13)
        heading.frame = NSRect(x: 20, y: 116, width: 380, height: 20)

        let detail = NSTextField(
            wrappingLabelWithString: "\(holderName) is already running and holds the Finder Space preview trigger. Use Open With or the menu bar icon to preview files in this edition."
        )
        detail.font = NSFont.systemFont(ofSize: 12)
        detail.textColor = .secondaryLabelColor
        detail.frame = NSRect(x: 20, y: 56, width: 380, height: 52)

        let quitButton = NSButton(title: "Quit \(RuntimeLogger.productName)", target: self, action: #selector(quitApp))
        quitButton.bezelStyle = .rounded
        quitButton.frame = NSRect(x: 164, y: 16, width: 146, height: 28)

        let okButton = NSButton(title: "OK", target: self, action: #selector(dismissPeerNotice))
        okButton.bezelStyle = .rounded
        okButton.keyEquivalent = "\r"
        okButton.frame = NSRect(x: 318, y: 16, width: 82, height: 28)

        content.addSubview(heading)
        content.addSubview(detail)
        content.addSubview(quitButton)
        content.addSubview(okButton)
        window.contentView = content
        window.center()

        peerNoticeWindow = window
        peerNoticeOKButton = okButton
        return window
    }

    private func presentPeerTriggerAlert(holderName: String) {
        let env = ProcessInfo.processInfo.environment
        if env["XCTestConfigurationFilePath"] != nil || env["FASTMD_PROBE_IN"] != nil || env["FASTMD_NO_UI_ALERTS"] == "1" {
            return
        }
        let window = makePeerTriggerNoticeWindow(holderName: holderName)
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    @objc
    internal func dismissPeerNotice() {
        guard let window = peerNoticeWindow else { return }
        peerNoticeWindow = nil
        peerNoticeOKButton = nil
        window.orderOut(nil)
        window.close()
    }

    @objc
    private func openFileDialog() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        if panel.runModal() == .OK, let url = panel.url {
            openFallbackDocument(at: url)
        }
    }

    @objc
    private func openRuntimeLog() {
        if !FileManager.default.fileExists(atPath: RuntimeLogger.logFileURL.path) {
            try? Data().write(to: RuntimeLogger.logFileURL, options: .atomic)
        }
        NSWorkspace.shared.open(RuntimeLogger.logFileURL)
    }

    @objc
    private func quitApp() {
        dismissPeerNotice()
        NSApp.terminate(nil)
    }
}

@main
struct FastMDApp: App {
    @NSApplicationDelegateAdaptor(FastMDAppDelegateProxy.self) private var appDelegate

    var body: some Scene {
        Settings {
            EmptyView()
        }
    }
}
