import AppKit
import WebKit

private enum PreviewNavigationMode {
    case markdown
    case externalURL(URL)
}

enum MarkdownOpenWidthTierBehavior {
    case bestFitCurrentScreen
    case preserveCurrent
}

@MainActor
final class PreviewPanelController: NSObject, WKNavigationDelegate, NSWindowDelegate, PreviewPanelBridgeHost {
    nonisolated static let topChromeDragHeight: CGFloat = 58
    private static let sharedPreviewDocumentCache = PreviewDocumentCache()
    private static let sharedDocumentBridge = DocumentBridgeService()

    let panel: PreviewPanelWindow
    let webView: WKWebView
    let documentBridge: DocumentBridgeService = PreviewPanelController.sharedDocumentBridge

    private let contentContainer = NSView()
    private let localAssetSchemeHandler: LocalAssetSchemeHandler
    private let webBundleSchemeHandler: WebBundleSchemeHandler
    private let pinButton = NSButton()
    private var bridgeRouter: PreviewPanelBridgeRouter?

    private(set) var currentDocumentID: String?
    private(set) var currentURL: URL?
    private(set) var currentMarkdown: String?
    private var currentFingerprint: MarkdownDocumentFingerprint?
    private(set) var currentWireFingerprint: WireFingerprint?
    private(set) var currentRedactedPath: String?
    private var lastAnchorPoint = NSPoint(x: 0, y: 0)
    private var globalClickMonitor: Any?
    private var localClickMonitor: Any?
    private var lastHandledClickTimestamp: TimeInterval = 0
    private var lastHandledClickType: NSEvent.EventType?
    private var localKeyMonitor: Any?
    private var localScrollMonitor: Any?
    private(set) var widthTierIndex = 0
    private(set) var backgroundMode: MarkdownRenderer.BackgroundMode = .white
    private var interactionHot = false
    private var animationGeneration = 0
    private var previewDocumentCache: PreviewDocumentCache { Self.sharedPreviewDocumentCache }
    private(set) var shellLoaded = false
    private var shellLoadInFlight = false
    private var pendingOpenedSession: OpenedDocumentSession?
    private var pendingScrollDelta: CGFloat = 0
    private var scrollFlushScheduled = false
    private var navigationMode: PreviewNavigationMode = .markdown
    private var retainedPinnedPanels: [UUID: PreviewPanelController] = [:]
    private var activeChildPanelID: UUID?
    private var isPinnedManually = false
    private var isPinnedForChildLayer = false

    private let showAnimationDuration: TimeInterval = 0.27
    private let hideAnimationDuration: TimeInterval = 0.21
    private let resizeAnimationDuration: TimeInterval = 0.36

    var isVisible: Bool { panel.isVisible }
    var isEditing = false
    var pinned: Bool { isPinnedManually || isPinnedForChildLayer }
    var onOutsideClick: (() -> Void)?
    var onFrameChanged: ((CGRect?, Bool) -> Void)?
    var onDidHide: (() -> Void)?
    var onScrollInterceptionChanged: ((Bool) -> Void)?

    var isMarkdownNavigationMode: Bool {
        if case .markdown = navigationMode { return true }
        return false
    }

    private var activeVisibleChildPanel: PreviewPanelController? {
        guard let activeChildPanelID,
              let child = retainedPinnedPanels[activeChildPanelID],
              child.isVisible
        else { return nil }
        return child
    }

