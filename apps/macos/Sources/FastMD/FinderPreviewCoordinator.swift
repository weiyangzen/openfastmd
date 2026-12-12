import AppKit
import Foundation

/// Coordinates the only Finder invocation path FastMD supports: Space on one
/// selected local `.md` file. Selection changes may close an unpinned preview,
/// but they never read or render a document.
@MainActor
final class FinderPreviewCoordinator {
    private let selectionResolver = FinderSelectionResolver()
    private let previewPanel = PreviewPanelController()
    private let spaceKeyMonitor: SpaceKeyMonitor
    private var currentFileURL: URL?

    private(set) var isRunning = false

    init() {
        spaceKeyMonitor = SpaceKeyMonitor(snapshotHolder: selectionResolver.snapshotHolder)

        selectionResolver.onSnapshotChanged = { [weak self] snapshot in
            self?.handleSelectionSnapshot(snapshot)
        }
        previewPanel.onOutsideClick = { [weak self] in
            guard let self else { return }
            if self.previewPanel.pinned {
                RuntimeLogger.log("Outside click ignored because preview is pinned.")
                return
            }
            self.hideCurrentPreview(reason: "Clicked outside preview.")
        }
        previewPanel.onFrameChanged = { [weak self] _, isVisible in
            self?.spaceKeyMonitor.setPreviewVisible(isVisible)
        }
        previewPanel.onScrollInterceptionChanged = { [weak self] enabled in
            self?.spaceKeyMonitor.setPreviewScrollEnabled(enabled)
        }
        spaceKeyMonitor.onSpacePressed = { [weak self] snapshot in
            self?.togglePreview(for: snapshot)
        }
        spaceKeyMonitor.onEscapePressed = { [weak self] in
            self?.hideCurrentPreview(reason: "Escape pressed.")
        }
        spaceKeyMonitor.onPreviewScrollRequested = { [weak self] delta in
            self?.previewPanel.scrollPreview(byExternalDelta: delta)
        }
        spaceKeyMonitor.onFinderSelectionInput = { [weak self] in
            self?.selectionResolver.refreshAfterFinderInput()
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
        RuntimeLogger.log("Coordinator started. trigger=Space strictSingleSelection=true")
    }

    func stop() {
        guard isRunning else { return }
        RuntimeLogger.log("Coordinator stopping.")
        isRunning = false
        spaceKeyMonitor.stop()
        hideCurrentPreview(reason: "Coordinator stopped.", force: true)
        RuntimeLogger.log("Coordinator stopped.")
    }

    @objc
    private func frontAppChanged() {
        let frontmostBundleID = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "unknown"
        RuntimeLogger.log("Frontmost app changed to \(frontmostBundleID)")
        if frontmostBundleID != "com.apple.finder" {
            if previewPanel.pinned {
                RuntimeLogger.log("Finder focus loss ignored because preview is pinned.")
                return
            }
            hideCurrentPreview(reason: "Finder lost focus.")
        }
    }

    private func handleSelectionSnapshot(_ snapshot: FinderSelectionSnapshot) {
        guard previewPanel.isVisible else { return }
        guard !previewPanel.pinned else { return }

        if snapshot.blocksPreviewTriggers {
            hideCurrentPreview(reason: "Finder text input is active.")
            return
        }

        guard case .markdown(let selectedURL) = snapshot.state,
              selectedURL.standardizedFileURL == currentFileURL?.standardizedFileURL
        else {
            hideCurrentPreview(reason: "Finder selection changed.")
            return
        }
    }

    /// The snapshot is the exact immutable value read by the event-tap callback
    /// that swallowed this Space press. Re-checking its generation prevents a
    /// queued callback from opening a file after a newer AX invalidation lands.
    private func togglePreview(for eventSnapshot: FinderSelectionSnapshot) {
        guard isRunning else { return }
        guard !previewPanel.isEditing else {
            RuntimeLogger.log("Space toggle ignored because preview edit mode is active.")
            return
        }

        let latestSnapshot = selectionResolver.snapshotHolder.current
        guard latestSnapshot.generation == eventSnapshot.generation else {
            RuntimeLogger.log(
                "Space toggle discarded stale selection generation event=\(eventSnapshot.generation) latest=\(latestSnapshot.generation)"
            )
            return
        }

        guard case .markdown(let url) = eventSnapshot.state else {
            RuntimeLogger.log("Space toggle discarded non-Markdown snapshot.")
            return
        }

        if previewPanel.isVisible {
            hideCurrentPreview(reason: "Space toggle close.")
            return
        }

        currentFileURL = url
        previewPanel.showMarkdown(fileURL: url, near: NSEvent.mouseLocation)
        spaceKeyMonitor.setPreviewVisible(previewPanel.isVisible)
        RuntimeLogger.log("Space toggle: opened preview for \(url.path)")
    }

    private func hideCurrentPreview(reason: String, force: Bool = false) {
        if previewPanel.isEditing && !force {
            RuntimeLogger.log("\(reason) ignored because preview edit mode is active.")
            return
        }
        let previousPath = currentFileURL?.path ?? "none"
        guard currentFileURL != nil || previewPanel.isVisible else { return }
        currentFileURL = nil
        RuntimeLogger.log("\(reason) Clearing current preview file \(previousPath)")
        previewPanel.hide(force: force)
        spaceKeyMonitor.setPreviewVisible(false)
    }
}
