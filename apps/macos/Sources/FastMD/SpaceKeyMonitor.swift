import AppKit
@preconcurrency import ApplicationServices
@preconcurrency import CoreGraphics
import Foundation

/// Thread-safe flag the Space tap callback reads synchronously to decide
/// whether an Esc press should be swallowed (only swallow when the preview
/// is visible). Separate from the selection snapshot because it reflects
/// FastMD's own state, not Finder's.
final class AtomicBool: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Bool

    init(_ initial: Bool) {
        self.value = initial
    }

    var current: Bool {
        lock.lock()
        defer { lock.unlock() }
        return value
    }

    func store(_ new: Bool) {
        lock.lock()
        defer { lock.unlock() }
        value = new
    }
}

/// Holds a `CFRunLoop` reference that the Space tap thread publishes once
/// the tap is installed, so the main actor can later call `CFRunLoopStop`
/// on the same loop to shut it down. The CF type itself is not `Sendable`,
/// so we wrap it in an unchecked-Sendable lock-protected box.
final class CFRunLoopBox: @unchecked Sendable {
    private let lock = NSLock()
    private var value: CFRunLoop?

    var current: CFRunLoop? {
        lock.lock()
        defer { lock.unlock() }
        return value
    }

    func store(_ new: CFRunLoop?) {
        lock.lock()
        defer { lock.unlock() }
        value = new
    }
}

/// Thread-safe frontmost application PID cache read by the event-tap callback
/// when macOS delivers a hardware keyDown whose `eventTargetUnixProcessID` is 0.
final class AtomicPid: @unchecked Sendable {
    private let lock = NSLock()
    private var value: pid_t

    init(_ initial: pid_t) {
        self.value = initial
    }

    var current: pid_t {
        lock.lock()
        defer { lock.unlock() }
        return value
    }

    func store(_ new: pid_t) {
        lock.lock()
        defer { lock.unlock() }
        value = new
    }
}

/// Holds the active `CFMachPort` so `.tapDisabledByTimeout` can re-enable it.
final class CFMachPortBox: @unchecked Sendable {
    private let lock = NSLock()
    private var value: CFMachPort?

    var current: CFMachPort? {
        lock.lock()
        defer { lock.unlock() }
        return value
    }

    func store(_ new: CFMachPort?) {
        lock.lock()
        defer { lock.unlock() }
        value = new
    }
}

/// CGEventTap wrapper that intercepts Space and Escape when the user is in
/// Finder and has a Markdown file selected.
///
/// Threading model:
///
/// - Public API (`start`, `stop`, `setPreviewVisible`) is @MainActor.
/// - The CGEventTap lives on a dedicated `Thread` with its own CFRunLoop,
///   so the tap callback never competes with WebKit, AppKit animation, AX
///   traffic, or file loading for the main thread. A slow main thread is
///   one of the documented ways the OS disables an event tap.
/// - The C callback reads only four thread-safe inputs:
///     1. `SelectionSnapshotHolder.current` — the Finder selection snapshot
///        refreshed from the main actor.
///     2. `AtomicBool.current` — FastMD's preview-visible flag.
///     3. `CGEvent` fields such as keyCode, flags, autorepeat, and the
///        event target PID.
///   No AX, AppleScript, or filesystem access runs on the tap thread.
/// - When the callback decides to act it dispatches back to the main queue
///   so the coordinator's @MainActor methods run in the right isolation.
///
/// Pass-through policy ("fail-open", per Codex review):
///
/// - Unless ALL of the following are true, Space passes through to whichever
///   app has the key: keyDown not autorepeat, no modifier flags, event
///   target PID matches Finder, Finder is not editing text, and selection
///   state is `.markdown`.
/// - Esc only swallows when preview is visible AND Finder is not editing
///   text. Never swallow Esc in a rename field, search field, or path bar.
@MainActor
final class SpaceKeyMonitor {
    nonisolated static let syntheticSpacePassThroughTag: Int64 = 0x464D_4453_5350_4143

