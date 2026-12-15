import Foundation

public enum IOSSourceAuditStatus: String, CaseIterable, Equatable, Sendable {
    case satisfied
    case blocked
}

public typealias IOSSecurityAuditStatus = IOSSourceAuditStatus

public struct IOSReleaseSecurityPosture: Equatable, Sendable {
    public let appTransportSecurityAllowsArbitraryLoads: Bool
    public let privacyManifestTracksUsers: Bool
    public let backgroundModes: [String]
    public let usesWKWebViewRichRendering: Bool
    public let localRendererPolicy: LocalRichRendererAssetPolicy

    public init(
        appTransportSecurityAllowsArbitraryLoads: Bool = false,
        privacyManifestTracksUsers: Bool = false,
        backgroundModes: [String] = [],
        usesWKWebViewRichRendering: Bool = false,
        localRendererPolicy: LocalRichRendererAssetPolicy = .nativeFallbackOnly
    ) {
        self.appTransportSecurityAllowsArbitraryLoads = appTransportSecurityAllowsArbitraryLoads
        self.privacyManifestTracksUsers = privacyManifestTracksUsers
        self.backgroundModes = backgroundModes
        self.usesWKWebViewRichRendering = usesWKWebViewRichRendering
        self.localRendererPolicy = localRendererPolicy
    }

    public var appTransportSecurityStatus: IOSSecurityAuditStatus {
        appTransportSecurityAllowsArbitraryLoads ? .blocked : .satisfied
    }
    public var privacyManifestStatus: IOSSecurityAuditStatus {
        privacyManifestTracksUsers ? .blocked : .satisfied
    }
    public var backgroundModeStatus: IOSSecurityAuditStatus {
        backgroundModes.isEmpty ? .satisfied : .blocked
    }
    public var richRendererStatus: IOSSecurityAuditStatus {
        guard usesWKWebViewRichRendering else {
            return localRendererPolicy.mode == .nativeFallbackOnly ? .satisfied : .blocked
        }
        let isBundled = localRendererPolicy.mode == .vendoredLocalBundle && localRendererPolicy.bundleResourceRoot != nil
        return isBundled
            && !localRendererPolicy.allowsNetworkRequests
            && !localRendererPolicy.allowsExternalNavigation
            && !localRendererPolicy.allowsDataURLs
            && !localRendererPolicy.allowsIFrames
            ? .satisfied : .blocked
    }
    public var satisfiesStageOneReleasePosture: Bool {
        appTransportSecurityStatus == .satisfied
            && privacyManifestStatus == .satisfied
            && backgroundModeStatus == .satisfied
            && richRendererStatus == .satisfied
    }
}

public enum RichRendererBlockKind: String, CaseIterable, Equatable, Sendable { case mermaid, mallard, inlineMath, blockMath }
public enum RichRendererDependencyKind: String, CaseIterable, Equatable, Sendable { case javascript, css, font }
public enum RichRendererMode: String, CaseIterable, Equatable, Sendable { case nativeFallbackOnly, vendoredLocalBundle }
public enum RichRendererPackagingStatus: String, CaseIterable, Equatable, Sendable {
    case notRequiredNativeFallback, packagedLocalAssets, missingLocalAssets
}

public struct LocalRichRendererAssetPolicy: Equatable, Sendable {
    public let mode: RichRendererMode
    public let allowedBlockKinds: Set<RichRendererBlockKind>
    public let allowedDependencyKinds: Set<RichRendererDependencyKind>
    public let bundleResourceRoot: String?
    public let allowsNetworkRequests: Bool
    public let allowsCDNResources: Bool
    public let allowsExternalNavigation: Bool
    public let allowsDataURLs: Bool
    public let allowsIFrames: Bool

