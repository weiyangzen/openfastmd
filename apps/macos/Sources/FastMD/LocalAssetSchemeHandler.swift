import Foundation
import UniformTypeIdentifiers
import WebKit

/// Serves relative assets for the currently previewed document without giving
/// WKWebView blanket `file://` access. Every request is canonicalized and must
/// remain inside the one allowed document directory.
final class LocalAssetSchemeHandler: NSObject, WKURLSchemeHandler, @unchecked Sendable {
    static let scheme = "fastmd-local"
    static let documentBaseURL = URL(string: "fastmd-local://document/")!
    private static let maximumAssetByteCount = 64 * 1024 * 1024

    private let lock = NSLock()
    private var allowedRoot: URL?

    func setAllowedDocumentURL(_ documentURL: URL?) {
        let root = documentURL?
            .deletingLastPathComponent()
            .standardizedFileURL
            .resolvingSymlinksInPath()
        lock.lock()
        allowedRoot = root
        lock.unlock()
    }

    func resolvedFileURL(for url: URL) -> URL? {
        guard url.scheme?.lowercased() == Self.scheme,
              url.host?.lowercased() == "document"
        else { return nil }

        lock.lock()
        let root = allowedRoot
        lock.unlock()
        guard let root else { return nil }

        let relativePath = url.path.removingPercentEncoding ?? url.path
        let candidate = root
            .appendingPathComponent(String(relativePath.drop(while: { $0 == "/" })))
            .standardizedFileURL
            .resolvingSymlinksInPath()
        let rootPath = root.path.hasSuffix("/") ? root.path : root.path + "/"
        guard candidate.path == root.path || candidate.path.hasPrefix(rootPath) else {
            return nil
        }
        return candidate
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let requestURL = urlSchemeTask.request.url,
              let fileURL = resolvedFileURL(for: requestURL),
              let values = try? fileURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true,
              let fileSize = values.fileSize,
              fileSize <= Self.maximumAssetByteCount,
              let data = try? Data(contentsOf: fileURL, options: .mappedIfSafe)
        else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        let mimeType = UTType(filenameExtension: fileURL.pathExtension)?.preferredMIMEType
            ?? "application/octet-stream"
        guard let response = HTTPURLResponse(
            url: requestURL,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": mimeType,
                "Content-Length": String(data.count),
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            ]
        ) else {
            urlSchemeTask.didFailWithError(URLError(.badServerResponse))
            return
        }
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}
