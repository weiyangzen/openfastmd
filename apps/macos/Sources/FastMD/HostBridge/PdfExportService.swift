import AppKit
import Foundation
import WebKit

/// Renders a self-contained offline HTML document into a clean PDF offscreen using WKWebView,
/// strictly blocking all network requests and avoiding live reader toolbar chrome.
@MainActor
final class PdfExportService: NSObject, WKNavigationDelegate {
    private static var activeJobs: [UUID: PdfExportService] = [:]

    private let jobID = UUID()
    private let webView: WKWebView
    private var completion: (@MainActor (Result<Data, Error>) -> Void)?
    private var finished = false

    private override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        self.webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 794, height: 1123), configuration: config)
        super.init()
        self.webView.navigationDelegate = self
    }

    static func renderPDF(
        html: String,
        fallbackWebView: WKWebView?,
        completion: @escaping @MainActor (Result<Data, Error>) -> Void
    ) {
        let trimmed = html.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            guard let fallbackWebView else {
                completion(.failure(NSError(domain: "FastMD.PDF", code: 1, userInfo: [NSLocalizedDescriptionKey: "No HTML content available for PDF export."])))
                return
            }
            fallbackWebView.createPDF(configuration: WKPDFConfiguration()) { result in
                Task { @MainActor in completion(result) }
            }
            return
        }

        let job = PdfExportService()
        job.completion = completion
        activeJobs[job.jobID] = job
        job.webView.loadHTMLString(trimmed, baseURL: nil)

        // Safety timeout in case WebKit stalls on malformed HTML.
        DispatchQueue.main.asyncAfter(deadline: .now() + 20.0) {
            Task { @MainActor in
                job.completeIfNeeded(.failure(NSError(domain: "FastMD.PDF", code: 2, userInfo: [NSLocalizedDescriptionKey: "PDF rendering timed out."])))
            }
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        let scheme = navigationAction.request.url?.scheme?.lowercased() ?? "about"
        decisionHandler(scheme == "about" || scheme == "data" ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let config = WKPDFConfiguration()
        webView.createPDF(configuration: config) { [weak self] result in
            Task { @MainActor in
                self?.completeIfNeeded(result)
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        completeIfNeeded(.failure(error))
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        completeIfNeeded(.failure(error))
    }

    private func completeIfNeeded(_ result: Result<Data, Error>) {
        guard !finished else { return }
        finished = true
        webView.navigationDelegate = nil
        let cb = completion
        completion = nil
        Self.activeJobs.removeValue(forKey: jobID)
        cb?(result)
    }
}