    public init(
        mode: RichRendererMode = .nativeFallbackOnly,
        allowedBlockKinds: Set<RichRendererBlockKind> = [.mermaid, .mallard, .inlineMath, .blockMath],
        allowedDependencyKinds: Set<RichRendererDependencyKind> = [],
        bundleResourceRoot: String? = nil,
        allowsNetworkRequests: Bool = false,
        allowsCDNResources: Bool = false,
        allowsExternalNavigation: Bool = false,
        allowsDataURLs: Bool = false,
        allowsIFrames: Bool = false
    ) {
        self.mode = mode
        self.allowedBlockKinds = allowedBlockKinds
        self.allowedDependencyKinds = allowedDependencyKinds
        self.bundleResourceRoot = bundleResourceRoot
        self.allowsNetworkRequests = allowsNetworkRequests
        self.allowsCDNResources = allowsCDNResources
        self.allowsExternalNavigation = allowsExternalNavigation
        self.allowsDataURLs = allowsDataURLs
        self.allowsIFrames = allowsIFrames
    }

    public static let nativeFallbackOnly = LocalRichRendererAssetPolicy()
    public static func vendoredLocalBundle(bundleResourceRoot: String) -> LocalRichRendererAssetPolicy {
        LocalRichRendererAssetPolicy(
            mode: .vendoredLocalBundle,
            allowedDependencyKinds: [.javascript, .css, .font],
            bundleResourceRoot: bundleResourceRoot
        )
    }
}

public struct LocalRichRendererRuntimeAudit: Equatable, Sendable {
    public let policy: LocalRichRendererAssetPolicy
    public let declaredAssetNames: [String]
    public static let allowedDeclaredAssetExtensions: Set<String> = ["js", "mjs", "css", "woff", "woff2", "ttf", "otf", "html", "htm", "fm2"]

    public init(policy: LocalRichRendererAssetPolicy = .nativeFallbackOnly, declaredAssetNames: [String] = []) {
        self.policy = policy
        self.declaredAssetNames = declaredAssetNames
    }

    public var usesNativeFallbackOnly: Bool { policy.mode == .nativeFallbackOnly }
    public var requiresVendoredAssetPackaging: Bool { policy.mode == .vendoredLocalBundle }
    public var declaredAssetNamesAreUnique: Bool { Set(declaredAssetNames).count == declaredAssetNames.count }
    public var declaredAssetNamesAreLocalBundleReferences: Bool { declaredAssetNames.allSatisfy(Self.isValidDeclaredRendererAssetName) }
    public var blocksAllNetworkAndNavigationSurfaces: Bool {
        !policy.allowsNetworkRequests && !policy.allowsCDNResources && !policy.allowsExternalNavigation && !policy.allowsDataURLs && !policy.allowsIFrames
    }
    public var packagingStatus: RichRendererPackagingStatus {
        switch policy.mode {
        case .nativeFallbackOnly:
            return .notRequiredNativeFallback
        case .vendoredLocalBundle:
            guard policy.bundleResourceRoot?.isEmpty == false,
                  !declaredAssetNames.isEmpty,
                  declaredAssetNamesAreUnique,
                  declaredAssetNamesAreLocalBundleReferences else {
                return .missingLocalAssets
            }
            return .packagedLocalAssets
        }
    }
    public var canRenderStageOneRichBlocksOffline: Bool {
        blocksAllNetworkAndNavigationSurfaces && (packagingStatus == .notRequiredNativeFallback || packagingStatus == .packagedLocalAssets)
    }

    private static func isValidDeclaredRendererAssetName(_ assetName: String) -> Bool {
        let trimmed = assetName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed == assetName, !trimmed.hasPrefix("/"), !trimmed.hasPrefix("./"),
              !trimmed.contains("\\"), !trimmed.contains("://"), !trimmed.contains(":"),
              !trimmed.contains("?"), !trimmed.contains("#") else { return false }
        let segments = trimmed.split(separator: "/", omittingEmptySubsequences: false)
        guard !segments.isEmpty, segments.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }) else { return false }
        let fileName = String(segments.last ?? "")
        guard let dot = fileName.lastIndex(of: ".") else { return false }
        return allowedDeclaredAssetExtensions.contains(fileName[fileName.index(after: dot)...].lowercased())
    }
}

