import AppKit
@preconcurrency import ApplicationServices
import Foundation

/// Outcome of resolving Finder's current selection for Space-trigger preview.
///
/// The CGEventTap callback reads this via `FinderSelectionSnapshot` from a
/// non-main thread, so the enum (and any value it carries) must be Sendable.
/// The three states map directly to tap policy:
///
/// - `.unknown` — fail-open. Pass Space through to Quick Look. We have not
///   resolved selection yet, or we have reason to believe the cache is stale.
/// - `.nonMarkdown` — fail-open. Pass Space through to Quick Look.
/// - `.ambiguousSelection` — fail-open. Zero or multiple Finder items are
///   selected, so there is no single document FastMD is allowed to claim.
/// - `.markdown(url:)` — fail-closed. Swallow Space and dispatch a toggle to
///   the coordinator on the main actor.
enum FinderSelectionState: Sendable, Equatable {
    case unknown
    case nonMarkdown
    case ambiguousSelection
    case markdown(url: URL)
}

/// Lock-free-to-read snapshot of what the resolver currently knows about
/// Finder and user intent. Held in `SelectionSnapshotHolder` and refreshed
/// only on the main actor; readable from any thread via the holder.
///
/// Every store bumps `generation`, so consumers can distinguish "same
/// selection seen twice" from "a newer decision landed".
struct FinderSelectionSnapshot: Sendable {
    let state: FinderSelectionState
    let finderPid: pid_t
    /// True when Finder's focused AX element is a text input — rename field,
    /// search field, path bar editor, etc. Even with a markdown file selected,
    /// preview triggers must pass through when this is true so the user can
    /// keep typing in the text field.
    let isFinderEditingText: Bool
    /// Monotonic counter across all store operations.
    let generation: UInt64

    /// Finder rename/search/path text editors must suppress Space-key preview
    /// toggles until text editing ends.
    var blocksPreviewTriggers: Bool {
        isFinderEditingText
    }

    static let empty = FinderSelectionSnapshot(
        state: .unknown,
        finderPid: 0,
        isFinderEditingText: false,
        generation: 0
    )
}

/// Thread-safe holder for the latest `FinderSelectionSnapshot`.
///
/// Read-mostly usage from the CGEventTap thread, written from main. Uses
/// `NSLock` rather than `OSAllocatedUnfairLock` to avoid pulling in the
/// `os` allocated-lock API surface here; the struct is tiny and the critical
/// sections copy a 48-byte value, so contention is a non-issue.
final class SelectionSnapshotHolder: @unchecked Sendable {
    private let lock = NSLock()
    private var value: FinderSelectionSnapshot = .empty

    var current: FinderSelectionSnapshot {
        lock.lock()
        defer { lock.unlock() }
        return value
    }

    @discardableResult
    func store(
        state: FinderSelectionState,
        finderPid: pid_t,
        isFinderEditingText: Bool
    ) -> FinderSelectionSnapshot {
        lock.lock()
        defer { lock.unlock() }
        let snapshot = FinderSelectionSnapshot(
            state: state,
            finderPid: finderPid,
            isFinderEditingText: isFinderEditingText,
            generation: value.generation &+ 1
        )
        value = snapshot
        return snapshot
    }

    /// Used directly by the event-tap thread before Finder has processed an
    /// input that may change selection. This makes the tap fail open until the
    /// resolver publishes a post-input query result.
    @discardableResult
    func invalidateSelection() -> FinderSelectionSnapshot {
        lock.lock()
        defer { lock.unlock() }
        let snapshot = FinderSelectionSnapshot(
            state: .unknown,
            finderPid: value.finderPid,
            isFinderEditingText: value.isFinderEditingText,
            generation: value.generation &+ 1
        )
        value = snapshot
        return snapshot
    }
}

/// Owns the Finder selection cache that the Space tap reads synchronously.
///
/// Two-tier refresh pipeline:
///
/// 1. NSWorkspace activation / launch / termination notifications catch the
///    cross-process events (user brought Finder forward, Finder relaunched).
/// 2. An `AXObserver` attached to Finder's process catches the intra-process
///    events: focused window changed, focused UI element changed, main
///    window changed. Selection changes via keyboard arrows typically fire
///    focused-UI-element-changed on Finder; clicks on other rows also fire.
///
/// Both paths first invalidate the cached selection, then funnel into the same
/// 50ms debounced refresh. The AppleScript query accepts exactly one selected
/// Finder item; zero or multiple selections always pass Space through to
/// Quick Look.
@MainActor
final class FinderSelectionResolver {
    let snapshotHolder = SelectionSnapshotHolder()
    var onSnapshotChanged: ((FinderSelectionSnapshot) -> Void)?

