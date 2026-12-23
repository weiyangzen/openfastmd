import AppKit
import Foundation

@MainActor
final class PreviewWindowRegistry {
    private(set) var sessions: [UUID: PreviewPanelController] = [:]
    private(set) var byWindow: [ObjectIdentifier: UUID] = [:]
    private(set) var focusedID: UUID?
    private(set) var triggerID: UUID?
    private(set) var focusEpoch: UInt64 = 0
    private(set) var activeTransfers: Set<UUID> = []

    let documentBridge: DocumentBridgeService
    let saveCopyPresenter: SaveCopyDialogPresenting
    let headless: Bool

    var onTriggerVisibilityChanged: ((Bool) -> Void)?

    nonisolated(unsafe) private var globalClickMonitor: Any?
    nonisolated(unsafe) private var localClickMonitor: Any?
    private var lastClickTimestamp: TimeInterval = 0
    private var lastClickType: NSEvent.EventType?

    init(
        documentBridge: DocumentBridgeService = DocumentBridgeService(),
        saveCopyPresenter: SaveCopyDialogPresenting = AppKitSaveCopyPresenter(),
        headless: Bool = false,
        installClickMonitors: Bool = true
    ) {
        self.documentBridge = documentBridge
        self.saveCopyPresenter = saveCopyPresenter
        self.headless = headless
        if installClickMonitors && !headless {
            self.installOutsideClickMonitors()
        }
    }

    deinit {
        if let globalClickMonitor {
            NSEvent.removeMonitor(globalClickMonitor)
        }
        if let localClickMonitor {
            NSEvent.removeMonitor(localClickMonitor)
        }
    }

    var focusedController: PreviewPanelController? {
        guard let focusedID else { return nil }
        return sessions[focusedID]
    }

    var visibleWindowIDs: Set<UUID> {
        Set(sessions.values.filter(\.isVisible).map(\.windowID))
    }

    var hasEligibleUnpinnedTrigger: Bool {
        guard let triggerID, let controller = sessions[triggerID] else { return false }
        return controller.isVisible
            && !controller.pinned
            && !controller.isEditing
            && !controller.isDirty
            && !controller.isSaving
            && controller.modalDepth == 0
    }

    @discardableResult
    func openRoot(
        fileURL: URL,
        near screenPoint: NSPoint = NSEvent.mouseLocation,
        launchKind: ShellLaunchKind = .explicit,
        via: WireOpenVia = .explicitPath,
        preferredFrame: NSRect? = nil
    ) -> PreviewPanelController? {
        let transferToken = UUID()
        activeTransfers.insert(transferToken)
        defer {
            activeTransfers.remove(transferToken)
            notifyTriggerState()
        }

        let canonicalTarget = fileURL.standardizedFileURL.resolvingSymlinksInPath()
        let rootDir = canonicalTarget.deletingLastPathComponent()

        let controller = PreviewPanelController(
            registry: self,
            documentBridge: documentBridge,
            launchKind: launchKind,
            parentID: nil,
            authorizedRoot: rootDir,
            headless: headless
        )

        let existingFrames = sessions.values.filter(\.isVisible).map { $0.panel.frame }
        let frame: NSRect
        if let preferredFrame {
            frame = preferredFrame
        } else if let focusedFrame = focusedController?.panel.frame, !existingFrames.isEmpty {
            frame = PreviewPanelPlacement.cascadePeerFrame(from: focusedFrame, existingFrames: existingFrames)
        } else {
            let bestTier = PreviewPanelPlacement.bestFitWidthTierIndex(near: screenPoint)
            frame = PreviewPanelPlacement.frameForPanel(near: screenPoint, widthTierIndex: bestTier)
        }

        register(controller)
        let ok = controller.openMarkdown(
            fileURL: canonicalTarget,
            near: screenPoint,
            via: via,
            widthTierBehavior: .bestFitCurrentScreen,
            preferredFrame: frame
        )
        guard ok else {
            unregister(controller.windowID)
            controller.dispose()
            return nil
        }

        if launchKind == .manager {
            triggerID = controller.windowID
        }
        focus(controller.windowID)
        return controller
    }

    @discardableResult
    func toggleManagerTrigger(
        fileURL: URL,
        near screenPoint: NSPoint = NSEvent.mouseLocation
    ) -> PreviewPanelController? {
        if let currentTriggerID = triggerID, let current = sessions[currentTriggerID], current.isVisible {
            if current.pinned {
                // Pinning detached this window from manager-trigger toggle ownership.
                triggerID = nil
            } else if current.isEditing || current.isDirty || current.isSaving {
                RuntimeLogger.log("Space toggle ignored because trigger preview has active edits.")
                return current
            } else {
                _ = dismiss(id: currentTriggerID, reason: .space, force: false)
                return nil
            }
        }
        return openRoot(fileURL: fileURL, near: screenPoint, launchKind: .manager, via: .space)
    }