public enum IOSRichRendererRequestContext: String, CaseIterable, Equatable, Sendable {
    case mainDocument, script, stylesheet, font, image, iframe, externalNavigation
}
public enum IOSRichRendererRequestDecisionKind: String, CaseIterable, Equatable, Sendable { case allowed, blocked }
public enum IOSRichRendererRequestBlockReason: String, CaseIterable, Equatable, Sendable {
    case missingURL, dangerousScheme, remoteNetwork, remoteSubresource, externalNavigation, iframe, nonBundledFile, unsupportedRendererAssetType, unsupportedScheme
}

public struct IOSRichRendererRequestDecision: Equatable, Sendable {
    public let kind: IOSRichRendererRequestDecisionKind
    public let normalizedURLString: String?
    public let reason: IOSRichRendererRequestBlockReason?
    public init(kind: IOSRichRendererRequestDecisionKind, normalizedURLString: String?, reason: IOSRichRendererRequestBlockReason? = nil) {
        self.kind = kind
        self.normalizedURLString = normalizedURLString
        self.reason = reason
    }
}

public struct IOSRichRendererRequestBlockingPolicy: Equatable, Sendable {
    public let bundledRendererRoot: URL
    public init(bundledRendererRoot: URL) { self.bundledRendererRoot = bundledRendererRoot.standardizedFileURL }

    public func decision(for requestedURL: URL?, context: IOSRichRendererRequestContext) -> IOSRichRendererRequestDecision {
        guard let requestedURL else { return .init(kind: .blocked, normalizedURLString: nil, reason: .missingURL) }
        let normalized = requestedURL.absoluteString
        if context == .externalNavigation { return .init(kind: .blocked, normalizedURLString: normalized, reason: .externalNavigation) }
        if context == .iframe { return .init(kind: .blocked, normalizedURLString: normalized, reason: .iframe) }
        guard let scheme = requestedURL.scheme?.lowercased(), !scheme.isEmpty else {
            return .init(kind: .blocked, normalizedURLString: normalized, reason: .unsupportedScheme)
        }
        if scheme == "javascript" || scheme == "data" {
            return .init(kind: .blocked, normalizedURLString: normalized, reason: .dangerousScheme)
        }
        if scheme == "http" || scheme == "https" {
            return .init(kind: .blocked, normalizedURLString: normalized, reason: context == .mainDocument ? .remoteNetwork : .remoteSubresource)
        }
        guard scheme == "file" else { return .init(kind: .blocked, normalizedURLString: normalized, reason: .unsupportedScheme) }
        guard requestedURL.standardizedFileURL.path.hasPrefix(bundledRendererRoot.path + "/") else {
            return .init(kind: .blocked, normalizedURLString: normalized, reason: .nonBundledFile)
        }
        guard supportsBundledAsset(requestedURL, context: context) else {
            return .init(kind: .blocked, normalizedURLString: normalized, reason: .unsupportedRendererAssetType)
        }
        return .init(kind: .allowed, normalizedURLString: normalized)
    }

    public func blocksAllStageOneForbiddenRequests(
        sampleRemoteURL: URL,
        sampleExternalNavigationURL: URL,
        sampleJavaScriptURL: URL,
        sampleDataURL: URL,
        sampleIframeURL: URL
    ) -> Bool {
        [
            decision(for: sampleRemoteURL, context: .script),
            decision(for: sampleExternalNavigationURL, context: .externalNavigation),
            decision(for: sampleJavaScriptURL, context: .mainDocument),
            decision(for: sampleDataURL, context: .image),
            decision(for: sampleIframeURL, context: .iframe)
        ].allSatisfy { $0.kind == .blocked }
    }

    private func supportsBundledAsset(_ url: URL, context: IOSRichRendererRequestContext) -> Bool {
        let ext = url.pathExtension.lowercased()
        switch context {
        case .mainDocument: return ext == "html" || ext == "htm"
        case .script: return ext == "js" || ext == "mjs"
        case .stylesheet: return ext == "css"
        case .font: return ["woff", "woff2", "ttf", "otf"].contains(ext)
        case .image: return ["png", "jpg", "jpeg", "gif", "webp"].contains(ext)
        case .iframe, .externalNavigation: return false
        }
    }
}