    override init() {
        let contentController = WKUserContentController()
        let configuration = WKWebViewConfiguration()
        let localHandler = LocalAssetSchemeHandler()
        let bundleHandler = WebBundleSchemeHandler()
        configuration.setURLSchemeHandler(localHandler, forURLScheme: LocalAssetSchemeHandler.scheme)
        configuration.setURLSchemeHandler(bundleHandler, forURLScheme: WebBundleSchemeHandler.scheme)
        contentController.addUserScript(ShellBridgeScript.makeStartUserScript())
        contentController.addUserScript(ShellBridgeScript.makeEndUserScript())
        configuration.userContentController = contentController
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false

        self.localAssetSchemeHandler = localHandler
        self.webBundleSchemeHandler = bundleHandler
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.setValue(false, forKey: "drawsBackground")

        panel = PreviewPanelWindow(
            contentRect: NSRect(x: 0, y: 0, width: CGFloat(MarkdownRenderer.widthTiers[0]), height: 680),
            styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        panel.hidesOnDeactivate = false
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isReleasedWhenClosed = false
        panel.isMovable = true
        panel.becomesKeyOnlyIfNeeded = false

        super.init()

        let router = PreviewPanelBridgeRouter(host: self)
        bridgeRouter = router
        panel.delegate = self
        panel.shouldStartTopChromeDrag = { [weak self] event in
            self?.shouldStartTopChromeDrag(for: event) ?? false
        }

        webView.navigationDelegate = self
        contentController.add(router, name: ShellBridgeScript.channelName)
        configureContentContainer()
        installClickMonitors()
        installKeyMonitors()
        installScrollMonitors()
        ensureShellLoaded()
        updatePinButtonAppearance()
    }

    func showMarkdown(
        fileURL: URL,
        near screenPoint: NSPoint,
        widthTierBehavior: MarkdownOpenWidthTierBehavior = .bestFitCurrentScreen,
        preferredFrame: NSRect? = nil
    ) {
        let selectedWidthTierIndex = resolvedWidthTierIndex(for: widthTierBehavior, near: screenPoint)
        widthTierIndex = selectedWidthTierIndex
        let normalizedURL = fileURL.standardizedFileURL

        let snapshot = previewDocumentCache.snapshot(
            for: normalizedURL,
            selectedWidthTierIndex: selectedWidthTierIndex,
            backgroundMode: backgroundMode
        ) ?? immediateSnapshot(fileURL: normalizedURL)

        guard let snapshot else {
            RuntimeLogger.log("Preview load failed for \(normalizedURL.path) using UTF-8.")
            hide(force: true)
            return
        }

        let session: OpenedDocumentSession
        do {
            session = try documentBridge.openLocalMarkdown(fileURL: snapshot.fileURL, via: .space)
        } catch {
            RuntimeLogger.log("Preview bridge open failed for \(snapshot.fileURL.path): \(error)")
            hide(force: true)
            return
        }

        previewDocumentCache.store(snapshot)
        navigationMode = .markdown
        setPinnedForChildLayer(false)
        currentDocumentID = session.documentId
        currentURL = session.fileURL
        currentMarkdown = session.markdown
        currentFingerprint = session.docFingerprint
        currentWireFingerprint = session.fingerprint
        currentRedactedPath = session.redactedPath
        lastAnchorPoint = screenPoint
        interactionHot = true
        localAssetSchemeHandler.setAllowedDocumentURL(session.fileURL)

        let targetFrame = preferredFrame ?? PreviewPanelPlacement.frameForPanel(near: screenPoint, widthTierIndex: widthTierIndex)
        deliverOpenedSession(session)

        if panel.isVisible {
            animatePanel(to: targetFrame, alpha: 1.0, duration: resizeAnimationDuration)
            panel.makeKey()
            panel.makeFirstResponder(webView)
        } else {
            presentPanel(at: targetFrame)
        }
        publishFrameChange()
        RuntimeLogger.log("Preview shown for \(session.redactedPath) widthTier=\(widthTierIndex)")
    }

    func showExternalURL(
        _ url: URL,
        near screenPoint: NSPoint? = nil,
        preferredFrame: NSRect? = nil
    ) {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
            RuntimeLogger.log("Blocked non-web external preview URL: \(url.absoluteString)")
            return
        }
        interactionHot = true
        navigationMode = .externalURL(url)
        setPinnedManually(false)
        setPinnedForChildLayer(false)
        clearDocumentState()
        shellLoaded = false
        shellLoadInFlight = false
        webView.alphaValue = 1.0

        let targetFrame = preferredFrame ?? PreviewPanelPlacement.frameForPanel(
            near: screenPoint ?? lastAnchorPoint,
            widthTierIndex: widthTierIndex
        )
        if panel.isVisible {
            if preferredFrame != nil {
                animatePanel(to: targetFrame, alpha: 1.0, duration: resizeAnimationDuration)
            }
            panel.makeKey()
            panel.makeFirstResponder(webView)
        } else {
            presentPanel(at: targetFrame)
        }

        webView.load(URLRequest(url: url))
        publishFrameChange()
    }

    func hide(force: Bool = false) {
        if isEditing && !force {
            RuntimeLogger.log("Preview hide ignored because inline edit mode is active.")
            return
        }
        guard currentURL != nil || panel.isVisible else { return }
        clearDocumentState()
        isEditing = false
        onScrollInterceptionChanged?(false)
        interactionHot = false
        navigationMode = .markdown
        dismissPanel()
        publishFrameChange()
        if force {
            let retainedPanels = retainedPinnedPanels.values
            retainedPinnedPanels.removeAll()
            retainedPanels.forEach { $0.hide(force: true) }
        }
        onDidHide?()
    }

