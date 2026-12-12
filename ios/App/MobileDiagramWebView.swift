import FastMDMobileCore
import Foundation
import SwiftUI
import UIKit
import WebKit

enum MobileWebBundleLocator {
    static func bundleDirectory(in bundle: Bundle = .main) -> URL? {
        guard let url = bundle.url(forResource: "WebBundle", withExtension: nil) else {
            return nil
        }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory),
              isDirectory.boolValue else {
            return nil
        }
        return url
    }

    static func entry(in bundle: Bundle = .main) -> (bundledRoot: URL, requestURL: URL)? {
        guard let webBundleURL = bundleDirectory(in: bundle) else {
            return nil
        }
        let fm = FileManager.default
        let entryFiles = ["diagram.html", "index.html"]
        guard let entryFile = entryFiles.first(where: {
            fm.fileExists(atPath: webBundleURL.appendingPathComponent($0).path)
        }) else {
            return nil
        }
        let bundledRoot = webBundleURL.deletingLastPathComponent()
        let folderName = webBundleURL.lastPathComponent
        guard let requestURL = URL(string: "\(DiagramOfflineShellPolicy.localScheme)://\(folderName)/\(entryFile)") else {
            return nil
        }
        return (bundledRoot, requestURL)
    }
}

struct DiagramStructuralEdge: Equatable {
    let source: String
    let target: String
    let label: String
}

struct DiagramStructuralPreview: Equatable {
    let headerSummary: String
    let hasMallardMetadata: Bool
    let nodes: [String]
    let edges: [DiagramStructuralEdge]
    let bodyLines: [String]

    static func parse(fence: ExtractedDiagramFence) -> DiagramStructuralPreview {
        let split = DiagramFenceCodec.splitFrontmatter(in: fence.source)
        let lines = split.bodySource
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        let headerSummary = lines.first ?? fence.lang.rawValue

        var nodes: [String] = []
        var edges: [DiagramStructuralEdge] = []
        let arrowTokens = ["-->", "->", "-.->", "==>", "--o", "-->|"]

        func addNode(_ raw: String) {
            let clean = raw
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
            guard !clean.isEmpty, !nodes.contains(clean) else { return }
            nodes.append(clean)
        }

        for line in lines.dropFirst() {
            if let token = arrowTokens.first(where: { line.contains($0) }),
               let range = line.range(of: token) {
                let lhs = String(line[..<range.lowerBound])
                    .split(separator: ":")
                    .first.map(String.init) ?? ""
                let rhsRaw = String(line[range.upperBound...])
                let rhs = rhsRaw
                    .components(separatedBy: "|").last?
                    .components(separatedBy: ":").first?
                    .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let lhsToken = lhs.trimmingCharacters(in: .whitespacesAndNewlines)
                if !lhsToken.isEmpty && !rhs.isEmpty {
                    addNode(lhsToken)
                    addNode(rhs)
                    edges.append(DiagramStructuralEdge(source: lhsToken, target: rhs, label: token))
                }
            } else if let colonIdx = line.firstIndex(of: ":") {
                let idPart = String(line[..<colonIdx]).trimmingCharacters(in: .whitespaces)
                if !idPart.isEmpty && !idPart.contains(" ") {
                    addNode(idPart)
                }
            } else if let firstWord = line.split(whereSeparator: \.isWhitespace).first {
                let token = String(firstWord)
                if token != "subgraph" && token != "end" && token != "classDef" && token != "style" {
                    addNode(token)
                }
            }
        }

        return DiagramStructuralPreview(
            headerSummary: headerSummary,
            hasMallardMetadata: split.hasMallardMetadata,
            nodes: Array(nodes.prefix(12)),
            edges: Array(edges.prefix(24)),
            bodyLines: lines
        )
    }
}

