import Foundation

public struct IOSSourceFileIdentity: Equatable, Sendable {
    public let url: URL
    public let displayName: String
    public let byteCount: Int
    public let contentSHA256: String

    public init(url: URL, displayName: String, byteCount: Int, contentSHA256: String) {
        self.url = url
        self.displayName = displayName
        self.byteCount = byteCount
        self.contentSHA256 = contentSHA256
    }
}

public struct IOSFolderGrant: Equatable, Sendable {
    public let rootURL: URL
    public let bookmarkData: Data?
    public let sourceBreadcrumbs: [String]
    public let isSecurityScoped: Bool

    public init(
        rootURL: URL,
        bookmarkData: Data?,
        sourceBreadcrumbs: [String],
        isSecurityScoped: Bool
    ) {
        self.rootURL = rootURL
        self.bookmarkData = bookmarkData
        self.sourceBreadcrumbs = sourceBreadcrumbs
        self.isSecurityScoped = isSecurityScoped
    }
}

public enum IOSFolderVerificationResult: Equatable, Sendable {
    case verified(IOSFolderGrant)
    case rejected(String)
}

public enum IOSSiblingResolutionResult: Equatable, Sendable {
    case resolved(url: URL, breadcrumbs: [String])
    case needsFolderGrant(String)
    case failed(String)
}

/// Resolves relative `.md` links strictly within a verified folder grant or bundled directory,
/// verifying source identity by content SHA-256 digest (not filename alone) and rejecting symlinks/escapes.
public struct IOSFolderGrantResolver: Sendable {
    public static let maxDocumentBytes = 8 * 1024 * 1024
    public static let maxSearchDepth = 12
    public static let maxVisitedNodes = 512

    public init() {}

