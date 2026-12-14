import AppKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem?
    let coordinator = FinderPreviewCoordinator()
    private var permissionWatch: Timer?

    func applicationDidFinishLaunching(_ notification: Notification) {
        RuntimeLogger.markSession("Launch \(Date())")
        RuntimeLogger.log("App launched. Bundle path=\(Bundle.main.bundleURL.path)")
        NSApp.setActivationPolicy(.accessory)
        configureStatusItem()
        coordinator.start()
        watchPermissionsIfNeeded()
    }

    func openExplicitDocument(at url: URL) {
        _ = coordinator.registry.openRoot(
            fileURL: url,
            near: NSEvent.mouseLocation,
            launchKind: .explicit,
            via: .explicitPath
        )
    }

    /// Both grants the Space trigger needs. macOS drops them whenever the app's code
    /// signature changes, so the app must recover by itself once the user re-grants.
    private var previewPermissionsGranted: Bool {
        AccessibilityPermissionManager.isTrusted()
            && AccessibilityPermissionManager.ensureInputMonitoring(prompt: false)
    }

    /// Polls (every 2 s, only while a grant is missing) and restarts monitoring the
    /// moment both grants are present, so no relaunch or menu click is needed.
    private func watchPermissionsIfNeeded() {
        guard permissionWatch == nil, !previewPermissionsGranted else { return }
        RuntimeLogger.log("Waiting for Accessibility and Input Monitoring; monitoring restarts automatically once granted.")
        permissionWatch = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.permissionWatchTick() }
        }
    }

    private func permissionWatchTick() {
        guard previewPermissionsGranted else { return }
        permissionWatch?.invalidate()
        permissionWatch = nil
        RuntimeLogger.log("Preview permissions granted; restarting monitoring without dismissing pinned previews.")
        coordinator.stop(dismissEligibleTrigger: false)
        coordinator.start()
        configureStatusItem()
    }

    func applicationWillTerminate(_ notification: Notification) {
        RuntimeLogger.log("App terminating.")
        permissionWatch?.invalidate()
        permissionWatch = nil
        coordinator.terminate()
    }

    private func configureStatusItem() {
        if statusItem == nil {
            let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
            if let button = item.button {
                button.image = Self.makeMenuBarIcon()
                button.imagePosition = .imageOnly
                button.toolTip = RuntimeLogger.productName
                button.setAccessibilityLabel(RuntimeLogger.productName)
            }
            statusItem = item
        }
        guard let item = statusItem else { return }

        let menu = NSMenu()

        // Single truthful Space trigger monitoring toggle (no redundant static checkmark).
        let monitoringItem = NSMenuItem(
            title: "Space Preview Monitoring",
            action: #selector(toggleMonitoring),
            keyEquivalent: ""
        )
        monitoringItem.state = (coordinator.isRunning && previewPermissionsGranted) ? .on : .off
        menu.addItem(monitoringItem)

        if !previewPermissionsGranted {
            menu.addItem(NSMenuItem(
                title: "Repair Preview Permissions…",
                action: #selector(requestPermission),
                keyEquivalent: ""
            ))
        }

        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "Open Runtime Log", action: #selector(openRuntimeLog), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "Quit", action: #selector(quitApp), keyEquivalent: "q"))

        item.menu = menu
    }

    @objc
    private func toggleMonitoring() {
        if coordinator.isRunning {
            RuntimeLogger.log("Menu action: pause monitoring.")
            coordinator.stop(dismissEligibleTrigger: true)
        } else {
            RuntimeLogger.log("Menu action: resume monitoring.")
            coordinator.start()
            watchPermissionsIfNeeded()
        }
        configureStatusItem()
    }

    @objc
    private func requestPermission() {
        let trusted = AccessibilityPermissionManager.ensureTrusted(prompt: true)
        let inputTrusted = AccessibilityPermissionManager.ensureInputMonitoring(prompt: true)
        RuntimeLogger.log(
            "Menu action: request preview permissions. accessibilityTrusted=\(trusted) inputMonitoringTrusted=\(inputTrusted)"
        )
        coordinator.start()
        watchPermissionsIfNeeded()
        configureStatusItem()
    }

    @objc
    private func openRuntimeLog() {
        RuntimeLogger.log("Menu action: open runtime log at \(RuntimeLogger.logFileURL.path)")
        if !FileManager.default.fileExists(atPath: RuntimeLogger.logFileURL.path) {
            try? Data().write(to: RuntimeLogger.logFileURL, options: .atomic)
        }
        NSWorkspace.shared.open(RuntimeLogger.logFileURL)
    }

    @objc
    private func quitApp() {
        RuntimeLogger.log("Menu action: quit app.")
        NSApp.terminate(nil)
    }

    /// Crisp monochrome template glyph echoing the FastMD M↓ monogram for the macOS menu bar.
    private static func makeMenuBarIcon() -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let image = NSImage(size: size, flipped: false) { _ in
            let path = NSBezierPath()
            path.move(to: NSPoint(x: 2.0, y: 3.5))
            path.line(to: NSPoint(x: 2.0, y: 14.5))
            path.line(to: NSPoint(x: 4.5, y: 14.5))
            path.line(to: NSPoint(x: 8.4, y: 9.2))
            path.line(to: NSPoint(x: 12.2, y: 14.5))
            path.line(to: NSPoint(x: 14.7, y: 14.5))
            path.line(to: NSPoint(x: 14.7, y: 6.6))
            path.line(to: NSPoint(x: 16.8, y: 6.6))
            path.line(to: NSPoint(x: 13.45, y: 2.2))
            path.line(to: NSPoint(x: 10.1, y: 6.6))
            path.line(to: NSPoint(x: 12.2, y: 6.6))
            path.line(to: NSPoint(x: 12.2, y: 10.7))
            path.line(to: NSPoint(x: 8.4, y: 5.5))
            path.line(to: NSPoint(x: 4.5, y: 10.7))
            path.line(to: NSPoint(x: 4.5, y: 3.5))
            path.close()
            NSColor.labelColor.setFill()
            path.fill()
            return true
        }
        image.isTemplate = true
        return image
    }
}