@available(iOS 15.0, *)
struct MobileDiagramWebView: UIViewControllerRepresentable {
    let fence: ExtractedDiagramFence
    let dualViewMode: DiagramDualViewMode
    let collapsedNodeIDs: [String]
    let zoomScale: Double
    let onSessionUpdated: (DiagramBridgeSession) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onSessionUpdated: onSessionUpdated)
    }

    func makeUIViewController(context: Context) -> DiagramBridgeWebViewController {
        let webBundleEntry = MobileWebBundleLocator.entry()
        let initialSession = DiagramBridgeSession(
            isReadOnly: true,
            zoomScale: zoomScale,
            collapsedNodeIDs: collapsedNodeIDs,
            dualViewMode: dualViewMode
        )
        let controller = DiagramBridgeWebViewController(
            bundledRoot: webBundleEntry?.bundledRoot,
            session: initialSession
        )
        controller.loadViewIfNeeded()
        controller.webView.isOpaque = false
        controller.webView.backgroundColor = .clear
        controller.webView.navigationDelegate = context.coordinator

        context.coordinator.bind(controller: controller, webBundleEntry: webBundleEntry)
        context.coordinator.installOfflineContentRules()
        context.coordinator.load(
            fence: fence,
            dualViewMode: dualViewMode,
            collapsedNodeIDs: collapsedNodeIDs,
            zoomScale: zoomScale
        )
        return controller
    }

    func updateUIViewController(_ uiViewController: DiagramBridgeWebViewController, context: Context) {
        context.coordinator.updateIfNeeded(
            fence: fence,
            dualViewMode: dualViewMode,
            collapsedNodeIDs: collapsedNodeIDs,
            zoomScale: zoomScale
        )
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        private let onSessionUpdated: (DiagramBridgeSession) -> Void
        private weak var controller: DiagramBridgeWebViewController?
        private var webBundleEntry: (bundledRoot: URL, requestURL: URL)?
        private var lastLoadedSignature: String = ""
        private var lastRenderedSignature: String = ""
        private var latestPayloadJSON: String = "{}"
        private var isBundleLoaded = false

        init(onSessionUpdated: @escaping (DiagramBridgeSession) -> Void) {
            self.onSessionUpdated = onSessionUpdated
        }

        func bind(
            controller: DiagramBridgeWebViewController,
            webBundleEntry: (bundledRoot: URL, requestURL: URL)?
        ) {
            self.controller = controller
            self.webBundleEntry = webBundleEntry
            controller.coordinator.onAction = { [weak self, weak controller] _ in
                guard let self, let controller else { return }
                let session = controller.coordinator.session
                DispatchQueue.main.async {
                    self.onSessionUpdated(session)
                }
            }
        }

        func installOfflineContentRules() {
            DiagramWebViewConfigurationFactory.compileOfflineContentRuleList { [weak controller] ruleList in
                guard let ruleList, let controller else { return }
                DispatchQueue.main.async {
                    controller.webView?.configuration.userContentController.add(ruleList)
                }
            }
        }

        func load(
            fence: ExtractedDiagramFence,
            dualViewMode: DiagramDualViewMode,
            collapsedNodeIDs: [String],
            zoomScale: Double
        ) {
            guard let controller else { return }
            latestPayloadJSON = Self.encodeDiagramPayload(
                fence: fence,
                dualViewMode: dualViewMode,
                collapsedNodeIDs: collapsedNodeIDs,
                zoomScale: zoomScale
            )
            let renderSig = "\(fence.index)|\(fence.source)|\(dualViewMode.rawValue)|\(collapsedNodeIDs.joined(separator: ","))"
            lastRenderedSignature = renderSig

            if let entry = webBundleEntry {
                let urlSig = entry.requestURL.absoluteString
                if lastLoadedSignature != urlSig {
                    lastLoadedSignature = urlSig
                    isBundleLoaded = false
                    controller.webView.load(URLRequest(url: entry.requestURL))
                } else if isBundleLoaded {
                    dispatchDiagramPayloadToBundle()
                }
            } else {
                let body = Self.offlineBodyHTML(
                    fence: fence,
                    dualViewMode: dualViewMode,
                    collapsedNodeIDs: collapsedNodeIDs
                )
                controller.loadOfflineShell(
                    title: "\(fence.lang.rawValue.capitalized) Diagram",
                    bodyHTML: body
                )
            }
            let session = controller.coordinator.session
            DispatchQueue.main.async {
                self.onSessionUpdated(session)
            }
        }

        func updateIfNeeded(
            fence: ExtractedDiagramFence,
            dualViewMode: DiagramDualViewMode,
            collapsedNodeIDs: [String],
            zoomScale: Double
        ) {
            guard let controller else { return }
            if controller.coordinator.session.dualViewMode != dualViewMode {
                controller.coordinator.apply(.dualViewToggle(mode: dualViewMode))
            }
            if abs(controller.coordinator.session.zoomScale - zoomScale) > 0.01 {
                controller.coordinator.apply(.pinchZoom(scale: zoomScale))
                controller.webView?.scrollView.setZoomScale(CGFloat(zoomScale), animated: true)
            }
            let renderSig = "\(fence.index)|\(fence.source)|\(dualViewMode.rawValue)|\(collapsedNodeIDs.joined(separator: ","))"
            guard renderSig != lastRenderedSignature else { return }
            load(
                fence: fence,
                dualViewMode: dualViewMode,
                collapsedNodeIDs: collapsedNodeIDs,
                zoomScale: zoomScale
            )
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let controller else {
                decisionHandler(.cancel)
                return
            }
            controller.coordinator.webView(webView, decidePolicyFor: navigationAction) { policy in
                decisionHandler(policy)
            }
            let session = controller.coordinator.session
            DispatchQueue.main.async {
                self.onSessionUpdated(session)
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard webBundleEntry != nil else { return }
            isBundleLoaded = true
            dispatchDiagramPayloadToBundle()
        }

        private func dispatchDiagramPayloadToBundle() {
            guard let webView = controller?.webView else { return }
            let script = """
            window.__FASTMD_MOBILE_DIAGRAM__ = \(latestPayloadJSON);
            window.dispatchEvent(new CustomEvent("fastmd:loadDiagram", { detail: window.__FASTMD_MOBILE_DIAGRAM__ }));
            """
            webView.evaluateJavaScript(script, completionHandler: nil)
        }

        private static func encodeDiagramPayload(
            fence: ExtractedDiagramFence,
            dualViewMode: DiagramDualViewMode,
            collapsedNodeIDs: [String],
            zoomScale: Double
        ) -> String {
            let payload: [String: Any] = [
                "index": fence.index,
                "lang": fence.lang.rawValue,
                "startLine": fence.startLine,
                "endLine": fence.endLine,
                "source": fence.source,
                "readOnly": true,
                "dualViewMode": dualViewMode.rawValue,
                "collapsedNodeIds": collapsedNodeIDs,
                "zoomScale": zoomScale,
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
                  let json = String(data: data, encoding: .utf8) else {
                return "{}"
            }
            return json
        }

        private static func offlineBodyHTML(
            fence: ExtractedDiagramFence,
            dualViewMode: DiagramDualViewMode,
            collapsedNodeIDs: [String]
        ) -> String {
            let preview = DiagramStructuralPreview.parse(fence: fence)
            let isFolded = collapsedNodeIDs.contains("root") || collapsedNodeIDs.contains(fence.lang.rawValue)
            let modeLabel = dualViewMode == .matrix ? "Matrix View" : "Graph View"
            let metadataPill = preview.hasMallardMetadata ? "<span class=\"pill\">mallard metadata</span>" : ""

            let bodySection: String
            if isFolded {
                bodySection = "<div class=\"card\">Branch folded (read-only). Tap Expand Branch to view \(preview.bodyLines.count) source lines.</div>"
            } else if dualViewMode == .matrix {
                bodySection = renderMatrixHTML(preview: preview)
            } else {
                bodySection = renderGraphHTML(fence: fence, preview: preview)
            }

            return """
            <style>
              :root { color-scheme: light dark; }
              * { box-sizing: border-box; }
              body { margin: 0; padding: 10px; font-family: -apple-system, system-ui, sans-serif; font-size: 12px; color: #111111; background: #ffffff; }
              @media (prefers-color-scheme: dark) {
                body { color: #f2f2f2; background: #121212; }
                .card, th, td { border-color: #333333; background: #1c1c1c; }
                .pill { border-color: #444444; background: #262626; color: #e5e5e5; }
              }
              .bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 8px; }
              .pill { border: 1px solid #d4d4d4; background: #f5f5f5; color: #222222; border-radius: 4px; padding: 2px 6px; font-size: 11px; font-weight: 600; }
              .card { border: 1px solid #d4d4d4; background: #fafafa; border-radius: 6px; padding: 8px; overflow-x: auto; }
              .nodes { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
              .node { border: 1px solid #737373; border-radius: 4px; padding: 3px 8px; font-family: ui-monospace, monospace; font-size: 11px; }
              pre { margin: 0; font-family: ui-monospace, monospace; font-size: 11px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
              table { width: 100%; border-collapse: collapse; font-family: ui-monospace, monospace; font-size: 11px; }
              th, td { border: 1px solid #d4d4d4; padding: 4px 6px; text-align: left; }
            </style>
            <main id="diagram-root" data-readonly="true" data-mode="\(escapeHTML(dualViewMode.rawValue))">
              <div class="bar">
                <span class="pill">\(escapeHTML(fence.lang.rawValue.uppercased()))</span>
                <span class="pill">\(escapeHTML(modeLabel))</span>
                <span class="pill">Lines \(fence.startLine)-\(fence.endLine)</span>
                \(metadataPill)
              </div>
              \(bodySection)
            </main>
            """
        }

        private static func renderGraphHTML(fence: ExtractedDiagramFence, preview: DiagramStructuralPreview) -> String {
            let nodeBadges = preview.nodes.map { "<span class=\"node\">\(escapeHTML($0))</span>" }.joined()
            let nodesRow = nodeBadges.isEmpty ? "" : "<div class=\"nodes\">\(nodeBadges)</div>"
            return """
            \(nodesRow)
            <div class="card"><pre>\(escapeHTML(fence.source))</pre></div>
            """
        }

        private static func renderMatrixHTML(preview: DiagramStructuralPreview) -> String {
            if preview.nodes.isEmpty {
                let rows = preview.bodyLines.enumerated().map { idx, line in
                    "<tr><td>\(idx + 1)</td><td>\(escapeHTML(line))</td></tr>"
                }.joined()
                return "<div class=\"card\"><table><tr><th>#</th><th>Line</th></tr>\(rows)</table></div>"
            }

            let axes = Array(preview.nodes.prefix(6))
            let headerCells = "<th></th>" + axes.map { "<th>\(escapeHTML($0))</th>" }.joined()
            let rows = axes.map { rowNode in
                let cells = axes.map { colNode in
                    let hasEdge = preview.edges.contains { $0.source == rowNode && $0.target == colNode }
                    return "<td>\(hasEdge ? "1" : ".")</td>"
                }.joined()
                return "<tr><th>\(escapeHTML(rowNode))</th>\(cells)</tr>"
            }.joined()
            return "<div class=\"card\"><table><tr>\(headerCells)</tr>\(rows)</table></div>"
        }

        private static func escapeHTML(_ value: String) -> String {
            value
                .replacingOccurrences(of: "&", with: "&amp;")
                .replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;")
                .replacingOccurrences(of: "\"", with: "&quot;")
                .replacingOccurrences(of: "'", with: "&#39;")
        }
    }
}