    public func verifySource(
        _ identity: IOSSourceFileIdentity,
        inFolder folderURL: URL,
        isSecurityScoped: Bool = true
    ) -> IOSFolderVerificationResult {
        let work: () -> IOSFolderVerificationResult = {
            let resolvedRoot = folderURL.resolvingSymlinksInPath().standardizedFileURL
            var isDir: ObjCBool = false
            guard FileManager.default.fileExists(atPath: resolvedRoot.path, isDirectory: &isDir), isDir.boolValue else {
                return .rejected("Selected folder is not a readable directory.")
            }

            var queue: [(url: URL, path: [String], depth: Int)] = [(resolvedRoot, [], 0)]
            var matches: [[String]] = []
            var visited = 0

            while !queue.isEmpty && visited < Self.maxVisitedNodes {
                let current = queue.removeFirst()
                visited += 1
                if current.depth > Self.maxSearchDepth { continue }

                guard let children = try? FileManager.default.contentsOfDirectory(
                    at: current.url,
                    includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isAliasFileKey, .fileSizeKey],
                    options: [.skipsHiddenFiles]
                ) else {
                    continue
                }

                for child in children {
                    let values = try? child.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isAliasFileKey, .fileSizeKey])
                    if values?.isSymbolicLink == true || values?.isAliasFile == true {
                        continue
                    }
                    let childPath = current.path + [child.lastPathComponent]
                    if values?.isDirectory == true {
                        if current.depth + 1 <= Self.maxSearchDepth {
                            queue.append((child, childPath, current.depth + 1))
                        }
                        continue
                    }

                    guard child.lastPathComponent == identity.displayName else { continue }
                    if let size = values?.fileSize, identity.byteCount > 0, size != identity.byteCount {
                        continue
                    }
                    guard let data = readBoundedData(at: child, maxBytes: Self.maxDocumentBytes),
                          data.count == identity.byteCount || identity.byteCount == 0 else {
                        continue
                    }
                    let digest = IOSSaveCopyFilenamePolicy.sha256Hex(data)
                    if digest == identity.contentSHA256 {
                        matches.append(childPath)
                    }
                }
            }

            guard matches.count == 1, let matchedBreadcrumbs = matches.first else {
                let message = matches.isEmpty
                    ? "Selected folder does not contain the active Markdown document."
                    : "Multiple matching files found in folder. Re-open the document from that folder."
                return .rejected(message)
            }

            let bookmark = try? folderURL.bookmarkData(
                options: .minimalBookmark,
                includingResourceValuesForKeys: nil,
                relativeTo: nil
            )
            return .verified(
                IOSFolderGrant(
                    rootURL: resolvedRoot,
                    bookmarkData: bookmark,
                    sourceBreadcrumbs: matchedBreadcrumbs,
                    isSecurityScoped: isSecurityScoped
                )
            )
        }

        if isSecurityScoped {
            return IOSSecurityScopedAccess.withAccess(to: folderURL) { _ in work() }
        }
        return work()
    }

    public func resolveRelativeMarkdown(
        grant: IOSFolderGrant,
        currentBreadcrumbs: [String],
        relativeParts: [String]
    ) -> IOSSiblingResolutionResult {
        let targetPath: [String]
        do {
            targetPath = try IOSReaderLinkClassifier.resolveSiblingPath(base: currentBreadcrumbs, parts: relativeParts)
        } catch {
            return .failed("Linked Markdown file is outside the selected folder.")
        }

        let work: () -> IOSSiblingResolutionResult = {
            let canonicalRoot = grant.rootURL.resolvingSymlinksInPath().standardizedFileURL
            var cursor = canonicalRoot
            for (idx, segment) in targetPath.enumerated() {
                let next = cursor.appendingPathComponent(segment)
                let values = try? next.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isAliasFileKey, .isRegularFileKey])
                if values?.isSymbolicLink == true || values?.isAliasFile == true {
                    return .failed("Linked target traverses a symlink or alias.")
                }
                let canonicalNext = next.resolvingSymlinksInPath().standardizedFileURL
                guard isDescendant(canonicalNext, of: canonicalRoot) else {
                    return .failed("Linked target escapes the granted folder.")
                }
                let isLeaf = idx == targetPath.count - 1
                if isLeaf {
                    guard values?.isRegularFile == true,
                          canonicalNext.pathExtension.lowercased() == "md" else {
                        return .failed("Linked target is not a readable Markdown file.")
                    }
                    return .resolved(url: canonicalNext, breadcrumbs: targetPath)
                } else {
                    guard values?.isDirectory == true else {
                        return .failed("Intermediate path segment '\(segment)' is not a folder.")
                    }
                    cursor = canonicalNext
                }
            }
            return .failed("Linked Markdown file could not be resolved.")
        }

        if grant.isSecurityScoped {
            return IOSSecurityScopedAccess.withAccess(to: grant.rootURL) { _ in work() }
        }
        return work()
    }

    private func isDescendant(_ candidate: URL, of root: URL) -> Bool {
        let rootComponents = root.standardizedFileURL.pathComponents
        let candidateComponents = candidate.standardizedFileURL.pathComponents
        guard candidateComponents.count >= rootComponents.count else { return false }
        return Array(candidateComponents.prefix(rootComponents.count)) == rootComponents
    }

    private func readBoundedData(at url: URL, maxBytes: Int) -> Data? {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? handle.close() }
        let chunk = (try? handle.read(upToCount: maxBytes + 1)) ?? Data()
        return chunk.count <= maxBytes ? chunk : nil
    }
}

public struct IOSCachedSceneSnapshot: Sendable {
    public let loadResult: MarkdownLoadResult
    public let renderedBlocks: [NativeMarkdownBlockPresentation]
    public let contentSHA256: String
    public let folderGrant: IOSFolderGrant?
    public let breadcrumbs: [String]

    public init(
        loadResult: MarkdownLoadResult,
        renderedBlocks: [NativeMarkdownBlockPresentation],
        contentSHA256: String,
        folderGrant: IOSFolderGrant? = nil,
        breadcrumbs: [String] = []
    ) {
        self.loadResult = loadResult
        self.renderedBlocks = renderedBlocks
        self.contentSHA256 = contentSHA256
        self.folderGrant = folderGrant
        self.breadcrumbs = breadcrumbs
    }