    func openNested(
        from sourceID: UUID,
        rawHref: String,
        sourceDocumentId: String,
        sourceRevision: UInt64
    ) -> Result<PreviewPanelController, ShellErrorCode> {
        guard let source = sessions[sourceID], !source.isDisposed else {
            return .failure(.stale)
        }
        guard source.currentDocumentID == sourceDocumentId, source.revision == sourceRevision else {
            return .failure(.stale)
        }
        guard let sourceURL = source.currentURL, let authorizedRoot = source.authorizedRoot else {
            return .failure(.grantRequired)
        }

        let resolved: ResolvedNestedMarkdown
        switch NestedMarkdownResolver.resolve(
            rawHref: rawHref,
            sourceDocumentURL: sourceURL,
            authorizedRoot: authorizedRoot
        ) {
        case .success(let value):
            resolved = value
        case .failure(let errorCode):
            return .failure(errorCode)
        }

        let transferToken = UUID()
        activeTransfers.insert(transferToken)
        defer {
            activeTransfers.remove(transferToken)
            notifyTriggerState()
        }

        let child = PreviewPanelController(
            registry: self,
            documentBridge: documentBridge,
            launchKind: .nested,
            parentID: sourceID,
            authorizedRoot: authorizedRoot,
            headless: headless
        )
        // Value copies only; child starts independently unpinned at .normal level.
        child.applyInitialAppearance(
            widthTierIndex: source.widthTierIndex,
            backgroundMode: source.backgroundMode
        )

        let existingFrames = sessions.values.filter(\.isVisible).map { $0.panel.frame }
        let preferredFrame = PreviewPanelPlacement.cascadePeerFrame(
            from: source.panel.frame,
            existingFrames: existingFrames
        )
        let anchorPoint = NSPoint(x: source.panel.frame.maxX, y: source.panel.frame.maxY)

        register(child)
        let ok = child.openMarkdown(
            fileURL: resolved.fileURL,
            near: anchorPoint,
            via: .explicitPath,
            widthTierBehavior: .preserveCurrent,
            preferredFrame: preferredFrame,
            initialFragment: resolved.fragment
        )
        guard ok else {
            unregister(child.windowID)
            child.dispose()
            return .failure(.io)
        }

        // Source window A is completely untouched (pin, document, visibility unchanged).
        focus(child.windowID)
        return .success(child)
    }

    func setPinned(id: UUID, pinned: Bool) -> Result<(pinned: Bool, seq: UInt64), ShellErrorCode> {
        guard let controller = sessions[id], !controller.isDisposed else {
            return .failure(.stale)
        }
        let result = controller.applyNativePin(pinned)
        if case .success(let confirmed) = result {
            if confirmed.pinned && triggerID == id {
                triggerID = nil
            } else if !confirmed.pinned && controller.launchKind == .manager && triggerID == nil {
                triggerID = id
            }
            notifyTriggerState()
        }
        return result
    }

    func windowDidBecomeKey(id: UUID) {
        guard let controller = sessions[id], !controller.isDisposed else { return }
        focus(controller.windowID)
        // Focusing any window NEVER closes or unpins any other peer window.
    }

    func focus(_ id: UUID) {
        guard sessions[id] != nil else { return }
        focusedID = id
        focusEpoch += 1
    }

    func handleOutsideClick(at screenPoint: NSPoint) {
        guard activeTransfers.isEmpty else { return }
        let hitAnyVisible = sessions.values.contains { controller in
            controller.isVisible && controller.panel.frame.contains(screenPoint)
        }
        guard !hitAnyVisible else { return }
        dismissAllEligiblePassive(reason: .outsideClick)
    }

    func handleAppDeactivation(frontmostBundleID: String) {
        guard activeTransfers.isEmpty else { return }
        if let selfBundle = Bundle.main.bundleIdentifier, frontmostBundleID == selfBundle {
            return
        }
        if frontmostBundleID == "com.apple.finder" {
            return
        }
        dismissAllEligiblePassive(reason: .appSwitch)
    }