    private var finderPid: pid_t = 0
    private var pendingRefreshWorkItem: DispatchWorkItem?
    private var latestRefreshRequestID: UInt64 = 0
    private let refreshDebounce: TimeInterval = 0.05
    private let selectionQueryQueue = DispatchQueue(
        label: "FastMD.FinderSelectionResolver.SelectionQuery",
        qos: .userInitiated
    )
    /// Flips to true the first time the coordinator calls `activate()`,
    /// which only happens after Accessibility trust is confirmed. Guards
    /// any AX API access — without trust, AX calls silently fail with
    /// kAXErrorAPIDisabled and leave a dead observer behind.
    private var isActivated: Bool = false

    private var axObserver: AXObserver?
    private var axFinderElement: AXUIElement?
    private var latestIsEditingText: Bool = false
    private var lastLoggedSignature: String = ""

    /// Notifications that we register on the Finder application element.
    /// Selection changes in the file list typically surface as either a
    /// focused-UI-element change (arrow-key navigation moves AX focus to
    /// the new row) or as a main-window change (tab switch, Cmd+` cycle).
    private let axAppLevelNotifications: [String] = [
        kAXFocusedUIElementChangedNotification,
        kAXFocusedWindowChangedNotification,
        kAXMainWindowChangedNotification,
        kAXSelectedChildrenChangedNotification,
        kAXWindowCreatedNotification,
    ]

    /// Focused-element roles that FastMD treats as "user is typing in
    /// Finder" — Space must pass through to the text field, and Esc must
    /// not be hijacked. The list is intentionally broad: false positives
    /// only cost us a pass-through, which is the fail-open direction.
    private let editingTextRoleNames: Set<String> = [
        "AXTextField",
        "AXTextArea",
        "AXComboBox",
        "AXSearchField",
    ]

    nonisolated static let selectionCountPrefix = "__FASTMD_SELECTION_COUNT__:"

    /// Resolve only the one real Finder selection. The count marker is kept
    /// out-of-band from POSIX paths so classification can distinguish an
    /// ambiguous selection from a query failure without another Apple event.
    private let selectionScriptSource = """
    tell application "Finder"
        try
            set theSelection to selection
        on error
            return ""
        end try
        set selectionCount to count of theSelection
        if selectionCount is not 1 then
            return "__FASTMD_SELECTION_COUNT__:" & (selectionCount as string)
        end if
        try
            return POSIX path of ((item 1 of theSelection) as alias)
        on error
            return ""
        end try
    end tell
    """

    init() {
        installWorkspaceObservers()
        refreshFinderPid()
        // Intentionally DO NOT attach the AX observer here. The resolver is
        // constructed as a stored property on the coordinator, which in turn
        // is a stored property on AppDelegate — so init() runs before
        // applicationDidFinishLaunching and therefore before the process has
        // been confirmed Accessibility-trusted. Any AX call made before the
        // trust check returns kAXErrorAPIDisabled (-25211), which would leave
        // us with a dead observer for the rest of the session. Trust-gated
        // attachment happens in `activate()`, which the coordinator calls
        // from its own start() right after the trust check succeeds.
    }

    deinit {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
    }

    /// Called by the coordinator once the process has confirmed Accessibility
    /// trust. Installs the AX observer on Finder and triggers an initial
    /// selection refresh. Safe to call multiple times; a subsequent call is a
    /// no-op unless the resolver currently has no AX observer attached.
    func activate() {
        isActivated = true
        refreshFinderPid()
        if finderPid != 0, axObserver == nil {
            attachAXObserver(to: finderPid)
        }
        scheduleRefresh(reason: "activate")
    }

    /// Force a refresh on demand. Used by the coordinator right before it
    /// asks the resolver anything at startup, and by tests.
    func refreshNow(reason: String) {
        invalidateSelection(reason: "\(reason) pending")
        performRefresh(reason: reason)
    }