    func scrollPreview(byExternalDelta delta: CGFloat) {
        if let activeVisibleChildPanel {
            activeVisibleChildPanel.scrollPreview(byExternalDelta: delta)
            return
        }
        guard panel.isVisible, !isEditing else { return }
        enqueueScrollPreview(delta)
    }

    func updateEditingState(_ editing: Bool) {
        isEditing = editing
        onScrollInterceptionChanged?(panel.isVisible && !editing)
        if editing { panel.makeKeyAndOrderFront(nil) }
    }

    func refreshAfterExternalOrBridgeSave(at url: URL) {
        guard let reloaded = try? MarkdownDocumentPolicy.load(fileURL: URL(fileURLWithPath: url.path)) else { return }
        currentMarkdown = reloaded.markdown
        currentFingerprint = reloaded.fingerprint
        currentWireFingerprint = DocumentBridgeService.wireFingerprint(from: reloaded.fingerprint)
        previewDocumentCache.invalidate(fileURL: url)
    }

    func adjustWidthTier(by delta: Int, syncWeb: Bool = true) {
        if let activeVisibleChildPanel {
            activeVisibleChildPanel.adjustWidthTier(by: delta, syncWeb: syncWeb)
            return
        }
        let nextIndex = MarkdownRenderer.clampedWidthTierIndex(widthTierIndex + delta)
        guard nextIndex != widthTierIndex else {
            if syncWeb { bridgeRouter?.emitShellState() }
            return
        }
        widthTierIndex = nextIndex
        let targetFrame = PreviewPanelPlacement.frameForPanel(near: lastAnchorPoint, widthTierIndex: widthTierIndex)
        if panel.isVisible {
            animatePanel(to: targetFrame, alpha: 1.0, duration: resizeAnimationDuration)
        } else {
            panel.setFrame(targetFrame, display: false)
        }
        if syncWeb { bridgeRouter?.emitShellState() }
    }

    func toggleBackgroundMode(syncWeb: Bool = true) {
        if let activeVisibleChildPanel {
            activeVisibleChildPanel.toggleBackgroundMode(syncWeb: syncWeb)
            return
        }
        backgroundMode = backgroundMode.opposite
        if syncWeb { bridgeRouter?.emitShellState() }
    }

    func setPinnedManually(_ pinned: Bool) {
        isPinnedManually = pinned
        updatePinButtonAppearance()
    }

    nonisolated static func topChromeDragRegion(windowSize: NSSize) -> NSRect {
        let clampedHeight = max(0, min(topChromeDragHeight, windowSize.height))
        return NSRect(
            x: 0,
            y: max(0, windowSize.height - clampedHeight),
            width: max(0, windowSize.width),
            height: clampedHeight
        )
    }

    nonisolated static func isPointInTopChromeDragRegion(_ point: NSPoint, windowSize: NSSize) -> Bool {
        topChromeDragRegion(windowSize: windowSize).contains(point)
    }

    nonisolated static func isPointInTopChromeDragRegion(
        _ point: NSPoint,
        windowSize: NSSize,
        excludedControlFrames: [NSRect]
    ) -> Bool {
        guard isPointInTopChromeDragRegion(point, windowSize: windowSize) else { return false }
        return !excludedControlFrames.contains { $0.contains(point) }
    }

    private func clearDocumentState() {
        currentDocumentID = nil
        currentURL = nil
        currentMarkdown = nil
        currentFingerprint = nil
        currentWireFingerprint = nil
        currentRedactedPath = nil
        pendingOpenedSession = nil
        localAssetSchemeHandler.setAllowedDocumentURL(nil)
    }

    private func immediateSnapshot(fileURL: URL) -> PreviewDocumentSnapshot? {
        try? PreviewDocumentLoader.load(
            fileURL: URL(fileURLWithPath: fileURL.path),
            selectedWidthTierIndex: widthTierIndex,
            backgroundMode: backgroundMode
        )
    }

    private func ensureShellLoaded() {
        if shellLoaded || shellLoadInFlight { return }
        if let bundleRoot = VendorAssetLoader.locateWebBundleDirectory() {
            webBundleSchemeHandler.setBundleRoot(bundleRoot)
            shellLoadInFlight = true
            webView.load(URLRequest(url: WebBundleSchemeHandler.entryURL))
            return
        }
        shellLoadInFlight = true
        webView.loadHTMLString(MarkdownRenderer.offlineFallbackHTML(), baseURL: nil)
    }

