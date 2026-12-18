import AppKit
import Foundation

/// Coordinates the only Finder invocation path FastMD supports: Space on one
/// selected local `.md` file. Selection changes may close an eligible unpinned
/// trigger preview, never pinned peers, and never read or render a document.
@MainActor
final class FinderPreviewCoordinator {
    private let selectionResolver = FinderSelectionResolver()
    let registry: PreviewWindowRegistry
    private let spaceKeyMonitor: SpaceKeyMonitor

    private(set) var isRunning = false

    init(registry: PreviewWindowRegistry = PreviewWindowRegistry()) {
        self.registry = registry
        self.spaceKeyMonitor = SpaceKeyMonitor(snapshotHolder: selectionResolver.snapshotHolder)

        selectionResolver.onSnapshotChanged = { [weak self] snapshot in
            self?.registry.handleManagerSelectionSnapshot(snapshot)
        }
        registry.onTriggerVisibilityChanged = { [weak self] eligible in
            self?.spaceKeyMonitor.setPreviewVisible(eligible)
        }
        // Focused WebView owns scroll; never hijack global scroll from Finder.
        spaceKeyMonitor.setPreviewScrollEnabled(false)
        spaceKeyMonitor.onSpacePressed = { [weak self] snapshot in
            self?.togglePreview(for: snapshot)
        }
        spaceKeyMonitor.onSpaceNeedsLiveVerification = { [weak self] in
            self?.verifyAndHandleSpacePress()
        }
        spaceKeyMonitor.onEscapePressed = { [weak self] in
            self?.registry.handleManagerEscape()
        }
        spaceKeyMonitor.onFinderSelectionInput = { [weak self] in
            self?.selectionResolver.refreshAfterFinderInput()
        }
        spaceKeyMonitor.onFinderMouseUp = { [weak self] in
            guard let self, self.isRunning else { return }
            if NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.finder" {
                self.selectionResolver.refreshAfterFinderMouseUp()
            }
        }

        NSWorkspace.shared.notificationCenter.addObserver(
            self,
            selector: #selector(frontAppChanged),
            name: NSWorkspace.didActivateApplicationNotification,
            object: nil
        )
    }

    deinit {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
    }

    func start() {
        guard !isRunning else { return }
        let trusted = AccessibilityPermissionManager.ensureTrusted(prompt: true)
        RuntimeLogger.log("Coordinator start requested. accessibilityTrusted=\(trusted)")
        guard trusted else {
            RuntimeLogger.log("Coordinator start aborted because Accessibility permission is missing.")
            return
        }

        isRunning = true
        selectionResolver.activate()
        spaceKeyMonitor.start()
        spaceKeyMonitor.setPreviewVisible(registry.hasEligibleUnpinnedTrigger)
        RuntimeLogger.log("Coordinator started. trigger=Space strictSingleSelection=true")
    }

    /// Stops Finder monitoring without force-closing pinned peer windows.
    func stop(dismissEligibleTrigger: Bool = true) {
        guard isRunning else { return }
        RuntimeLogger.log("Coordinator stopping.")
        isRunning = false
        spaceKeyMonitor.stop()
        spaceKeyMonitor.setPreviewVisible(false)
        if dismissEligibleTrigger {
            registry.dismissTriggerIfEligible()
        }
        RuntimeLogger.log("Coordinator stopped.")
    }

    /// Called on process termination to dispose all open preview windows cleanly.
    func terminate() {
        stop(dismissEligibleTrigger: false)
        registry.dismissAllForTermination()
    }

    @objc
    private func frontAppChanged() {
        let frontmostBundleID = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "unknown"
        RuntimeLogger.log("Frontmost app changed to \(frontmostBundleID)")
        registry.handleAppDeactivation(frontmostBundleID: frontmostBundleID)
    }

    /// The snapshot is the exact immutable value read by the event-tap callback
    /// that swallowed this Space press. If a newer selection snapshot landed before
    /// the main actor ran, re-verify live instead of dropping the swallowed Space.
    private func togglePreview(for eventSnapshot: FinderSelectionSnapshot) {
        guard isRunning else { return }

        let latestSnapshot = selectionResolver.snapshotHolder.current
        guard latestSnapshot.generation == eventSnapshot.generation else {
            RuntimeLogger.log(
                "Space toggle generation changed (\(eventSnapshot.generation) -> \(latestSnapshot.generation)); re-verifying live"
            )
            verifyAndHandleSpacePress()
            return
        }

        guard case .markdown(let url) = eventSnapshot.state else {
            verifyAndHandleSpacePress()
            return
        }

        let anchor = selectionResolver.focusedFinderWindowAnchorPoint() ?? NSEvent.mouseLocation
        let opened = registry.toggleManagerTrigger(fileURL: url, near: anchor)
        spaceKeyMonitor.setPreviewVisible(registry.hasEligibleUnpinnedTrigger)
        if opened != nil {
            RuntimeLogger.log("Space toggle: opened preview for \(url.path)")
        } else {
            RuntimeLogger.log("Space toggle: closed trigger preview")
        }
    }

    private func verifyAndHandleSpacePress() {
        guard isRunning else { return }
        selectionResolver.resolveImmediatelyForSpacePress { [weak self] liveSnapshot in
            guard let self, self.isRunning else { return }
            if !liveSnapshot.blocksPreviewTriggers, case .markdown(let url) = liveSnapshot.state {
                let anchor = self.selectionResolver.focusedFinderWindowAnchorPoint() ?? NSEvent.mouseLocation
                let opened = self.registry.toggleManagerTrigger(fileURL: url, near: anchor)
                self.spaceKeyMonitor.setPreviewVisible(self.registry.hasEligibleUnpinnedTrigger)
                if opened != nil {
                    RuntimeLogger.log("Space live-verify: opened preview for \(url.path)")
                } else {
                    RuntimeLogger.log("Space live-verify: closed trigger preview")
                }
                return
            }
            RuntimeLogger.log(
                "Space live-verify: reposting Space to Finder (state=\(liveSnapshot.state) editingText=\(liveSnapshot.isFinderEditingText))"
            )
            SpaceKeyMonitor.repostPassThroughSpace(toFinderPid: liveSnapshot.finderPid)
        }
    }
}