    func refreshAfterFinderInput() {
        scheduleRefresh(reason: "Finder input may have changed selection", debounce: refreshDebounce, invalidate: true)
    }

    func refreshAfterFinderMouseUp() {
        scheduleRefresh(reason: "Finder mouseUp", debounce: 0.015, invalidate: false)
    }

    /// Runs an un-debounced, high-priority Finder selection & text-editing check
    /// directly when Space is pressed in Finder, eliminating any race with Finder
    /// click commit or Quick Look.
    func resolveImmediatelyForSpacePress(
        completion: @escaping @MainActor (FinderSelectionSnapshot) -> Void
    ) {
        pendingRefreshWorkItem?.cancel()
        pendingRefreshWorkItem = nil

        if finderPid == 0 {
            refreshFinderPid()
        }
        if isActivated && finderPid != 0 && axObserver == nil {
            attachAXObserver(to: finderPid)
        }

        let editingText = probeEditingText()
        latestIsEditingText = editingText
        guard finderPid != 0 else {
            let snap = storeSnapshot(state: .unknown, isEditingText: editingText, reason: "Space live-verify (Finder not running)", forceLog: true)
            completion(snap)
            return
        }
        if editingText {
            let currentState = snapshotHolder.current.state
            let snap = storeSnapshot(state: currentState, isEditingText: true, reason: "Space live-verify (editing text)", forceLog: true)
            completion(snap)
            return
        }

        let refreshID = nextRefreshRequestID()
        let currentFinderPID = finderPid
        let scriptSource = selectionScriptSource

        selectionQueryQueue.async { [weak self] in
            let rawResult = Self.queryFinderSelectionPath(scriptSource: scriptSource)
            let state = Self.classify(rawResult: rawResult)
            let detail = Self.redactedDetail(for: state, rawResult: rawResult)
            DispatchQueue.main.async {
                guard let self else { return }
                let finalEditing = self.probeEditingText()
                self.latestIsEditingText = finalEditing
                if refreshID == self.latestRefreshRequestID && currentFinderPID == self.finderPid {
                    let snap = self.storeSnapshot(
                        state: state,
                        isEditingText: finalEditing,
                        reason: "Space live-verify",
                        stateDetail: detail,
                        forceLog: true
                    )
                    completion(snap)
                } else {
                    let snap = FinderSelectionSnapshot(
                        state: state,
                        finderPid: currentFinderPID,
                        isFinderEditingText: finalEditing,
                        generation: self.snapshotHolder.current.generation
                    )
                    completion(snap)
                }
            }
        }
    }

    // MARK: - Workspace observers

    private func installWorkspaceObservers() {
        let nc = NSWorkspace.shared.notificationCenter
        nc.addObserver(
            self,
            selector: #selector(frontAppChanged),
            name: NSWorkspace.didActivateApplicationNotification,
            object: nil
        )
        nc.addObserver(
            self,
            selector: #selector(appLaunched(_:)),
            name: NSWorkspace.didLaunchApplicationNotification,
            object: nil
        )
        nc.addObserver(
            self,
            selector: #selector(appTerminated(_:)),
            name: NSWorkspace.didTerminateApplicationNotification,
            object: nil
        )
    }

    @objc
    private func frontAppChanged() {
        scheduleRefresh(reason: "frontmost app changed")
    }

    @objc
    private func appLaunched(_ note: Notification) {
        guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.bundleIdentifier == "com.apple.finder"
        else { return }
        finderPid = app.processIdentifier
        RuntimeLogger.log("FinderSelectionResolver: Finder launched pid=\(finderPid)")
        attachAXObserver(to: finderPid)
        scheduleRefresh(reason: "Finder launched")
    }

    @objc
    private func appTerminated(_ note: Notification) {
        guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.bundleIdentifier == "com.apple.finder"
        else { return }
        RuntimeLogger.log("FinderSelectionResolver: Finder terminated pid=\(finderPid)")
        detachAXObserver()
        finderPid = 0
        latestIsEditingText = false
        storeSnapshot(state: .unknown, isEditingText: false, reason: "Finder terminated")
    }