    private func deliverOpenedSession(_ session: OpenedDocumentSession) {
        guard shellLoaded else {
            pendingOpenedSession = session
            ensureShellLoaded()
            return
        }
        bridgeRouter?.deliverOpenedSession(session)
    }

    private func handleActivatedLink(_ url: URL) {
        if let localURL = localAssetSchemeHandler.resolvedFileURL(for: url) {
            handleActivatedLink(localURL)
            return
        }
        guard let scheme = url.scheme?.lowercased() else { return }
        if url.isFileURL, url.pathExtension.lowercased() == "md" || url.pathExtension.lowercased() == "markdown" {
            openMarkdownChildPanel(for: url)
            return
        }
        if scheme == "http" || scheme == "https" {
            openExternalChildPanel(for: url)
            return
        }
        if url.isFileURL,
           (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true {
            NSWorkspace.shared.open(url)
            return
        }
        if scheme == "mailto" {
            NSWorkspace.shared.open(url)
            return
        }
        RuntimeLogger.log("Blocked preview link scheme: \(scheme)")
    }

    private func openExternalChildPanel(for url: URL) {
        let child = makeChildPanel()
        child.showExternalURL(url, preferredFrame: PreviewPanelPlacement.offsetPinnedLinkFrame(from: panel.isVisible ? panel.frame : nil))
    }

    private func openMarkdownChildPanel(for url: URL) {
        let child = makeChildPanel()
        child.widthTierIndex = widthTierIndex
        let preferredFrame = PreviewPanelPlacement.offsetPinnedLinkFrame(from: panel.isVisible ? panel.frame : nil)
        let anchorPoint = panel.isVisible ? NSPoint(x: panel.frame.maxX, y: panel.frame.maxY) : NSEvent.mouseLocation
        child.showMarkdown(
            fileURL: url.standardizedFileURL,
            near: anchorPoint,
            widthTierBehavior: .preserveCurrent,
            preferredFrame: preferredFrame
        )
    }

    private func makeChildPanel() -> PreviewPanelController {
        let child = PreviewPanelController()
        let identifier = UUID()
        retainedPinnedPanels[identifier] = child
        activeChildPanelID = identifier
        setPinnedForChildLayer(true)
        child.onOutsideClick = { [weak child] in child?.hide() }
        child.onDidHide = { [weak self] in self?.handleChildPanelDidHide(identifier: identifier) }
        child.setPinnedManually(false)
        child.setPinnedForChildLayer(false)
        interactionHot = false
        return child
    }

    private func handleChildPanelDidHide(identifier: UUID) {
        retainedPinnedPanels.removeValue(forKey: identifier)
        if activeChildPanelID == identifier {
            activeChildPanelID = nil
            setPinnedForChildLayer(false)
            interactionHot = panel.isVisible
        }
    }

    private func collapseActiveChildLayerIfNeeded() {
        guard let activeChildPanelID, let child = retainedPinnedPanels[activeChildPanelID] else { return }
        child.hide()
    }

    private func installClickMonitors() {
        let mask: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        globalClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: mask) { [weak self] event in
            Task { @MainActor in self?.handlePotentialOutsideClick(event) }
        }
        localClickMonitor = NSEvent.addLocalMonitorForEvents(matching: mask) { [weak self] event in
            guard let self else { return event }
            Task { @MainActor in self.handlePotentialOutsideClick(event) }
            return event
        }
    }

