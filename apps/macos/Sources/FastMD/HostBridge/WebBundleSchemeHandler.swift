import Foundation
import UniformTypeIdentifiers
import WebKit

/// Serves the bundled `WebBundle` (`ui/dist`) strictly from the canonicalized bundle directory
/// without touching or relaxing `LocalAssetSchemeHandler`.
final class WebBundleSchemeHandler: NSObject, WKURLSchemeHandler, @unchecked Sendable {
    nonisolated static let scheme = "fastmd-shell"
    nonisolated static let bundleHost = "bundle"
    static let entryURL = URL(string: "fastmd-shell://bundle/index.html")!
    private static let maximumBundleAssetByteCount = 64 * 1024 * 1024
    nonisolated private static let allowedExtensions: Set<String> = [
        "html", "htm", "js", "mjs", "css", "woff", "woff2", "ttf", "otf",
        "svg", "png", "jpg", "jpeg", "gif", "webp", "json", "wasm", "fm2",
    ]

    nonisolated private let lock = NSLock()
    nonisolated(unsafe) private var bundleRoot: URL?

    nonisolated init(bundleRoot: URL? = VendorAssetLoader.locateWebBundleDirectory()) {
        self.bundleRoot = bundleRoot?.standardizedFileURL.resolvingSymlinksInPath()
    }

    nonisolated func setBundleRoot(_ root: URL?) {
        let canonical = root?.standardizedFileURL.resolvingSymlinksInPath()
        lock.lock()
        bundleRoot = canonical
        lock.unlock()
    }

    nonisolated func resolvedFileURL(for url: URL) -> URL? {
        guard url.scheme?.lowercased() == Self.scheme,
              url.host?.lowercased() == Self.bundleHost
        else { return nil }

        lock.lock()
        let root = bundleRoot
        lock.unlock()
        guard let root else { return nil }

        let rawPath = url.path.removingPercentEncoding ?? url.path
        let trimmed = String(rawPath.drop(while: { $0 == "/" }))
        let relative = trimmed.isEmpty ? "index.html" : trimmed
        let candidate = root
            .appendingPathComponent(relative)
            .standardizedFileURL
            .resolvingSymlinksInPath()
        let rootPath = root.path.hasSuffix("/") ? root.path : root.path + "/"
        guard candidate.path == root.path || candidate.path.hasPrefix(rootPath),
              Self.allowedExtensions.contains(candidate.pathExtension.lowercased())
        else { return nil }
        return candidate
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let requestURL = urlSchemeTask.request.url,
              let fileURL = resolvedFileURL(for: requestURL),
              let values = try? fileURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true,
              let fileSize = values.fileSize,
              fileSize <= Self.maximumBundleAssetByteCount,
              let data = try? Data(contentsOf: fileURL, options: .mappedIfSafe)
        else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        let mimeType = Self.mimeType(for: fileURL)
        guard let response = HTTPURLResponse(
            url: requestURL,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": mimeType,
                "Content-Length": String(data.count),
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Access-Control-Allow-Origin": "*",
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

    private static func mimeType(for fileURL: URL) -> String {
        switch fileURL.pathExtension.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "otf": return "font/otf"
        case "wasm": return "application/wasm"
        default:
            return UTType(filenameExtension: fileURL.pathExtension)?.preferredMIMEType
                ?? "application/octet-stream"
        }
    }
}