    private func refreshFinderPid() {
        let runningFinder = NSRunningApplication
            .runningApplications(withBundleIdentifier: "com.apple.finder")
            .first
        finderPid = runningFinder?.processIdentifier ?? 0
    }

    // MARK: - Refresh pipeline

    private func scheduleRefresh(
        reason: String,
        debounce: TimeInterval? = nil,
        invalidate: Bool = false
    ) {
        pendingRefreshWorkItem?.cancel()
        if invalidate {
            invalidateSelection(reason: "\(reason) pending")
        }
        let delay = debounce ?? refreshDebounce
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.performRefresh(reason: reason)
        }
        pendingRefreshWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    private func performRefresh(reason: String) {
        if finderPid == 0 {
            refreshFinderPid()
        }

        // Self-heal: if Accessibility trust was granted after init (the
        // common case on first launch) or the observer dropped, reattach
        // now. AX calls only succeed once the process is trusted, so this
        // is also our retry after a permission grant. Skipped entirely
        // before activate() has been called: at that point the process is
        // still waiting for trust, and any AX call would silently fail.
        if isActivated && finderPid != 0 && axObserver == nil {
            attachAXObserver(to: finderPid)
        }

        guard finderPid != 0 else {
            _ = storeSnapshot(state: .unknown, isEditingText: false, reason: "\(reason) (Finder not running)")
            return
        }

        let refreshID = nextRefreshRequestID()
        let currentFinderPID = finderPid
        let editingText = probeEditingText()
        latestIsEditingText = editingText
        let scriptSource = selectionScriptSource

        selectionQueryQueue.async { [weak self] in
            let rawResult = Self.queryFinderSelectionPath(scriptSource: scriptSource)
            let state = Self.classify(rawResult: rawResult)
            let detail = Self.redactedDetail(for: state, rawResult: rawResult)
            DispatchQueue.main.async {
                guard let self else { return }
                guard refreshID == self.latestRefreshRequestID else { return }
                guard currentFinderPID == self.finderPid else { return }
                _ = self.storeSnapshot(
                    state: state,
                    isEditingText: editingText,
                    reason: reason,
                    stateDetail: detail
                )
            }
        }
    }

    private nonisolated static func queryFinderSelectionPath(scriptSource: String) -> String? {
        guard let script = NSAppleScript(source: scriptSource) else {
            RuntimeLogger.log("FinderSelectionResolver: selection AppleScript failed to compile.")
            return nil
        }
        var error: NSDictionary?
        let value = script.executeAndReturnError(&error)
        if let error {
            RuntimeLogger.log("FinderSelectionResolver: selection AppleScript error: \(error)")
            return nil
        }
        let path = value.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return path.isEmpty ? nil : path
    }

