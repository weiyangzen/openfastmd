import AppKit
import WebKit

enum MarkdownOpenWidthTierBehavior {
    case bestFitCurrentScreen
    case preserveCurrent
}

enum PreviewWindowLifecycle: Equatable, Sendable {
    case creating
    case visible
    case hiding
    case disposed
}

@MainActor
final class PreviewPanelController: NSObject, WKNavigationDelegate, NSWindowDelegate, PreviewPanelBridgeHost {
    private static let sharedPreviewDocumentCache = PreviewDocumentCache()

    let windowID = UUID()
    let sessionID = UUID()
    let launchKind: ShellLaunchKind
    let parentID: UUID?
    let panel: PreviewPanelWindow
    let webView: WKWebView
    let documentBridge: DocumentBridgeService
    weak var registry: PreviewWindowRegistry?

    private let contentContainer = NSView()
    private let localAssetSchemeHandler: LocalAssetSchemeHandler
    private let webBundleSchemeHandler: WebBundleSchemeHandler
    private let headless: Bool
    private var bridgeRouter: PreviewPanelBridgeRouter?

    private(set) var lifecycle: PreviewWindowLifecycle = .creating
    private(set) var authorizedRoot: URL?
    private(set) var currentDocumentID: String?
    private(set) var currentURL: URL?
    private(set) var currentMarkdown: String?
    private var currentFingerprint: MarkdownDocumentFingerprint?
    private(set) var currentWireFingerprint: WireFingerprint?
    private(set) var currentRedactedPath: String?
    private(set) var initialFragment: String = ""
    private(set) var revision: UInt64 = 0
    private(set) var seq: UInt64 = 0
    private(set) var widthTierIndex = 0
    private(set) var backgroundMode: MarkdownRenderer.BackgroundMode = .white
    private(set) var pinned = false
    private(set) var shellLoaded = false
    private(set) var isEditing = false
    private(set) var isDirty = false
    private(set) var isSaving = false
    var modalDepth = 0

    let saveCopyStore = SaveCopySessionStore()
    let requestCache = ShellRequestCache()

    private var lastAnchorPoint = NSPoint(x: 0, y: 0)
    private var animationGeneration = 0
    private var shellLoadInFlight = false
    private var pendingOpenedSession: OpenedDocumentSession?
    private var pendingScrollDelta: CGFloat = 0
    private var scrollFlushScheduled = false

    private let showAnimationDuration: TimeInterval = 0.27
    private let hideAnimationDuration: TimeInterval = 0.21
    private let resizeAnimationDuration: TimeInterval = 0.36

    var isVisible: Bool { lifecycle == .visible }
    var isDisposed: Bool { lifecycle == .disposed }
    var isMarkdownNavigationMode: Bool { true }

    var shellCapabilities: ShellCapabilitiesV2 {
        ShellCapabilitiesV2(
            canPin: true,
            canOpenNested: authorizedRoot != nil,
            canResize: true,
            canSaveCopy: true
        )
    }

