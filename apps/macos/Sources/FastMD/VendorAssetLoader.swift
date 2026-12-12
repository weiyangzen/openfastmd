import Foundation

private final class VendorAssetBundleMarker {}

enum VendorAssetLoader {
    static let webBundleDirectoryName = "WebBundle"

    static func locateWebBundleDirectory(overridePath: String? = nil) -> URL? {
        for candidate in candidateWebBundleDirectories(overridePath: overridePath) {
            if let resolved = validatedWebBundleDirectory(at: candidate) {
                return resolved
            }
        }
        return nil
    }

    static func webBundleEntryFileURL(overridePath: String? = nil) -> URL? {
        locateWebBundleDirectory(overridePath: overridePath)?
            .appendingPathComponent("index.html", isDirectory: false)
    }

    private static func validatedWebBundleDirectory(at candidate: URL) -> URL? {
        let fm = FileManager.default
        let resolved = candidate.standardizedFileURL.resolvingSymlinksInPath()
        var isDirectory: ObjCBool = false
        guard fm.fileExists(atPath: resolved.path, isDirectory: &isDirectory),
              isDirectory.boolValue
        else {
            return nil
        }
        let indexURL = resolved.appendingPathComponent("index.html", isDirectory: false)
        var isIndexDir: ObjCBool = false
        guard fm.fileExists(atPath: indexURL.path, isDirectory: &isIndexDir),
              !isIndexDir.boolValue
        else {
            return nil
        }
        return resolved
    }

    private static func candidateWebBundleDirectories(overridePath: String?) -> [URL] {
        var candidates: [URL] = []

        if let overridePath, !overridePath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            candidates.append(URL(fileURLWithPath: overridePath, isDirectory: true))
        }

        if let envDir = ProcessInfo.processInfo.environment["FASTMD_WEB_BUNDLE_DIR"],
           !envDir.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            candidates.append(URL(fileURLWithPath: envDir, isDirectory: true))
        }

        for bundle in candidateBundles() {
            if let bundled = bundle.url(forResource: webBundleDirectoryName, withExtension: nil) {
                candidates.append(bundled)
            }
            if let resourceURL = bundle.resourceURL {
                candidates.append(resourceURL.appendingPathComponent(webBundleDirectoryName, isDirectory: true))
                candidates.append(
                    resourceURL
                        .appendingPathComponent("Resources", isDirectory: true)
                        .appendingPathComponent(webBundleDirectoryName, isDirectory: true)
                )
            }
        }

        var seen = Set<String>()
        return candidates.filter { url in
            seen.insert(url.standardizedFileURL.path).inserted
        }
    }

    private static func candidateBundles() -> [Bundle] {
        let markerBundle = Bundle(for: VendorAssetBundleMarker.self)
        var bundles: [Bundle] = [
            Bundle.main,
            markerBundle,
        ]

        let siblingBundleDirs = [
            Bundle.main.bundleURL.deletingLastPathComponent(),
            markerBundle.bundleURL.deletingLastPathComponent(),
        ]
        for dir in siblingBundleDirs {
            let swiftPMBundleURL = dir.appendingPathComponent("FastMD_FastMD.bundle", isDirectory: true)
            if let swiftPMBundle = Bundle(url: swiftPMBundleURL) {
                bundles.append(swiftPMBundle)
            }
        }

        var seen = Set<String>()
        return bundles.filter { bundle in
            seen.insert(bundle.bundleURL.path).inserted
        }
    }
}