    var onSpacePressed: (@MainActor (FinderSelectionSnapshot) -> Void)?
    var onSpaceNeedsLiveVerification: (@MainActor () -> Void)?
    var onEscapePressed: (@MainActor () -> Void)?
    var onPreviewScrollRequested: (@MainActor (CGFloat) -> Void)?
    var onFinderSelectionInput: (@MainActor () -> Void)?
    var onFinderMouseUp: (@MainActor () -> Void)?
    private let snapshotHolder: SelectionSnapshotHolder
    private let previewVisible = AtomicBool(false)
    private let previewScrollEnabled = AtomicBool(false)
    private let frontmostPid = AtomicPid(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)
    private let runLoopBox = CFRunLoopBox()
    nonisolated(unsafe) private var activationObserver: NSObjectProtocol?

    private var tapThread: Thread?
    private var isRunningFlag = false

    init(snapshotHolder: SelectionSnapshotHolder) {
        self.snapshotHolder = snapshotHolder
        let pidBox = frontmostPid
        activationObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification,
            object: nil,
            queue: .main
        ) { notification in
            let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            pidBox.store(app?.processIdentifier ?? 0)
        }
    }

    deinit {
        if let activationObserver {
            NSWorkspace.shared.notificationCenter.removeObserver(activationObserver)
        }
    }

    var isRunning: Bool { isRunningFlag }

    func setPreviewVisible(_ visible: Bool) {
        previewVisible.store(visible)
    }

    func setPreviewScrollEnabled(_ enabled: Bool) {
        previewScrollEnabled.store(enabled)
    }

    func start() {
        guard !isRunningFlag else { return }
        if !CGPreflightListenEventAccess() && !AccessibilityPermissionManager.isTrusted() {
            guard CGRequestListenEventAccess() else {
                RuntimeLogger.log(
                    "SpaceKeyMonitor: Input Monitoring and Accessibility permissions missing. Tap not started."
                )
                return
            }
        }

        frontmostPid.store(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)

        let context = SpaceKeyTapContext(
            snapshotHolder: snapshotHolder,
            previewVisible: previewVisible,
            previewScrollEnabled: previewScrollEnabled,
            frontmostPid: frontmostPid,
            onSpacePressed: { [weak self] snapshot in
                guard let self else { return }
                self.onSpacePressed?(snapshot)
            },
            onSpaceNeedsLiveVerification: { [weak self] in
                guard let self else { return }
                self.onSpaceNeedsLiveVerification?()
            },
            onEscapePressed: { [weak self] in
                guard let self else { return }
                self.onEscapePressed?()
            },
            onPreviewScrollRequested: { [weak self] delta in
                guard let self else { return }
                self.onPreviewScrollRequested?(delta)
            },
            onFinderSelectionInput: { [weak self] in
                guard let self else { return }
                self.onFinderSelectionInput?()
            },
            onFinderMouseUp: { [weak self] in
                guard let self else { return }
                self.onFinderMouseUp?()
            }
        )

        let box = runLoopBox
        let thread = Thread {
            Thread.current.name = "com.fastmd.space-tap"
            SpaceKeyMonitor.runTapLoop(context: context, runLoopBox: box)
        }
        thread.qualityOfService = QualityOfService.userInteractive
        tapThread = thread
        isRunningFlag = true
        thread.start()
        RuntimeLogger.log("SpaceKeyMonitor: tap thread launched")
    }

    func stop() {
        guard isRunningFlag else { return }
        isRunningFlag = false
        if let runLoop = runLoopBox.current {
            CFRunLoopStop(runLoop)
        }
        runLoopBox.store(nil)
        tapThread = nil
        RuntimeLogger.log("SpaceKeyMonitor: tap thread stopped")
    }

    // Runs on the dedicated tap thread. Creates the tap, publishes the run
    // loop reference via the thread-safe box so `stop()` can wake us, then
    // pumps the run loop until told to exit.
    private nonisolated static func runTapLoop(
        context: SpaceKeyTapContext,
        runLoopBox: CFRunLoopBox
    ) {
        let runLoop = CFRunLoopGetCurrent()

        // Retained: the SpaceKeyTapContext's lifetime is tied to the tap
        // thread. We release it once the run loop exits.
        let refcon = Unmanaged.passRetained(context).toOpaque()

        let eventsOfInterest = (1 << CGEventType.keyDown.rawValue)
            | (1 << CGEventType.scrollWheel.rawValue)
            | (1 << CGEventType.leftMouseDown.rawValue)
            | (1 << CGEventType.leftMouseUp.rawValue)
            | (1 << CGEventType.rightMouseDown.rawValue)
            | (1 << CGEventType.rightMouseUp.rawValue)
            | (1 << CGEventType.otherMouseDown.rawValue)
            | (1 << CGEventType.otherMouseUp.rawValue)
            | (1 << CGEventType.tapDisabledByTimeout.rawValue)
            | (1 << CGEventType.tapDisabledByUserInput.rawValue)

        guard let tap = CGEvent.tapCreate(
            tap: .cgAnnotatedSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: CGEventMask(eventsOfInterest),
            callback: spaceKeyTapCallback,
            userInfo: refcon
        ) ?? CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: CGEventMask(eventsOfInterest),
            callback: spaceKeyTapCallback,
            userInfo: refcon
        ) else {
            RuntimeLogger.log(
                "SpaceKeyMonitor: CGEvent.tapCreate returned nil (Input Monitoring or Accessibility probably missing)"
            )
            Unmanaged<SpaceKeyTapContext>.fromOpaque(refcon).release()
            return
        }

        context.tapPortBox.store(tap)
        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        CFRunLoopAddSource(runLoop, source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)

        runLoopBox.store(runLoop)
        RuntimeLogger.log("SpaceKeyMonitor: tap created, entering run loop")
        CFRunLoopRun()
        RuntimeLogger.log("SpaceKeyMonitor: run loop exited")

        CFRunLoopRemoveSource(runLoop, source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: false)
        context.tapPortBox.store(nil)
        Unmanaged<SpaceKeyTapContext>.fromOpaque(refcon).release()
    }

    /// Re-posts a plain Space press to Finder after live verification confirms the
    /// selection is not a Markdown file (or Finder is editing text). Tagged with
    /// `syntheticSpacePassThroughTag` so our tap passes it straight through.
    static func repostPassThroughSpace(toFinderPid finderPid: pid_t) {
        guard finderPid != 0,
              NSWorkspace.shared.frontmostApplication?.processIdentifier == finderPid
        else { return }
        let source = CGEventSource(stateID: .hidSystemState)
        guard let down = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(spaceKeyCode), keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(spaceKeyCode), keyDown: false)
        else { return }
        down.flags = []
        up.flags = []
        down.setIntegerValueField(.eventSourceUserData, value: syntheticSpacePassThroughTag)
        up.setIntegerValueField(.eventSourceUserData, value: syntheticSpacePassThroughTag)
        down.post(tap: .cgSessionEventTap)
        up.post(tap: .cgSessionEventTap)
    }
}