    nonisolated static func classify(rawResult: String?) -> FinderSelectionState {
        guard let rawResult else { return .unknown }
        if rawResult.hasPrefix(selectionCountPrefix) {
            return .ambiguousSelection
        }
        let url = URL(fileURLWithPath: rawResult).standardizedFileURL
        guard MarkdownDocumentPolicy.isSupportedMarkdownExtension(url.pathExtension) else {
            return .nonMarkdown
        }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory),
              !isDirectory.boolValue
        else {
            return .nonMarkdown
        }
        return .markdown(url: url)
    }

    private nonisolated static func redactedDetail(for state: FinderSelectionState, rawResult: String?) -> String? {
        guard case .nonMarkdown = state, let rawResult, !rawResult.isEmpty else { return nil }
        return URL(fileURLWithPath: rawResult).lastPathComponent
    }

    private func invalidateSelection(reason: String) {
        // Supersede any AppleScript request already in flight before exposing
        // `.unknown`. Space will run live verification rather than opening a
        // previously selected file.
        _ = nextRefreshRequestID()
        _ = storeSnapshot(
            state: .unknown,
            isEditingText: latestIsEditingText,
            reason: reason
        )
    }

    private func nextRefreshRequestID() -> UInt64 {
        latestRefreshRequestID &+= 1
        return latestRefreshRequestID
    }

    @discardableResult
    private func storeSnapshot(
        state: FinderSelectionState,
        isEditingText: Bool,
        reason: String,
        stateDetail: String? = nil,
        forceLog: Bool = false
    ) -> FinderSelectionSnapshot {
        let snapshot = snapshotHolder.store(
            state: state,
            finderPid: finderPid,
            isFinderEditingText: isEditingText
        )
        onSnapshotChanged?(snapshot)

        let stateText: String
        switch state {
        case .unknown: stateText = "unknown"
        case .nonMarkdown:
            if let stateDetail, !stateDetail.isEmpty {
                stateText = "nonMarkdown(\(stateDetail))"
            } else {
                stateText = "nonMarkdown"
            }
        case .ambiguousSelection: stateText = "ambiguousSelection"
        case .markdown(let url): stateText = "markdown(\(url.lastPathComponent))"
        }
        let signature = "\(stateText)|\(isEditingText)|\(finderPid)"
        if forceLog || signature != lastLoggedSignature || !reason.hasPrefix("AX ") {
            lastLoggedSignature = signature
            RuntimeLogger.log(
                "FinderSelectionResolver: gen=\(snapshot.generation) state=\(stateText) editingText=\(isEditingText) pid=\(finderPid) reason=\"\(reason)\""
            )
        }
        return snapshot
    }

    // MARK: - AX observer

    fileprivate func handleAXNotification(_ notification: String) {
        // Called from the C callback dispatched back into the main actor.
        // Cheap path: update editing-text flag immediately from the current
        // focused element, then schedule a normal debounced refresh so the
        // AppleScript selection query runs coalesced with any sibling events.
        let editingText = probeEditingText()
        if editingText != latestIsEditingText {
            latestIsEditingText = editingText
            RuntimeLogger.log("FinderSelectionResolver: isEditingText -> \(editingText) via AX \(notification)")
        }
        scheduleRefresh(reason: "AX \(notification)")
    }

    private func attachAXObserver(to pid: pid_t) {
        detachAXObserver()

        var observer: AXObserver?
        let createResult = AXObserverCreate(pid, finderSelectionResolverAXCallback, &observer)
        guard createResult == .success, let observer else {
            RuntimeLogger.log(
                "FinderSelectionResolver: AXObserverCreate failed for pid=\(pid) result=\(createResult.rawValue)"
            )
            return
        }

        let finderElement = AXUIElementCreateApplication(pid)
        let refcon = Unmanaged.passUnretained(self).toOpaque()

        var succeeded = 0
        for notification in axAppLevelNotifications {
            let addResult = AXObserverAddNotification(
                observer,
                finderElement,
                notification as CFString,
                refcon
            )
            if addResult == .success || addResult == .notificationAlreadyRegistered {
                succeeded += 1
            } else {
                RuntimeLogger.log(
                    "FinderSelectionResolver: AXObserverAddNotification failed for \(notification) result=\(addResult.rawValue)"
                )
            }
        }

        guard succeeded > 0 else {
            // Every notification registration failed. This usually means
            // kAXErrorAPIDisabled — the process is not Accessibility-trusted
            // yet. Discard the observer so performRefresh will retry on the
            // next refresh cycle.
            RuntimeLogger.log(
                "FinderSelectionResolver: AX observer dropped because no notification could be registered for pid=\(pid). Will retry."
            )
            return
        }

        CFRunLoopAddSource(
            CFRunLoopGetMain(),
            AXObserverGetRunLoopSource(observer),
            .commonModes
        )

        axObserver = observer
        axFinderElement = finderElement
        RuntimeLogger.log(
            "FinderSelectionResolver: AX observer attached to pid=\(pid) (\(succeeded)/\(axAppLevelNotifications.count) notifications)"
        )
    }

    private func detachAXObserver() {
        guard let observer = axObserver else { return }
        CFRunLoopRemoveSource(
            CFRunLoopGetMain(),
            AXObserverGetRunLoopSource(observer),
            .commonModes
        )
        if let element = axFinderElement {
            for notification in axAppLevelNotifications {
                _ = AXObserverRemoveNotification(observer, element, notification as CFString)
            }
        }
        axObserver = nil
        axFinderElement = nil
        RuntimeLogger.log("FinderSelectionResolver: AX observer detached")
    }

    /// Read Finder's currently focused UI element and decide whether the
    /// user is typing into a text surface (rename field, search field, path
    /// bar editor). Best effort: any AX failure is treated as "not editing"
    /// so Space is still available as the preview trigger.
    private func probeEditingText() -> Bool {
        guard finderPid != 0 else { return false }
        let app = AXUIElementCreateApplication(finderPid)
        var focusedRef: CFTypeRef?
        let result = AXUIElementCopyAttributeValue(
            app,
            kAXFocusedUIElementAttribute as CFString,
            &focusedRef
        )
        guard result == .success, let focusedRef else { return false }
        let focusedElement = unsafeDowncast(focusedRef, to: AXUIElement.self)
        return isElementEditingText(focusedElement)
    }

    private func isElementEditingText(_ element: AXUIElement) -> Bool {
        var roleRef: CFTypeRef?
        let roleResult = AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &roleRef)
        if roleResult == .success, let role = roleRef as? String, editingTextRoleNames.contains(role) {
            return true
        }

        var subroleRef: CFTypeRef?
        let subroleResult = AXUIElementCopyAttributeValue(element, kAXSubroleAttribute as CFString, &subroleRef)
        if subroleResult == .success, let subrole = subroleRef as? String,
           subrole == "AXSearchField" || subrole == "AXTextField"
        {
            return true
        }

        return false
    }

    /// Converts a top-left Quartz global window rectangle (from AXUIElement)
    /// into bottom-left AppKit screen coordinates using the primary display height.
    nonisolated static func appKitRect(fromQuartzRect quartzRect: CGRect, primaryScreenMaxY: CGFloat) -> NSRect {
        NSRect(
            x: quartzRect.origin.x,
            y: primaryScreenMaxY - quartzRect.origin.y - quartzRect.size.height,
            width: quartzRect.size.width,
            height: quartzRect.size.height
        )
    }

    /// Resolves the center point of Finder's currently focused (or main) window in AppKit
    /// screen coordinates so Spacebar previews open on the display holding Finder even if
    /// the pointer rests on another monitor. Returns nil if AX cannot read the window frame.
    func focusedFinderWindowAnchorPoint() -> NSPoint? {
        guard finderPid != 0 else { return nil }
        let app = AXUIElementCreateApplication(finderPid)
        var winRef: CFTypeRef?
        let focusedStatus = AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &winRef)
        if focusedStatus != .success || winRef == nil {
            _ = AXUIElementCopyAttributeValue(app, kAXMainWindowAttribute as CFString, &winRef)
        }
        guard let winRef else { return nil }
        let windowElement = unsafeDowncast(winRef, to: AXUIElement.self)

        var posRef: CFTypeRef?
        var sizeRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(windowElement, kAXPositionAttribute as CFString, &posRef) == .success,
              AXUIElementCopyAttributeValue(windowElement, kAXSizeAttribute as CFString, &sizeRef) == .success,
              let posRef, let sizeRef
        else {
            return nil
        }

        var origin = CGPoint.zero
        var size = CGSize.zero
        guard AXValueGetValue(unsafeDowncast(posRef, to: AXValue.self), .cgPoint, &origin),
              AXValueGetValue(unsafeDowncast(sizeRef, to: AXValue.self), .cgSize, &size),
              size.width > 0, size.height > 0
        else {
            return nil
        }

        let primaryMaxY = NSScreen.screens.first(where: { $0.frame.origin == .zero })?.frame.maxY
            ?? NSScreen.screens.first?.frame.maxY
            ?? 900
        let appKitFrame = Self.appKitRect(
            fromQuartzRect: CGRect(origin: origin, size: size),
            primaryScreenMaxY: primaryMaxY
        )
        return NSPoint(x: appKitFrame.midX, y: appKitFrame.midY)
    }
}

// MARK: - AX observer C callback

/// Free function matching the `AXObserverCallback` C signature. The refcon
/// carries an unretained `FinderSelectionResolver`; we bounce the call back
/// to the main actor so the handler can touch isolated state safely.
private let finderSelectionResolverAXCallback: AXObserverCallback = {
    _, _, notification, refcon in
    guard let refcon else { return }
    let resolver = Unmanaged<FinderSelectionResolver>
        .fromOpaque(refcon)
        .takeUnretainedValue()
    let notificationName = notification as String
    Task { @MainActor in
        resolver.handleAXNotification(notificationName)
    }
}