    private func installKeyMonitors() {
        localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self else { return event }
            return self.handlePotentialHotKey(event, canConsume: true) ? nil : event
        }
    }

    private func installScrollMonitors() {
        localScrollMonitor = NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
            guard let self else { return event }
            return self.handlePotentialScroll(event, canConsume: true) ? nil : event
        }
    }

    private func configureContentContainer() {
        contentContainer.translatesAutoresizingMaskIntoConstraints = false
        webView.translatesAutoresizingMaskIntoConstraints = false
        pinButton.translatesAutoresizingMaskIntoConstraints = false
        panel.contentView = contentContainer
        contentContainer.addSubview(webView)
        contentContainer.addSubview(pinButton)

        pinButton.bezelStyle = .texturedRounded
        pinButton.isBordered = false
        pinButton.contentTintColor = .secondaryLabelColor
        pinButton.target = self
        pinButton.action = #selector(toggleManualPinning)
        pinButton.setButtonType(.momentaryPushIn)
        pinButton.focusRingType = .none

        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: contentContainer.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: contentContainer.trailingAnchor),
            webView.topAnchor.constraint(equalTo: contentContainer.topAnchor),
            webView.bottomAnchor.constraint(equalTo: contentContainer.bottomAnchor),
            pinButton.topAnchor.constraint(equalTo: contentContainer.topAnchor, constant: 14),
            pinButton.trailingAnchor.constraint(equalTo: contentContainer.trailingAnchor, constant: -16),
            pinButton.widthAnchor.constraint(equalToConstant: 24),
            pinButton.heightAnchor.constraint(equalToConstant: 24),
        ])
    }

    @objc
    private func toggleManualPinning() {
        setPinnedManually(!isPinnedManually)
        bridgeRouter?.emitShellState()
    }

    private func updatePinButtonAppearance() {
        let symbolName = pinned ? "pin.fill" : "pin.slash"
        if let image = NSImage(systemSymbolName: symbolName, accessibilityDescription: nil) {
            image.isTemplate = true
            pinButton.image = image
        }
        pinButton.contentTintColor = pinned ? .controlAccentColor : .secondaryLabelColor
    }

    private func setPinnedForChildLayer(_ pinned: Bool) {
        isPinnedForChildLayer = pinned
        updatePinButtonAppearance()
    }

    private func handlePotentialOutsideClick(_ event: NSEvent?) {
        guard panel.isVisible, !isEditing, !pinned else { return }
        if let event, isDuplicateClick(event: event) { return }
        guard !panel.frame.contains(NSEvent.mouseLocation) else { return }
        onOutsideClick?()
    }

    private func isDuplicateClick(event: NSEvent) -> Bool {
        let same = lastHandledClickType == event.type && abs(lastHandledClickTimestamp - event.timestamp) < 0.0001
        lastHandledClickTimestamp = event.timestamp
        lastHandledClickType = event.type
        return same
    }

    private func shouldStartTopChromeDrag(for event: NSEvent) -> Bool {
        guard event.type == .leftMouseDown,
              panel.isVisible,
              !isEditing,
              event.window === panel
        else { return false }
        let pinHitFrame = pinButton.frame.insetBy(dx: -6, dy: -6)
        return Self.isPointInTopChromeDragRegion(
            event.locationInWindow,
            windowSize: contentContainer.bounds.size,
            excludedControlFrames: [pinHitFrame]
        )
    }

    private func handlePotentialHotKey(_ event: NSEvent, canConsume: Bool) -> Bool {
        guard activeVisibleChildPanel == nil,
              panel.isVisible,
              !isEditing,
              interactionHot || panel.frame.contains(NSEvent.mouseLocation)
        else { return false }

        switch Int(event.keyCode) {
        case 123: adjustWidthTier(by: -1); return canConsume
        case 124: adjustWidthTier(by: 1); return canConsume
        case 125: scrollPreview(by: 84); return canConsume
        case 126: scrollPreview(by: -84); return canConsume
        case 48: toggleBackgroundMode(); return canConsume
        default: return false
        }
    }

    private func handlePotentialScroll(_ event: NSEvent, canConsume: Bool) -> Bool {
        guard activeVisibleChildPanel == nil,
              panel.isVisible,
              !isEditing,
              interactionHot || panel.frame.contains(NSEvent.mouseLocation)
        else { return false }
        if !canConsume && panel.frame.contains(NSEvent.mouseLocation) { return false }
        let delta = event.hasPreciseScrollingDeltas ? -event.scrollingDeltaY : -event.scrollingDeltaY * 10
        guard abs(delta) > 0.01 else { return false }
        enqueueScrollPreview(delta)
        return canConsume
    }

    private func scrollPreview(by delta: CGFloat) {
        if let activeVisibleChildPanel {
            activeVisibleChildPanel.scrollPreview(by: delta)
            return
        }
        let script = "window.__FASTMD_MACOS_BRIDGE__ && window.__FASTMD_MACOS_BRIDGE__.scrollBy(\(delta));"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    private func enqueueScrollPreview(_ delta: CGFloat) {
        pendingScrollDelta += delta
        guard !scrollFlushScheduled else { return }
        scrollFlushScheduled = true
        DispatchQueue.main.async { [weak self] in
            self?.flushScrollPreview()
        }
    }

    private func flushScrollPreview() {
        scrollFlushScheduled = false
        let delta = pendingScrollDelta
        pendingScrollDelta = 0
        guard abs(delta) > 0.01 else { return }
        scrollPreview(by: delta)
    }

    private func resolvedWidthTierIndex(for behavior: MarkdownOpenWidthTierBehavior, near point: NSPoint) -> Int {
        switch behavior {
        case .bestFitCurrentScreen: return PreviewPanelPlacement.bestFitWidthTierIndex(near: point)
        case .preserveCurrent: return widthTierIndex
        }
    }

    private func presentPanel(at targetFrame: NSRect) {
        animationGeneration += 1
        let generation = animationGeneration
        let startFrame = PreviewPanelPlacement.scaledFrame(targetFrame, scale: 0.985, yOffset: -8)

        panel.alphaValue = 0.0
        panel.setFrame(startFrame, display: false)
        panel.orderFrontRegardless()
        panel.makeKey()
        panel.makeFirstResponder(webView)

        NSAnimationContext.runAnimationGroup { context in
            context.duration = showAnimationDuration
            context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            panel.animator().alphaValue = 1.0
            panel.animator().setFrame(targetFrame, display: true)
        } completionHandler: { [weak self] in
            Task { @MainActor [weak self] in
                guard let self, generation == self.animationGeneration else { return }
                self.panel.alphaValue = 1.0
                self.panel.setFrame(targetFrame, display: true)
                self.publishFrameChange()
            }
        }
    }

    private func dismissPanel() {
        animationGeneration += 1
        let generation = animationGeneration
        let currentFrame = panel.frame
        let endFrame = PreviewPanelPlacement.scaledFrame(currentFrame, scale: 0.985, yOffset: -8)

        NSAnimationContext.runAnimationGroup { context in
            context.duration = hideAnimationDuration
            context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            panel.animator().alphaValue = 0.0
            panel.animator().setFrame(endFrame, display: true)
        } completionHandler: { [weak self] in
            Task { @MainActor [weak self] in
                guard let self, generation == self.animationGeneration else { return }
                self.panel.orderOut(nil)
                self.panel.alphaValue = 1.0
                self.panel.setFrame(currentFrame, display: false)
                self.publishFrameChange()
            }
        }
    }

    private func animatePanel(to targetFrame: NSRect, alpha: CGFloat, duration: TimeInterval) {
        animationGeneration += 1
        let generation = animationGeneration
        NSAnimationContext.runAnimationGroup { context in
            context.duration = duration
            context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            panel.animator().alphaValue = alpha
            panel.animator().setFrame(targetFrame, display: true)
        } completionHandler: { [weak self] in
            Task { @MainActor [weak self] in
                guard let self, generation == self.animationGeneration else { return }
                self.panel.alphaValue = alpha
                self.panel.setFrame(targetFrame, display: true)
                self.publishFrameChange()
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        shellLoadInFlight = false
        let currentURL = webView.url
        let isShell = currentURL?.scheme?.lowercased() == WebBundleSchemeHandler.scheme
            || (currentURL == nil && VendorAssetLoader.locateWebBundleDirectory() == nil)
        shellLoaded = isShell
        if isShell {
            navigationMode = .markdown
            if let pending = pendingOpenedSession {
                pendingOpenedSession = nil
                deliverOpenedSession(pending)
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        shellLoadInFlight = false
        RuntimeLogger.log("Preview web navigation failed: \(error)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        shellLoadInFlight = false
        RuntimeLogger.log("Preview provisional navigation failed: \(error)")
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else {
            decisionHandler(.cancel)
            return
        }
        if navigationAction.navigationType == .linkActivated {
            if scheme == "about" {
                decisionHandler(.allow)
                return
            }
            handleActivatedLink(url)
            decisionHandler(.cancel)
            return
        }
        switch navigationMode {
        case .markdown:
            let allowed = (scheme == WebBundleSchemeHandler.scheme && url.host?.lowercased() == WebBundleSchemeHandler.bundleHost)
                || scheme == "about"
            decisionHandler(allowed ? .allow : .cancel)
        case .externalURL:
            decisionHandler(scheme == "http" || scheme == "https" || scheme == "about" ? .allow : .cancel)
        }
    }

    func windowDidMove(_ notification: Notification) { publishFrameChange() }
    func windowDidResize(_ notification: Notification) { publishFrameChange() }
    func windowDidBecomeKey(_ notification: Notification) { collapseActiveChildLayerIfNeeded() }

    private func publishFrameChange() {
        onFrameChanged?(panel.isVisible ? panel.frame : nil, panel.isVisible)
        onScrollInterceptionChanged?(panel.isVisible && !isEditing)
    }
}