// MARK: - Tap context and C callback

/// Minimal bundle of state the C callback needs. Held alive via a retained
/// Unmanaged pointer so the callback can read it without crossing actor
/// boundaries.
private final class SpaceKeyTapContext: @unchecked Sendable {
    let snapshotHolder: SelectionSnapshotHolder
    let previewVisible: AtomicBool
    let previewScrollEnabled: AtomicBool
    let frontmostPid: AtomicPid
    let tapPortBox = CFMachPortBox()
    let onSpacePressed: @MainActor (FinderSelectionSnapshot) -> Void
    let onSpaceNeedsLiveVerification: @MainActor () -> Void
    let onEscapePressed: @MainActor () -> Void
    let onPreviewScrollRequested: @MainActor (CGFloat) -> Void
    let onFinderSelectionInput: @MainActor () -> Void
    let onFinderMouseUp: @MainActor () -> Void

    init(
        snapshotHolder: SelectionSnapshotHolder,
        previewVisible: AtomicBool,
        previewScrollEnabled: AtomicBool,
        frontmostPid: AtomicPid,
        onSpacePressed: @escaping @MainActor (FinderSelectionSnapshot) -> Void,
        onSpaceNeedsLiveVerification: @escaping @MainActor () -> Void,
        onEscapePressed: @escaping @MainActor () -> Void,
        onPreviewScrollRequested: @escaping @MainActor (CGFloat) -> Void,
        onFinderSelectionInput: @escaping @MainActor () -> Void,
        onFinderMouseUp: @escaping @MainActor () -> Void
    ) {
        self.snapshotHolder = snapshotHolder
        self.previewVisible = previewVisible
        self.previewScrollEnabled = previewScrollEnabled
        self.frontmostPid = frontmostPid
        self.onSpacePressed = onSpacePressed
        self.onSpaceNeedsLiveVerification = onSpaceNeedsLiveVerification
        self.onEscapePressed = onEscapePressed
        self.onPreviewScrollRequested = onPreviewScrollRequested
        self.onFinderSelectionInput = onFinderSelectionInput
        self.onFinderMouseUp = onFinderMouseUp
    }
}