    public var accountedBytes: Int {
        let sourceBytes = loadResult.source.utf8.count
        let blockEstimate = renderedBlocks.reduce(0) { acc, block in
            acc + 128 + block.plainText.utf8.count + block.inlineRuns.count * 48
        }
        return max(1, sourceBytes + blockEstimate)
    }
}

/// Pure, scene-isolated navigation/cache/copy coordinator shared by MobileReaderStore
/// and directly unit-testable in SwiftPM tests to guarantee per-scene isolation.
public final class IOSReaderSceneSession {
    public let sceneID: UUID
    public let navStack: IOSDocumentNavStack
    public let snapshotCache: IOSSnapshotCache<IOSCachedSceneSnapshot>
    public let folderResolver: IOSFolderGrantResolver
    public let saveCopyTickets: IOSSaveCopyTicketStore

    public private(set) var activeFolderGrant: IOSFolderGrant?
    public private(set) var activeBreadcrumbs: [String] = []
    public private(set) var liveScrollAnchor: IOSScrollAnchor = .origin

    public init(
        sceneID: UUID = UUID(),
        guardPolicy: IOSNavigationGuard? = nil,
        snapshotCache: IOSSnapshotCache<IOSCachedSceneSnapshot> = IOSSnapshotCache(),
        folderResolver: IOSFolderGrantResolver = IOSFolderGrantResolver(),
        saveCopyTickets: IOSSaveCopyTicketStore = IOSSaveCopyTicketStore()
    ) {
        self.sceneID = sceneID
        self.snapshotCache = snapshotCache
        self.folderResolver = folderResolver
        self.saveCopyTickets = saveCopyTickets
        if let guardPolicy {
            self.navStack = IOSDocumentNavStack(guardPolicy: guardPolicy)
        } else {
            let box = WeakScrollBox()
            self.navStack = IOSDocumentNavStack(
                guardPolicy: IOSNavigationGuard(capture: { box.anchor })
            )
            self.scrollBox = box
        }
    }

    private var scrollBox: WeakScrollBox?

    public func updateScrollAnchor(_ anchor: IOSScrollAnchor) {
        liveScrollAnchor = anchor
        scrollBox?.anchor = anchor
        navStack.updateCurrentAnchor(anchor)
    }

    public func setFolderGrant(_ grant: IOSFolderGrant?, breadcrumbs: [String]) {
        activeFolderGrant = grant
        activeBreadcrumbs = breadcrumbs
    }

    public func handleMemoryWarning() {
        snapshotCache.onMemoryWarning()
    }

    public func stageNeutralSaveCopy(
        displayName: String,
        markdownSource: String
    ) -> IOSSaveCopyTicketResult {
        let docKey = navStack.current?.documentKey ?? displayName
        let revision = navStack.current?.revision ?? IOSSaveCopyFilenamePolicy.sha256Hex(Data(markdownSource.utf8))
        let html = IOSNeutralCopyHtmlRenderer.renderDocumentHTML(title: displayName, markdownSource: markdownSource)
        return saveCopyTickets.stage(displayName: displayName, data: html, documentKey: docKey, revision: revision)
    }

    public func stagePdfSaveCopy(
        displayName: String,
        markdownSource: String,
        pdfData: Data
    ) -> IOSSaveCopyTicketResult {
        let docKey = navStack.current?.documentKey ?? displayName
        let revision = navStack.current?.revision ?? IOSSaveCopyFilenamePolicy.sha256Hex(Data(markdownSource.utf8))
        return saveCopyTickets.stage(
            displayName: displayName,
            data: pdfData,
            documentKey: docKey,
            revision: revision,
            mediaType: "application/pdf",
            extension: ".pdf"
        )
    }
}

private final class WeakScrollBox: @unchecked Sendable {
    var anchor: IOSScrollAnchor = .origin
}
