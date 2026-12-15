import Foundation

public enum DiagramDualViewMode: String, CaseIterable, Codable, Equatable, Sendable {
    case graph
    case matrix
}

public enum DiagramBridgeAction: Equatable, Sendable {
    case pinchZoom(scale: Double)
    case treeFold(nodeID: String, collapsed: Bool?)
    case dualViewToggle(mode: DiagramDualViewMode?)
}

public enum DiagramBridgeDispatchStatus: String, Equatable, Sendable {
    case handled
    case rejectedReadOnly
    case rejectedInvalidWire
}

public struct DiagramBridgeSession: Equatable, Sendable {
    public static let minZoomScale = 0.5
    public static let maxZoomScale = 4.0

    public let isReadOnly: Bool
    public private(set) var zoomScale: Double
    public private(set) var collapsedNodeIDs: [String]
    public private(set) var dualViewMode: DiagramDualViewMode
    public private(set) var blockedRequestCount: Int
    public let networkRequestCount: Int

    public init(isReadOnly: Bool = true, zoomScale: Double = 1.0, collapsedNodeIDs: [String] = [], dualViewMode: DiagramDualViewMode = .graph) {
        self.isReadOnly = isReadOnly
        self.zoomScale = Self.clampZoom(zoomScale)
        self.collapsedNodeIDs = Array(Set(collapsedNodeIDs)).sorted()
        self.dualViewMode = dualViewMode
        self.blockedRequestCount = 0
        self.networkRequestCount = 0
    }

    public mutating func apply(_ action: DiagramBridgeAction) {
        switch action {
        case .pinchZoom(let scale):
            guard scale.isFinite else { return }
            zoomScale = Self.clampZoom(scale)
        case .treeFold(let nodeID, let collapsed):
            let id = nodeID.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !id.isEmpty else { return }
            var set = Set(collapsedNodeIDs)
            if collapsed ?? !set.contains(id) { set.insert(id) } else { set.remove(id) }
            collapsedNodeIDs = set.sorted()
        case .dualViewToggle(let mode):
            dualViewMode = mode ?? (dualViewMode == .graph ? .matrix : .graph)
        }
    }

    public mutating func recordBlockedRequest() {
        blockedRequestCount += 1
    }

    public func canDispatchBridgeMessage(_ message: [String: Any]) -> DiagramBridgeDispatchStatus {
        guard WireFormatCodec.validate(kind: .bridgeMessage, value: message).ok else {
            return .rejectedInvalidWire
        }
        let kind = message["kind"] as? String ?? ""
        let type = message["type"] as? String ?? ""
        if isReadOnly && ((kind == "request" && type == "saveDocument") || (kind == "event" && type == "sourcePatch")) {
            return .rejectedReadOnly
        }
        return .handled
    }

    private static func clampZoom(_ scale: Double) -> Double {
        min(maxZoomScale, max(minZoomScale, scale))
    }
}

public enum DiagramOfflineShellPolicy {
    public static let hostKind = "ios-wkwebview"
    public static let bridgeChannel = "fastmdBridge"
    public static let localScheme = "fastmd-local"
    public static let offlineCSP =
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: fastmd-local:; media-src 'self' data: blob: fastmd-local:; font-src 'self' data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

    public static let contentRuleListJSON = """
    [{"trigger":{"url-filter":"^(https?|wss?|ftp):.*"},"action":{"type":"block"}}]
    """

    public static func allowsNavigationURL(_ url: URL?, bundledRoot: URL?, isMainFrame: Bool = true) -> Bool {
        guard isMainFrame, let url, let scheme = url.scheme?.lowercased(), !scheme.isEmpty else {
            return false
        }
        if scheme == localScheme {
            guard let host = url.host?.lowercased(), !host.isEmpty else { return false }
            return !url.pathComponents.contains("..")
        }
        if scheme == "file", let bundledRoot {
            let rootPath = bundledRoot.standardizedFileURL.path
            return url.standardizedFileURL.path.hasPrefix(rootPath + "/")
        }
        return false
    }

    public static func renderShellHTML(title: String = "FastMD Diagram", bodyHTML: String = "<main id=\"diagram-root\" data-readonly=\"true\"></main>") -> String {
        let escapedTitle = escapeHTML(title)
        let escapedCSP = escapeHTML(offlineCSP)
        return """
        <!doctype html>
        <html lang="en">
        <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=4.0, user-scalable=yes">
        <meta http-equiv="Content-Security-Policy" content="\(escapedCSP)">
        <title>\(escapedTitle)</title>
        </head>
        <body>\(bodyHTML)</body>
        </html>
        """
    }

    private static func escapeHTML(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }
}

#if canImport(WebKit)
import WebKit

public final class DiagramLocalSchemeHandler: NSObject, WKURLSchemeHandler {
    public let bundledRoot: URL
    private static let allowedExtensions: Set<String> = ["html", "htm", "js", "mjs", "css", "woff", "woff2", "ttf", "otf", "svg", "png", "fm2"]

    public init(bundledRoot: URL) {
        self.bundledRoot = bundledRoot.standardizedFileURL
    }