private let spaceKeyCode: Int64 = 49
private let escapeKeyCode: Int64 = 53

private let modifierMask: CGEventFlags = [
    .maskCommand,
    .maskAlternate,
    .maskControl,
    .maskShift,
    .maskSecondaryFn,
]

private func isEventTargetingFinder(
    _ event: CGEvent,
    finderPid: pid_t,
    frontmostPid: pid_t
) -> Bool {
    guard finderPid != 0 else { return false }
    let targetPid = event.getIntegerValueField(.eventTargetUnixProcessID)
    if targetPid != 0 {
        return targetPid == Int64(finderPid)
    }
    return frontmostPid == finderPid
}

/// C callback. Runs on the tap thread. Keep it allocation-free and
/// allocation-adjacent-free: the OS will disable a slow tap.
private let spaceKeyTapCallback: CGEventTapCallBack = {
    _, type, event, refcon in

    // Tap lifecycle events — re-enable ourselves after a timeout and
    // bail on explicit user disable.
    if type == .tapDisabledByTimeout {
        if let refcon {
            let ctx = Unmanaged<SpaceKeyTapContext>
                .fromOpaque(refcon)
                .takeUnretainedValue()
            if let port = ctx.tapPortBox.current {
                CGEvent.tapEnable(tap: port, enable: true)
            }
        }
        return Unmanaged.passUnretained(event)
    }
    if type == .tapDisabledByUserInput {
        return Unmanaged.passUnretained(event)
    }
    guard let refcon else {
        return Unmanaged.passUnretained(event)
    }
    let ctx = Unmanaged<SpaceKeyTapContext>
        .fromOpaque(refcon)
        .takeUnretainedValue()

    if type == .leftMouseDown || type == .rightMouseDown || type == .otherMouseDown {
        let snapshot = ctx.snapshotHolder.current
        if isEventTargetingFinder(event, finderPid: snapshot.finderPid, frontmostPid: ctx.frontmostPid.current) {
            ctx.snapshotHolder.invalidateSelection()
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    ctx.onFinderSelectionInput()
                }
            }
        }
        return Unmanaged.passUnretained(event)
    }

    if type == .leftMouseUp || type == .rightMouseUp || type == .otherMouseUp {
        let snapshot = ctx.snapshotHolder.current
        if snapshot.finderPid != 0 {
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    ctx.onFinderMouseUp()
                }
            }
        }
        return Unmanaged.passUnretained(event)
    }

    if type == .scrollWheel {
        let snapshot = ctx.snapshotHolder.current
        guard ctx.previewScrollEnabled.current,
              snapshot.finderPid != 0,
              !snapshot.blocksPreviewTriggers
        else {
            return Unmanaged.passUnretained(event)
        }

        guard isEventTargetingFinder(event, finderPid: snapshot.finderPid, frontmostPid: ctx.frontmostPid.current) else {
            return Unmanaged.passUnretained(event)
        }

        let isContinuous = event.getIntegerValueField(.scrollWheelEventIsContinuous) != 0
        let rawDelta: CGFloat
        if isContinuous {
            rawDelta = -CGFloat(event.getIntegerValueField(.scrollWheelEventPointDeltaAxis1))
        } else {
            rawDelta = -CGFloat(event.getIntegerValueField(.scrollWheelEventDeltaAxis1)) * 10
        }

        guard abs(rawDelta) > 0.01 else {
            return Unmanaged.passUnretained(event)
        }

        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                ctx.onPreviewScrollRequested(rawDelta)
            }
        }
        return nil
    }

    if type != .keyDown {
        return Unmanaged.passUnretained(event)
    }

    if event.getIntegerValueField(.eventSourceUserData) == SpaceKeyMonitor.syntheticSpacePassThroughTag {
        return Unmanaged.passUnretained(event)
    }

    let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
    let snapshot = ctx.snapshotHolder.current
    if snapshot.finderPid == 0 {
        return Unmanaged.passUnretained(event)
    }

    // Only act when Finder is the event target, i.e. the frontmost key app.
    guard isEventTargetingFinder(event, finderPid: snapshot.finderPid, frontmostPid: ctx.frontmostPid.current) else {
        return Unmanaged.passUnretained(event)
    }

    if keyCode != spaceKeyCode && keyCode != escapeKeyCode {
        ctx.snapshotHolder.invalidateSelection()
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                ctx.onFinderSelectionInput()
            }
        }
        return Unmanaged.passUnretained(event)
    }

    // Filter auto-repeat so holding Space does not flap the toggle.
    if event.getIntegerValueField(.keyboardEventAutorepeat) != 0 {
        return Unmanaged.passUnretained(event)
    }

    // Any modifier (Cmd, Ctrl, Opt, Fn) — let the OS handle Cmd+Space etc.
    if !event.flags.intersection(modifierMask).isEmpty {
        if keyCode == spaceKeyCode {
            let rawFlags = event.flags.rawValue
            DispatchQueue.main.async {
                RuntimeLogger.log("SpaceKeyMonitor: pass-through Space (modifiers flags=0x\(String(rawFlags, radix: 16)))")
            }
        }
        return Unmanaged.passUnretained(event)
    }

    if snapshot.blocksPreviewTriggers {
        if keyCode == spaceKeyCode {
            DispatchQueue.main.async {
                RuntimeLogger.log("SpaceKeyMonitor: pass-through Space (Finder text editing active)")
            }
        }
        return Unmanaged.passUnretained(event)
    }

    if keyCode == spaceKeyCode {
        if case .markdown = snapshot.state {
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    ctx.onSpacePressed(snapshot)
                }
            }
            return nil
        }
        // Swallow Space immediately so Finder Quick Look never beats FastMD on a
        // fresh click or app switch; live verification will open FastMD for Markdown
        // or re-post tagged Space directly to Finder for non-Markdown items.
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                ctx.onSpaceNeedsLiveVerification()
            }
        }
        return nil
    }

    if keyCode == escapeKeyCode {
        // Only swallow Esc when the preview is visible; otherwise Esc may
        // be needed by Finder for other purposes and we must not steal it.
        guard ctx.previewVisible.current else {
            return Unmanaged.passUnretained(event)
        }
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                ctx.onEscapePressed()
            }
        }
        return nil
    }

    return Unmanaged.passUnretained(event)
}