    func handleManagerSelectionSnapshot(_ snapshot: FinderSelectionSnapshot) {
        guard let triggerID, let trigger = sessions[triggerID], trigger.isVisible else { return }
        guard !trigger.pinned, !trigger.isEditing, !trigger.isDirty, !trigger.isSaving, trigger.modalDepth == 0 else {
            return
        }
        if snapshot.blocksPreviewTriggers {
            _ = dismiss(id: triggerID, reason: .focusLost, force: false)
            return
        }
        if case .unknown = snapshot.state {
            return
        }
        guard case .markdown(let selectedURL) = snapshot.state,
              selectedURL.standardizedFileURL.resolvingSymlinksInPath() == trigger.currentURL?.standardizedFileURL.resolvingSymlinksInPath()
        else {
            _ = dismiss(id: triggerID, reason: .focusLost, force: false)
            return
        }
    }

    func handleManagerEscape() {
        guard let triggerID, hasEligibleUnpinnedTrigger else { return }
        _ = dismiss(id: triggerID, reason: .escape, force: false)
    }

    @discardableResult
    func dismiss(id: UUID, reason: ShellCloseReason, force: Bool = false) -> Bool {
        guard let controller = sessions[id] else { return false }
        if !force {
            if controller.isEditing || controller.isDirty || controller.isSaving {
                return false
            }
            if reason == .space && controller.pinned {
                return false
            }
            if reason.isPassiveDismissal && (controller.pinned || controller.modalDepth > 0) {
                return false
            }
        }
        unregister(id)
        controller.dismissAndDispose()
        notifyTriggerState()
        return true
    }

    func dismissAllEligiblePassive(reason: ShellCloseReason) {
        let candidates = sessions.values
            .filter {
                $0.isVisible && !$0.pinned && !$0.isEditing && !$0.isDirty && !$0.isSaving && $0.modalDepth == 0
            }
            .map(\.windowID)
        for id in candidates {
            _ = dismiss(id: id, reason: reason, force: false)
        }
    }

    func dismissTriggerIfEligible() {
        guard let triggerID, hasEligibleUnpinnedTrigger else { return }
        _ = dismiss(id: triggerID, reason: .focusLost, force: false)
    }

    func dismissAllForTermination() {
        let ids = Array(sessions.keys)
        for id in ids {
            _ = dismiss(id: id, reason: .escape, force: true)
        }
    }

    // MARK: - Focused-window action routing

    func adjustWidthTierForFocused(by delta: Int, syncWeb: Bool = true) -> Bool {
        guard let focused = focusedController, focused.isVisible, !focused.isEditing, !focused.isSaving else {
            return false
        }
        focused.adjustWidthTier(by: delta, syncWeb: syncWeb)
        return true
    }

    func toggleBackgroundForFocused(syncWeb: Bool = true) -> Bool {
        guard let focused = focusedController, focused.isVisible, !focused.isEditing, !focused.isSaving else {
            return false
        }
        focused.toggleBackgroundMode(syncWeb: syncWeb)
        return true
    }

    func scrollFocused(by delta: CGFloat) -> Bool {
        guard let focused = focusedController, focused.isVisible, !focused.isEditing else {
            return false
        }
        focused.scrollPreview(byExternalDelta: delta)
        return true
    }

    @discardableResult
    func dismissFocused(reason: ShellCloseReason) -> Bool {
        guard let focusedID else { return false }
        return dismiss(id: focusedID, reason: reason, force: false)
    }

    // MARK: - Registration & monitors

    private func register(_ controller: PreviewPanelController) {
        sessions[controller.windowID] = controller
        byWindow[ObjectIdentifier(controller.panel)] = controller.windowID
    }

    private func unregister(_ id: UUID) {
        if let controller = sessions.removeValue(forKey: id) {
            byWindow.removeValue(forKey: ObjectIdentifier(controller.panel))
        }
        if triggerID == id {
            triggerID = nil
        }
        if focusedID == id {
            focusedID = sessions.values.first(where: { $0.isVisible && $0.panel.isKeyWindow })?.windowID
                ?? sessions.values.first(where: \.isVisible)?.windowID
        }
    }

    private func notifyTriggerState() {
        onTriggerVisibilityChanged?(hasEligibleUnpinnedTrigger)
    }

    private func installOutsideClickMonitors() {
        let mask: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        globalClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: mask) { [weak self] event in
            Task { @MainActor in self?.processClickEvent(event) }
        }
        localClickMonitor = NSEvent.addLocalMonitorForEvents(matching: mask) { [weak self] event in
            Task { @MainActor in self?.processClickEvent(event) }
            return event
        }
    }

    private func processClickEvent(_ event: NSEvent) {
        let duplicate = lastClickType == event.type && abs(lastClickTimestamp - event.timestamp) < 0.0001
        lastClickTimestamp = event.timestamp
        lastClickType = event.type
        guard !duplicate else { return }
        handleOutsideClick(at: NSEvent.mouseLocation)
    }
}