    public func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url,
              let resolved = resolvedBundledFileURL(for: url),
              let data = try? Data(contentsOf: resolved) else {
            urlSchemeTask.didFailWithError(URLError(.noPermissionsToReadFile))
            return
        }
        let response = URLResponse(url: url, mimeType: mimeType(for: resolved.pathExtension.lowercased()), expectedContentLength: data.count, textEncodingName: "utf-8")
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    public func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    public func resolvedBundledFileURL(for url: URL) -> URL? {
        guard url.scheme?.lowercased() == DiagramOfflineShellPolicy.localScheme,
              !url.pathComponents.contains("..") else { return nil }
        let relativePath = ([url.host].compactMap { $0 } + url.pathComponents.filter { $0 != "/" }).joined(separator: "/")
        guard !relativePath.isEmpty else { return nil }
        let candidate = bundledRoot.appendingPathComponent(relativePath).standardizedFileURL
        guard candidate.path.hasPrefix(bundledRoot.path + "/"),
              Self.allowedExtensions.contains(candidate.pathExtension.lowercased()) else { return nil }
        return candidate
    }

    private func mimeType(for ext: String) -> String {
        switch ext {
        case "html", "htm": return "text/html"
        case "js", "mjs": return "application/javascript"
        case "css": return "text/css"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}

public final class DiagramBridgeCoordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    public let bundledRoot: URL?
    public private(set) var session: DiagramBridgeSession
    public var onAction: ((DiagramBridgeAction) -> Void)?

    public init(bundledRoot: URL? = nil, session: DiagramBridgeSession = DiagramBridgeSession()) {
        self.bundledRoot = bundledRoot?.standardizedFileURL
        self.session = session
    }

    public func handleBridgePayload(_ rawBody: Any) -> DiagramBridgeDispatchStatus {
        guard let dict = rawBody as? [String: Any] else { return .rejectedInvalidWire }
        let status = session.canDispatchBridgeMessage(dict)
        guard status == .handled else { return status }
        if (dict["type"] as? String) == "diagramAction", let payload = dict["payload"] as? [String: Any],
           let actionName = payload["action"] as? String {
            switch actionName {
            case "pinchZoom":
                if let num = payload["scale"] as? NSNumber, CFGetTypeID(num) != CFBooleanGetTypeID() {
                    apply(.pinchZoom(scale: num.doubleValue))
                }
            case "treeFold":
                if let nodeID = payload["nodeId"] as? String { apply(.treeFold(nodeID: nodeID, collapsed: payload["collapsed"] as? Bool)) }
            case "dualViewToggle":
                let mode = (payload["mode"] as? String).flatMap(DiagramDualViewMode.init(rawValue:))
                apply(.dualViewToggle(mode: mode))
            default: break
            }
        }
        return .handled
    }

    public func apply(_ action: DiagramBridgeAction) {
        session.apply(action)
        onAction?(action)
    }

    public func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let isMainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if DiagramOfflineShellPolicy.allowsNavigationURL(navigationAction.request.url, bundledRoot: bundledRoot, isMainFrame: isMainFrame) {
            decisionHandler(.allow)
        } else {
            session.recordBlockedRequest()
            decisionHandler(.cancel)
        }
    }

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == DiagramOfflineShellPolicy.bridgeChannel else { return }
        _ = handleBridgePayload(message.body)
    }
}

public enum DiagramWebViewConfigurationFactory {
    public static func makeConfiguration(coordinator: DiagramBridgeCoordinator, bundledRoot: URL? = nil, contentRuleList: WKContentRuleList? = nil) -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let controller = WKUserContentController()
        controller.add(coordinator, name: DiagramOfflineShellPolicy.bridgeChannel)
        if let contentRuleList { controller.add(contentRuleList) }
        config.userContentController = controller
        if let root = bundledRoot ?? coordinator.bundledRoot {
            config.setURLSchemeHandler(DiagramLocalSchemeHandler(bundledRoot: root), forURLScheme: DiagramOfflineShellPolicy.localScheme)
        }
        return config
    }

    public static func compileOfflineContentRuleList(completion: @escaping (WKContentRuleList?) -> Void) {
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "fastmd.ios.offline.diagram",
            encodedContentRuleList: DiagramOfflineShellPolicy.contentRuleListJSON
        ) { list, _ in completion(list) }
    }
}

#if canImport(UIKit)
import UIKit

@available(iOS 14.0, *)
public final class DiagramBridgeWebViewController: UIViewController {
    public let coordinator: DiagramBridgeCoordinator
    public private(set) var webView: WKWebView!

    public init(bundledRoot: URL? = nil, session: DiagramBridgeSession = DiagramBridgeSession()) {
        self.coordinator = DiagramBridgeCoordinator(bundledRoot: bundledRoot, session: session)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    public override func loadView() {
        let config = DiagramWebViewConfigurationFactory.makeConfiguration(coordinator: coordinator)
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = coordinator
        view.scrollView.minimumZoomScale = CGFloat(DiagramBridgeSession.minZoomScale)
        view.scrollView.maximumZoomScale = CGFloat(DiagramBridgeSession.maxZoomScale)
        self.webView = view
        self.view = view
    }

    public func loadOfflineShell(title: String = "FastMD Diagram", bodyHTML: String = "<main id=\"diagram-root\" data-readonly=\"true\"></main>") {
        let html = DiagramOfflineShellPolicy.renderShellHTML(title: title, bodyHTML: bodyHTML)
        let baseURL = URL(string: "\(DiagramOfflineShellPolicy.localScheme)://shell/index.html")
        webView.loadHTMLString(html, baseURL: baseURL)
    }
}
#endif
#endif