    init(
        registry: PreviewWindowRegistry? = nil,
        documentBridge: DocumentBridgeService = DocumentBridgeService(),
        launchKind: ShellLaunchKind = .explicit,
        parentID: UUID? = nil,
        authorizedRoot: URL? = nil,
        headless: Bool = false
    ) {
        self.registry = registry
        self.documentBridge = documentBridge
        self.launchKind = launchKind
        self.parentID = parentID
        self.authorizedRoot = authorizedRoot?.standardizedFileURL.resolvingSymlinksInPath()
        self.headless = headless

        let contentController = WKUserContentController()
        let configuration = WKWebViewConfiguration()
        let localHandler = LocalAssetSchemeHandler()
        let bundleHandler = WebBundleSchemeHandler()
        configuration.setURLSchemeHandler(localHandler, forURLScheme: LocalAssetSchemeHandler.scheme)
        configuration.setURLSchemeHandler(bundleHandler, forURLScheme: WebBundleSchemeHandler.scheme)
        contentController.addUserScript(ShellBridgeScript.makeStartUserScript())
        configuration.userContentController = contentController
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false

        self.localAssetSchemeHandler = localHandler
        self.webBundleSchemeHandler = bundleHandler
        self.webView = WKWebView(frame: .zero, configuration: configuration)
        self.webView.setValue(false, forKey: "drawsBackground")

        self.panel = PreviewPanelWindow(
            contentRect: NSRect(x: 0, y: 0, width: CGFloat(MarkdownRenderer.widthTiers[0]), height: 680),
            styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        // Start unpinned at normal window level so every peer starts clean and independent.
        self.panel.isFloatingPanel = false
        self.panel.level = .normal
        self.panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        self.panel.hidesOnDeactivate = false
        self.panel.titleVisibility = .hidden
        self.panel.titlebarAppearsTransparent = true
        self.panel.isReleasedWhenClosed = false
        self.panel.isMovable = true
        self.panel.becomesKeyOnlyIfNeeded = false

        super.init()

        let router = PreviewPanelBridgeRouter(host: self)
        self.bridgeRouter = router
        self.panel.delegate = self
        self.panel.onCancelOperation = { [weak self] in
            guard let self else { return }
            _ = self.registry?.dismiss(id: self.windowID, reason: .escape, force: false)
        }
        self.webView.navigationDelegate = self
        contentController.add(router, name: ShellBridgeScript.channelName)
        configureContentContainer()
        if !headless {
            ensureShellLoaded()
        }
    }

    var routerForTesting: PreviewPanelBridgeRouter? { bridgeRouter }

    func applyInitialAppearance(widthTierIndex: Int, backgroundMode: MarkdownRenderer.BackgroundMode) {
        self.widthTierIndex = MarkdownRenderer.clampedWidthTierIndex(widthTierIndex)
        self.backgroundMode = backgroundMode
    }

    @discardableResult
    func openMarkdown(
        fileURL: URL,
        near screenPoint: NSPoint,
        via: WireOpenVia = .space,
        widthTierBehavior: MarkdownOpenWidthTierBehavior = .bestFitCurrentScreen,
        preferredFrame: NSRect? = nil,
        initialFragment: String = ""
    ) -> Bool {
        guard !isDisposed else { return false }
        let selectedWidthTierIndex = resolvedWidthTierIndex(for: widthTierBehavior, near: screenPoint)
        widthTierIndex = selectedWidthTierIndex
        let normalizedURL = fileURL.standardizedFileURL

        let snapshot = Self.sharedPreviewDocumentCache.snapshot(
            for: normalizedURL,
            selectedWidthTierIndex: selectedWidthTierIndex,
            backgroundMode: backgroundMode
        ) ?? immediateSnapshot(fileURL: normalizedURL)

        guard let snapshot else {
            RuntimeLogger.log("Preview load failed for \(normalizedURL.path) using UTF-8.")
            return false
        }

        let session: OpenedDocumentSession
        do {
            session = try documentBridge.openLocalMarkdown(fileURL: snapshot.fileURL, via: via)
        } catch {
            RuntimeLogger.log("Preview bridge open failed for \(snapshot.fileURL.path): \(error)")
            return false
        }

        Self.sharedPreviewDocumentCache.store(snapshot)
        if authorizedRoot == nil {
            authorizedRoot = session.fileURL.deletingLastPathComponent().standardizedFileURL.resolvingSymlinksInPath()
        }
        currentDocumentID = session.documentId
        currentURL = session.fileURL
        currentMarkdown = session.markdown
        currentFingerprint = session.docFingerprint
        currentWireFingerprint = session.fingerprint
        currentRedactedPath = session.redactedPath
        self.initialFragment = initialFragment
        revision += 1
        seq += 1
        saveCopyStore.invalidateForRevisionChange(newRevision: revision)
        lastAnchorPoint = screenPoint
        localAssetSchemeHandler.setAllowedDocumentURL(session.fileURL)

        let targetFrame = preferredFrame ?? PreviewPanelPlacement.frameForPanel(
            near: screenPoint,
            widthTierIndex: widthTierIndex
        )
        lifecycle = .visible

        if headless {
            panel.setFrame(targetFrame, display: false)
        } else {
            deliverOpenedSession(session)
            if panel.isVisible {
                animatePanel(to: targetFrame, alpha: 1.0, duration: resizeAnimationDuration)
                panel.makeKey()
                panel.makeFirstResponder(webView)
            } else {
                presentPanel(at: targetFrame)
            }
        }
        RuntimeLogger.log("Preview shown id=\(windowID.uuidString) doc=\(session.redactedPath) widthTier=\(widthTierIndex)")
        return true
    }

    func applyNativePin(_ desired: Bool) -> Result<(pinned: Bool, seq: UInt64), ShellErrorCode> {
        guard !isDisposed else { return .failure(.stale) }
        let targetLevel: NSWindow.Level = desired ? .floating : .normal
        panel.isFloatingPanel = desired
        panel.level = targetLevel
        let actualPinned = panel.level == .floating
        guard actualPinned == desired else {
            // Restore previous verified level on refusal.
            let prevLevel: NSWindow.Level = pinned ? .floating : .normal
            panel.isFloatingPanel = pinned
            panel.level = prevLevel
            return .failure(.unsupported)
        }
        pinned = actualPinned
        seq += 1
        return .success((pinned: pinned, seq: seq))
    }

    func advanceSeq() -> UInt64 {
        seq += 1
        return seq
    }

    func updateEditingState(editing: Bool, dirty: Bool, saving: Bool) {
        isEditing = editing
        isDirty = dirty
        isSaving = saving
        if editing && !headless {
            panel.makeKeyAndOrderFront(nil)
        }
    }

    func adjustWidthTier(by delta: Int, syncWeb: Bool = true) {
        let nextIndex = MarkdownRenderer.clampedWidthTierIndex(widthTierIndex + delta)
        widthTierIndex = nextIndex
        let targetFrame = panel.isVisible
            ? PreviewPanelPlacement.frameResizingAround(panel.frame, widthTierIndex: widthTierIndex)
            : PreviewPanelPlacement.frameForPanel(near: lastAnchorPoint, widthTierIndex: widthTierIndex)
        if headless {
            panel.setFrame(targetFrame, display: false)
        } else if panel.isVisible {
            animatePanel(to: targetFrame, alpha: 1.0, duration: resizeAnimationDuration)
        } else {
            panel.setFrame(targetFrame, display: false)
        }
        if syncWeb {
            seq += 1
            bridgeRouter?.emitShellState()
        }
    }

    func toggleBackgroundMode(syncWeb: Bool = true) {
        backgroundMode = backgroundMode.opposite
        if syncWeb {
            seq += 1
            bridgeRouter?.emitShellState()
        }
    }

    func scrollPreview(byExternalDelta delta: CGFloat) {
        guard isVisible, !isEditing else { return }
        enqueueScrollPreview(delta)
    }

    func refreshAfterExternalOrBridgeSave(at url: URL) {
        guard let reloaded = try? MarkdownDocumentPolicy.load(fileURL: URL(fileURLWithPath: url.path)) else { return }
        currentMarkdown = reloaded.markdown
        currentFingerprint = reloaded.fingerprint
        currentWireFingerprint = DocumentBridgeService.wireFingerprint(from: reloaded.fingerprint)
        revision += 1
        seq += 1
        saveCopyStore.invalidateForRevisionChange(newRevision: revision)
        Self.sharedPreviewDocumentCache.invalidate(fileURL: url)
        bridgeRouter?.emitShellState()
    }

    func dismissAndDispose() {
        guard lifecycle != .disposed else { return }
        lifecycle = .hiding
        clearDocumentState()
        isEditing = false
        isDirty = false
        isSaving = false
        saveCopyStore.invalidateAll()
        requestCache.clear()
        if headless || !panel.isVisible {
            panel.orderOut(nil)
            dispose()
        } else {
            dismissPanelAndDispose()
        }
    }

    func dispose() {
        lifecycle = .disposed
        animationGeneration += 1
        saveCopyStore.invalidateAll()
        requestCache.clear()
        clearDocumentState()
        panel.delegate = nil
        panel.onCancelOperation = nil
        webView.navigationDelegate = nil
        webView.configuration.userContentController.removeScriptMessageHandler(forName: ShellBridgeScript.channelName)
        bridgeRouter = nil
    }

    var actualLogicalWidth: Int {
        let frameWidth = Int(panel.frame.width.rounded())
        return frameWidth > 0 ? frameWidth : MarkdownRenderer.widthTiers[widthTierIndex]
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        shellLoadInFlight = false
        let currentURL = webView.url
        let isShell = currentURL?.scheme?.lowercased() == WebBundleSchemeHandler.scheme
            || (currentURL == nil && VendorAssetLoader.locateWebBundleDirectory() == nil)
        shellLoaded = isShell
        if isShell, let pending = pendingOpenedSession {
            pendingOpenedSession = nil
            deliverOpenedSession(pending)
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
        // Only allow initial local shell loading; all link clicks are mediated through the JS bridge
        // and cancelled at WKNavigationDelegate so untrusted navigations/downloads/popups never run.
        if navigationAction.navigationType == .linkActivated {
            decisionHandler(.cancel)
            return
        }
        let isShell = (scheme == WebBundleSchemeHandler.scheme && url.host?.lowercased() == WebBundleSchemeHandler.bundleHost)
            || scheme == "about"
        decisionHandler(isShell ? .allow : .cancel)
    }

    // MARK: - NSWindowDelegate

    func windowDidBecomeKey(_ notification: Notification) {
        registry?.windowDidBecomeKey(id: windowID)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if isEditing || isDirty || isSaving {
            return false
        }
        _ = registry?.dismiss(id: windowID, reason: .escape, force: false)
        return false
    }

    // MARK: - Private helpers

    private func configureContentContainer() {
        contentContainer.translatesAutoresizingMaskIntoConstraints = false
        webView.translatesAutoresizingMaskIntoConstraints = false
        panel.contentView = contentContainer
        contentContainer.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: contentContainer.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: contentContainer.trailingAnchor),
            webView.topAnchor.constraint(equalTo: contentContainer.topAnchor),
            webView.bottomAnchor.constraint(equalTo: contentContainer.bottomAnchor),
        ])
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

    private func resolvedWidthTierIndex(for behavior: MarkdownOpenWidthTierBehavior, near point: NSPoint) -> Int {
        switch behavior {
        case .bestFitCurrentScreen: return PreviewPanelPlacement.bestFitWidthTierIndex(near: point)
        case .preserveCurrent: return widthTierIndex
        }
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
        guard abs(delta) > 0.01, !isDisposed else { return }
        let script = "window.__FASTMD_MACOS_BRIDGE__ && window.__FASTMD_MACOS_BRIDGE__.scrollBy(\(delta));"
        webView.evaluateJavaScript(script, completionHandler: nil)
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
                guard let self, generation == self.animationGeneration, !self.isDisposed else { return }
                self.panel.alphaValue = 1.0
                self.panel.setFrame(targetFrame, display: true)
            }
        }
    }

    private func dismissPanelAndDispose() {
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
                self.dispose()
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
                guard let self, generation == self.animationGeneration, !self.isDisposed else { return }
                self.panel.alphaValue = alpha
                self.panel.setFrame(targetFrame, display: true)
            }
        }
    }
}
