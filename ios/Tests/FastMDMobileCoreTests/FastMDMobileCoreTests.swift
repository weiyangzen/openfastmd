import Foundation
import XCTest
@testable import FastMDMobileCore

final class FastMDMobileCoreTests: XCTestCase {
    private static let packageRoot = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()

    private static let canonicalMarkdownFixtureNames = [
        "basic.md",
        "cjk.md",
        "encoding-utf8-bom.md",
        "external-change-before-save.md",
        "huge-code-block.md",
        "huge-table.md",
        "large-5mb.md",
        "line-endings-crlf.md",
        "local-image.md",
        "long-1mb.md",
        "long-filename.md",
        "malformed-markdown.md",
        "malicious-html.md",
        "malicious-links.md",
        "readonly-document.md",
        "remote-image.md",
        "rich-preview.md",
        "rtl-and-emoji.md"
    ]

    func testMobileFontTierBodyPointSizes() {
        XCTAssertEqual(MobileFontTier.compact.bodyPointSize, 14)
        XCTAssertEqual(MobileFontTier.default.bodyPointSize, 16)
        XCTAssertEqual(MobileFontTier.large.bodyPointSize, 18)
        XCTAssertEqual(MobileFontTier.reader.bodyPointSize, 21)
    }

    func testMobileFontTierLineHeightsMatchBlueprint() {
        XCTAssertEqual(MobileFontTier.compact.lineHeightMultiple, 1.48)
        XCTAssertEqual(MobileFontTier.default.lineHeightMultiple, 1.52)
        XCTAssertEqual(MobileFontTier.large.lineHeightMultiple, 1.56)
        XCTAssertEqual(MobileFontTier.reader.lineHeightMultiple, 1.60)

        XCTAssertEqual(MobileFontTier.compact.monospacePointSize, 13)
        XCTAssertEqual(MobileFontTier.default.monospacePointSize, 15)
        XCTAssertEqual(MobileFontTier.large.monospacePointSize, 17)
        XCTAssertEqual(MobileFontTier.reader.monospacePointSize, 20)
    }

    func testReaderStateIncludesStageOneStates() {
        XCTAssertEqual(
            ReaderState.allCases,
            [
                .empty,
                .loading,
                .rendering,
                .ready,
                .searching,
                .editingSource,
                .editingBlock,
                .saving,
                .readOnly,
                .permissionLost,
                .error
            ]
        )
    }

    func testMobileDocumentHandleStoresDocumentMetadata() {
        let handle = MobileDocumentHandle(
            identifier: "recent:readonly-document",
            displayName: "readonly-document.md",
            origin: .documentPicker,
            access: .readOnly,
            bookmarkData: Data([0x01, 0x02])
        )

        XCTAssertEqual(handle.identifier, "recent:readonly-document")
        XCTAssertEqual(handle.displayName, "readonly-document.md")
        XCTAssertEqual(handle.origin, .documentPicker)
        XCTAssertEqual(handle.access, .readOnly)
        XCTAssertFalse(handle.canWrite)
        XCTAssertEqual(handle.bookmarkData, Data([0x01, 0x02]))
    }

    func testMarkdownLoadResultCarriesMetadataOriginAndSource() {
        let loadedAt = Date(timeIntervalSince1970: 1_777_777_777)
        let handle = MobileDocumentHandle(
            identifier: "share:text:temporary",
            displayName: "Shared Markdown",
            origin: .shareText,
            access: .readOnly
        )
        let metadata = MobileFileMetadata(
            displayName: "Shared Markdown",
            byteCount: 18,
            contentTypeIdentifier: "net.daringfireball.markdown",
            modifiedAt: nil
        )

        let result = MarkdownLoadResult(
            handle: handle,
            metadata: metadata,
            source: "# Shared\n\nBody text",
            encoding: .utf8,
            lineEnding: .lf,
            loadedAt: loadedAt
        )

        XCTAssertEqual(result.handle.origin, .shareText)
        XCTAssertEqual(result.metadata.byteCount, 18)
        XCTAssertEqual(result.source, "# Shared\n\nBody text")
        XCTAssertEqual(result.encoding, .utf8)
        XCTAssertEqual(result.lineEnding, .lf)
        XCTAssertEqual(result.loadedAt, loadedAt)
    }

    func testRenderBlockIDsAreStableFromKindSourceRangeAndOrdinal() {
        let range = MarkdownSourceRange(
            startUTF8Offset: 0,
            endUTF8Offset: 12,
            startLine: 1,
            endLine: 1
        )
        let first = MarkdownRenderBlock(
            kind: .heading,
            sourceRange: range,
            ordinal: 0,
            textPreview: "Title"
        )
        let same = MarkdownRenderBlock(
            kind: .heading,
            sourceRange: range,
            ordinal: 0,
            textPreview: "Title changed after inline styling"
        )
        let next = MarkdownRenderBlock(
            kind: .heading,
            sourceRange: range,
            ordinal: 1,
            textPreview: "Title"
        )
        let document = MarkdownRenderDocument(
            blocks: [first, next],
            sourceByteCount: 128
        )

        XCTAssertTrue(range.isValid)
        XCTAssertEqual(first.id, same.id)
        XCTAssertNotEqual(first.id, next.id)
        XCTAssertEqual(first.id.rawValue, "heading:0:12:1:1:0")
        XCTAssertEqual(document.block(id: first.id), first)
        XCTAssertEqual(document.sourceByteCount, 128)
    }

    func testMarkdownParserAdapterBuildsRenderBlocksWithSourceRanges() {
        let source = """
        # Title

        Paragraph one
        continues.

        - [x] Done
        - [ ] Todo

        | A | B |
        | --- | --- |
        | 1 | 2 |

        ```swift
        let value = 1
        ```

        ```mermaid
        flowchart TD
        ```

        <details>
        <summary>More</summary>
        </details>
        """

        let document = MarkdownParserAdapter().parse(source)

        XCTAssertEqual(
            document.blocks.map(\.kind),
            [
                .heading,
                .paragraph,
                .taskList,
                .table,
                .codeFence,
                .richFallback,
                .htmlFallback
            ]
        )
        XCTAssertEqual(document.sourceByteCount, source.utf8.count)
        XCTAssertTrue(document.blocks.allSatisfy { $0.sourceRange.isValid })
        XCTAssertEqual(document.blocks[0].sourceRange.startLine, 1)
        XCTAssertEqual(document.blocks[0].sourceRange.endLine, 1)
        XCTAssertEqual(document.blocks[1].sourceRange.startLine, 3)
        XCTAssertEqual(document.blocks[1].sourceRange.endLine, 4)
        XCTAssertEqual(document.blocks[5].textPreview, "```mermaid flowchart TD ```")

        let reparsed = MarkdownParserAdapter().parse(source)
        XCTAssertEqual(document.blocks.map(\.id), reparsed.blocks.map(\.id))
    }

    func testMarkdownParserAdapterClassifiesCanonicalRichFixtureSurface() throws {
        let fixtureURL = Self.packageRoot
            .appendingPathComponent("Tests")
            .appendingPathComponent("Fixtures")
            .appendingPathComponent("Markdown")
            .appendingPathComponent("rich-preview.md")
        let source = try String(contentsOf: fixtureURL, encoding: .utf8)

        let document = MarkdownParserAdapter().parse(source)
        let kinds = Set(document.blocks.map(\.kind))

        XCTAssertEqual(document.sourceByteCount, source.utf8.count)
        XCTAssertTrue(document.blocks.allSatisfy { $0.sourceRange.isValid })
        XCTAssertTrue(document.blocks.allSatisfy { !$0.textPreview.isEmpty })
        XCTAssertTrue(kinds.isSuperset(of: [
            .heading,
            .paragraph,
            .blockquote,
            .unorderedList,
            .orderedList,
            .taskList,
            .table,
            .codeFence,
            .richFallback,
            .image,
            .horizontalRule,
            .footnote,
            .htmlFallback
        ]))
        XCTAssertTrue(
            document.blocks.contains {
                $0.kind == .richFallback && $0.textPreview.contains("```mermaid")
            }
        )
        XCTAssertTrue(
            document.blocks.contains {
                $0.kind == .richFallback && $0.textPreview.contains("$$")
            }
        )
    }

    func testFastMDErrorCodesCoverStageOneCategories() {
        let categories = Set(FastMDErrorCode.allCases.map(\.category))

        XCTAssertEqual(categories, Set(FastMDErrorCategory.allCases))
        XCTAssertEqual(FastMDErrorCode.openFailed.category, .open)
        XCTAssertEqual(FastMDErrorCode.unsupportedEncoding.category, .read)
        XCTAssertEqual(FastMDErrorCode.parseFailed.category, .parse)
        XCTAssertEqual(FastMDErrorCode.renderFailed.category, .render)
        XCTAssertEqual(FastMDErrorCode.searchFailed.category, .search)
        XCTAssertEqual(FastMDErrorCode.editConflict.category, .edit)
        XCTAssertEqual(FastMDErrorCode.externalMutation.category, .save)
        XCTAssertEqual(FastMDErrorCode.linkBlocked.category, .link)
        XCTAssertEqual(FastMDErrorCode.permissionLost.category, .permission)
        XCTAssertEqual(FastMDErrorCode.securityBlocked.category, .security)
    }

    func testMobileLinkPolicyAllowsConfirmsAndBlocksByScheme() {
        let policy = MobileLinkPolicy()

        XCTAssertEqual(
            policy.decision(for: "mailto:reader@example.com"),
            MobileLinkPolicyDecision(
                kind: .allowed,
                normalizedURLString: "mailto:reader@example.com"
            )
        )
        XCTAssertEqual(
            policy.decision(for: "https://example.com/doc.md"),
            MobileLinkPolicyDecision(
                kind: .confirm,
                normalizedURLString: "https://example.com/doc.md"
            )
        )
        XCTAssertEqual(
            policy.decision(for: "javascript:alert(1)"),
            MobileLinkPolicyDecision(
                kind: .blocked,
                normalizedURLString: "javascript:alert(1)",
                reason: .dangerousScheme
            )
        )
        XCTAssertEqual(
            policy.decision(for: "data:text/html;base64,PHNjcmlwdD4="),
            MobileLinkPolicyDecision(
                kind: .blocked,
                normalizedURLString: "data:text/html;base64,PHNjcmlwdD4=",
                reason: .dangerousScheme
            )
        )
        XCTAssertEqual(
            policy.decision(for: "fastmd-local-anchor"),
            MobileLinkPolicyDecision(
                kind: .blocked,
                normalizedURLString: "fastmd-local-anchor",
                reason: .missingScheme
            )
        )
    }

    func testMobileLinkPolicyBlocksRemoteResourcesByDefault() {
        let policy = MobileLinkPolicy()

        XCTAssertEqual(
            policy.decision(for: "https://example.com/image.png", isRemoteResource: true),
            MobileLinkPolicyDecision(
                kind: .blocked,
                normalizedURLString: "https://example.com/image.png",
                reason: .remoteResourceDisabled
            )
        )
    }

    func testIOSSecurityPostureContractsDefaultToStageOneClosedState() {
        let imagePolicy = IOSLocalImageDownsamplePolicy()
        let releasePosture = IOSReleaseSecurityPosture()

        XCTAssertEqual(imagePolicy.implementation, .imageIO)
        XCTAssertEqual(imagePolicy.maximumPixelDimension, 2048)
        XCTAssertTrue(imagePolicy.createsThumbnailFromImageIfAbsent)
        XCTAssertTrue(imagePolicy.createsThumbnailWithTransform)
        XCTAssertFalse(imagePolicy.cachesFullSizeImageImmediately)
        XCTAssertFalse(imagePolicy.decodesRemoteImages)
        XCTAssertTrue(imagePolicy.satisfiesStageOneLocalImageRule)


        XCTAssertFalse(releasePosture.appTransportSecurityAllowsArbitraryLoads)
        XCTAssertFalse(releasePosture.privacyManifestTracksUsers)
        XCTAssertTrue(releasePosture.backgroundModes.isEmpty)
        XCTAssertFalse(releasePosture.usesWKWebViewRichRendering)
        XCTAssertEqual(releasePosture.localRendererPolicy.mode, .nativeFallbackOnly)
        XCTAssertEqual(releasePosture.appTransportSecurityStatus, .satisfied)
        XCTAssertEqual(releasePosture.privacyManifestStatus, .satisfied)
        XCTAssertEqual(releasePosture.backgroundModeStatus, .satisfied)
        XCTAssertEqual(releasePosture.richRendererStatus, .satisfied)
        XCTAssertTrue(releasePosture.satisfiesStageOneReleasePosture)
    }

    func testIOSReleaseSecurityPostureBlocksBroadATSPrivacyBackgroundAndUnsafeWKWebView() {
        let broadATS = IOSReleaseSecurityPosture(appTransportSecurityAllowsArbitraryLoads: true)
        let tracking = IOSReleaseSecurityPosture(privacyManifestTracksUsers: true)
        let backgroundMode = IOSReleaseSecurityPosture(backgroundModes: ["fetch"])
        let unsafeWKWebView = IOSReleaseSecurityPosture(
            usesWKWebViewRichRendering: true,
            localRendererPolicy: .nativeFallbackOnly
        )
        let safeWKWebView = IOSReleaseSecurityPosture(
            usesWKWebViewRichRendering: true,
            localRendererPolicy: .vendoredLocalBundle(bundleResourceRoot: "FastMDRenderers")
        )

        XCTAssertEqual(broadATS.appTransportSecurityStatus, .blocked)
        XCTAssertFalse(broadATS.satisfiesStageOneReleasePosture)
        XCTAssertEqual(tracking.privacyManifestStatus, .blocked)
        XCTAssertFalse(tracking.satisfiesStageOneReleasePosture)
        XCTAssertEqual(backgroundMode.backgroundModeStatus, .blocked)
        XCTAssertFalse(backgroundMode.satisfiesStageOneReleasePosture)
        XCTAssertEqual(unsafeWKWebView.richRendererStatus, .blocked)
        XCTAssertFalse(unsafeWKWebView.satisfiesStageOneReleasePosture)

        XCTAssertEqual(safeWKWebView.richRendererStatus, .satisfied)
        XCTAssertTrue(safeWKWebView.satisfiesStageOneReleasePosture)
    }

    func testMobilePerformanceProfilesCoverAndroidAndIOSContracts() {
        let profiles: [MobilePerformanceProfile] = [
            .androidLegacyEfficient,
            .iOSPhone12Standard,
            .iOSMemoryConstrained
        ]

        XCTAssertEqual(Set(profiles.map(\.platform)), [.android, .iOS])
        XCTAssertTrue(profiles.allSatisfy(\.keepsFileIOOffMainActor))
        XCTAssertTrue(profiles.allSatisfy(\.keepsParseAndSearchOffMainActor))
        XCTAssertTrue(profiles.allSatisfy(\.usesLazyBlockRendering))
        XCTAssertTrue(profiles.allSatisfy(\.boundsLocalImageDecode))
        XCTAssertFalse(MobilePerformanceProfile.iOSPhone12Standard.disablesExpensiveAnimations)
        XCTAssertTrue(MobilePerformanceProfile.iOSMemoryConstrained.disablesExpensiveAnimations)
    }

    func testLocalRichRendererAssetPolicyDefaultsToOfflineNativeFallback() {
        let policy = LocalRichRendererAssetPolicy.nativeFallbackOnly

        XCTAssertEqual(policy.mode, .nativeFallbackOnly)
        XCTAssertEqual(policy.allowedBlockKinds, [.mermaid, .mallard, .inlineMath, .blockMath])
        XCTAssertTrue(policy.allowedDependencyKinds.isEmpty)
        XCTAssertNil(policy.bundleResourceRoot)
        XCTAssertFalse(policy.allowsNetworkRequests)
        XCTAssertFalse(policy.allowsCDNResources)
        XCTAssertFalse(policy.allowsExternalNavigation)
        XCTAssertFalse(policy.allowsDataURLs)
        XCTAssertFalse(policy.allowsIFrames)
    }

    func testVendoredRichRendererPolicyStillBlocksNetworkSurfaces() {
        let policy = LocalRichRendererAssetPolicy.vendoredLocalBundle(
            bundleResourceRoot: "RichRendererAssets"
        )

        XCTAssertEqual(policy.mode, .vendoredLocalBundle)
        XCTAssertEqual(policy.allowedDependencyKinds, [.javascript, .css, .font])
        XCTAssertEqual(policy.bundleResourceRoot, "RichRendererAssets")
        XCTAssertFalse(policy.allowsNetworkRequests)
        XCTAssertFalse(policy.allowsCDNResources)
        XCTAssertFalse(policy.allowsExternalNavigation)
        XCTAssertFalse(policy.allowsDataURLs)
        XCTAssertFalse(policy.allowsIFrames)
    }

    func testNativeRichRendererRuntimeAuditRequiresNoBundledAssets() {
        let audit = LocalRichRendererRuntimeAudit()

        XCTAssertTrue(audit.usesNativeFallbackOnly)
        XCTAssertFalse(audit.requiresVendoredAssetPackaging)
        XCTAssertEqual(audit.packagingStatus, .notRequiredNativeFallback)
        XCTAssertTrue(audit.blocksAllNetworkAndNavigationSurfaces)
        XCTAssertTrue(audit.canRenderStageOneRichBlocksOffline)
        XCTAssertTrue(audit.declaredAssetNames.isEmpty)
    }

    func testIOSDocumentEntryCoordinatorRoutesLauncherAndDocumentPicker() throws {
        let coordinator = IOSDocumentEntryCoordinator()
        let documentURL = URL(fileURLWithPath: "/tmp/notes.markdown")

        XCTAssertEqual(
            try coordinator.action(for: IOSDocumentEntryRequest(entryPoint: .launcher)),
            .showLauncher
        )
        XCTAssertEqual(
            try coordinator.action(
                for: IOSDocumentEntryRequest(
                    entryPoint: .documentPicker,
                    url: documentURL,
                    isUserSelected: true
                )
            ),
            .openDocumentURL(documentURL, origin: .documentPicker, persistBookmark: true)
        )
    }

    func testIOSDocumentEntryCoordinatorRoutesFilesAndShareDocumentURLsWithoutBookmarks() throws {
        let coordinator = IOSDocumentEntryCoordinator()
        let filesURL = URL(fileURLWithPath: "/tmp/from-files.md")
        let sharedURL = URL(fileURLWithPath: "/tmp/shared.mkd")

        XCTAssertEqual(
            try coordinator.action(
                for: IOSDocumentEntryRequest(entryPoint: .filesAppOpen, url: filesURL)
            ),
            .openDocumentURL(filesURL, origin: .filesAppOpen, persistBookmark: false)
        )
        XCTAssertEqual(
            try coordinator.action(
                for: IOSDocumentEntryRequest(entryPoint: .shareDocumentURL, url: sharedURL)
            ),
            .openDocumentURL(sharedURL, origin: .shareDocumentURL, persistBookmark: false)
        )
    }

    func testIOSDocumentEntryCoordinatorRejectsUnsupportedDocumentURL() {
        let coordinator = IOSDocumentEntryCoordinator()
        let unsupportedURL = URL(fileURLWithPath: "/tmp/image.png")

        XCTAssertThrowsError(
            try coordinator.action(
                for: IOSDocumentEntryRequest(entryPoint: .documentPicker, url: unsupportedURL)
            )
        ) { error in
            XCTAssertEqual(error as? IOSDocumentEntryError, .unsupportedDocumentType)
        }
    }

    func testIOSShareTextEntryProducesTemporaryReadOnlyLoadResult() throws {
        let coordinator = IOSDocumentEntryCoordinator()
        let loadedAt = Date(timeIntervalSince1970: 1_777_800_000)

        let result = try coordinator.makeTemporarySharedTextLoadResult(
            text: "  # Shared\r\n\r\nBody\n  ",
            displayName: "Shared Note",
            loadedAt: loadedAt
        )

        XCTAssertEqual(result.handle.displayName, "Shared Note")
        XCTAssertEqual(result.handle.origin, .shareText)
        XCTAssertEqual(result.handle.access, .readOnly)
        XCTAssertNil(result.handle.bookmarkData)
        XCTAssertEqual(result.metadata.displayName, "Shared Note")
        XCTAssertEqual(result.metadata.byteCount, result.source.utf8.count)
        XCTAssertEqual(result.source, "# Shared\r\n\r\nBody")
        XCTAssertEqual(result.lineEnding, .crlf)
        XCTAssertEqual(result.loadedAt, loadedAt)
    }

    func testIOSShareTextEntryRejectsEmptyText() {
        let coordinator = IOSDocumentEntryCoordinator()

        XCTAssertThrowsError(
            try coordinator.action(
                for: IOSDocumentEntryRequest(entryPoint: .shareText, sharedText: " \n\t ")
            )
        ) { error in
            XCTAssertEqual(error as? IOSDocumentEntryError, .emptySharedText)
        }
    }

    func testIOSRecentDocumentStoreKeepsBookmarkMetadataWithoutDocumentContent() throws {
        var store = IOSRecentDocumentStore()
        let openedAt = Date(timeIntervalSince1970: 1_777_800_100)
        let url = URL(fileURLWithPath: "/tmp/secret-note.md")

        try store.upsertUserSelectedDocument(
            url: url,
            bookmarkData: Data([0xF0, 0x0D]),
            contentTypeIdentifier: "net.daringfireball.markdown",
            openedAt: openedAt,
            byteCount: 4096
        )

        let record = try XCTUnwrap(store.record(identifier: "ios:bookmark:/tmp/secret-note.md"))

        XCTAssertEqual(record.displayName, "secret-note.md")
        XCTAssertEqual(record.bookmarkData, Data([0xF0, 0x0D]))
        XCTAssertEqual(record.contentTypeIdentifier, "net.daringfireball.markdown")
        XCTAssertEqual(record.lastOpenedAt, openedAt)
        XCTAssertEqual(record.byteCount, 4096)
        XCTAssertEqual(record.handle.origin, .recentBookmark)
        XCTAssertEqual(record.handle.bookmarkData, Data([0xF0, 0x0D]))
        XCTAssertFalse(String(describing: record).contains("# Secret"))
    }

    func testIOSRecentDocumentStoreRequiresBookmarkData() {
        var store = IOSRecentDocumentStore()

        XCTAssertThrowsError(
            try store.upsertUserSelectedDocument(
                url: URL(fileURLWithPath: "/tmp/note.md"),
                bookmarkData: Data(),
                contentTypeIdentifier: nil
            )
        ) { error in
            XCTAssertEqual(error as? IOSDocumentEntryError, .bookmarkCreationFailed)
        }
    }

    func testIOSBookmarkResolverMapsStaleBookmarksToPermissionLost() {
        let record = IOSRecentDocumentRecord(
            identifier: "ios:bookmark:/tmp/stale.md",
            displayName: "stale.md",
            bookmarkData: Data([0x01]),
            contentTypeIdentifier: "net.daringfireball.markdown",
            lastOpenedAt: Date(timeIntervalSince1970: 1_777_800_200)
        )
        let resolver = IOSBookmarkResolver()
        let resolvedURL = URL(fileURLWithPath: "/tmp/stale.md")

        XCTAssertEqual(
            resolver.resolve(record: record, resolvedURL: resolvedURL, isStale: false),
            .resolved(resolvedURL, handle: record.handle)
        )
        XCTAssertEqual(
            resolver.resolve(record: record, resolvedURL: resolvedURL, isStale: true),
            .permissionLost
        )
        XCTAssertEqual(
            resolver.resolve(record: record, resolvedURL: nil, isStale: false),
            .permissionLost
        )
    }

    func testIOSSecurityScopedAccessBalancesStartAndStopAroundOperation() throws {
        let url = URL(fileURLWithPath: "/tmp/non-security-scoped.md")
        var observedAccess: IOSSecurityScopedAccess?

        let value = IOSSecurityScopedAccess.withAccess(to: url) { access in
            observedAccess = access
            return "loaded"
        }

        XCTAssertEqual(value, "loaded")
        XCTAssertEqual(observedAccess?.url, url)
        XCTAssertNotNil(observedAccess?.didStartAccessing)
    }

    func testIOSDocumentFileIOLoadsMarkdownThroughSecurityScopedAccess() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: directory)
        }

        let url = directory.appendingPathComponent("loaded.md")
        try Data([0xEF, 0xBB, 0xBF] + Array("# Loaded\r\n\r\nBody".utf8)).write(to: url)

        let loadedAt = Date(timeIntervalSince1970: 1_777_800_300)
        let result = try IOSDocumentFileIO().loadDocument(
            at: url,
            origin: .documentPicker,
            access: .readWrite,
            bookmarkData: Data([0xAB]),
            loadedAt: loadedAt
        )

        XCTAssertEqual(result.handle.identifier, "ios:url:\(url.path)")
        XCTAssertEqual(result.handle.displayName, "loaded.md")
        XCTAssertEqual(result.handle.origin, .documentPicker)
        XCTAssertEqual(result.handle.access, .readWrite)
        XCTAssertEqual(result.handle.bookmarkData, Data([0xAB]))
        XCTAssertEqual(result.metadata.displayName, "loaded.md")
        XCTAssertEqual(result.metadata.byteCount, 19)
        XCTAssertEqual(result.source, "# Loaded\r\n\r\nBody")
        XCTAssertEqual(result.encoding, .utf8WithBOM)
        XCTAssertEqual(result.lineEnding, .crlf)
        XCTAssertEqual(result.loadedAt, loadedAt)
    }

    func testIOSDocumentFileIOLoadsMarkdownOffMainActor() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: directory)
        }

        let url = directory.appendingPathComponent("background-load.md")
        try "# Background\n\nLoad".data(using: .utf8)?.write(to: url)

        let result = try await IOSDocumentFileIO().loadDocumentOffMainActor(
            at: url,
            origin: .documentPicker
        )

        XCTAssertEqual(result.value.source, "# Background\n\nLoad")
        XCTAssertEqual(result.value.handle.origin, .documentPicker)
        XCTAssertTrue(result.execution.scheduledWithDetachedTask)
        XCTAssertTrue(result.execution.stayedOffMainThread)
    }

    func testIOSDocumentFileIOSavesMarkdownThroughSecurityScopedAccess() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: directory)
        }

        let url = directory.appendingPathComponent("saved.md")

        try IOSDocumentFileIO().saveDocument(source: "# Saved\n\nBody", to: url)

        XCTAssertEqual(try String(contentsOf: url, encoding: .utf8), "# Saved\n\nBody")
    }

    func testIOSDocumentSavePlannerPreservesBOMAndCRLFWithoutDuplicateBOM() throws {
        let loadResult = makeLoadedDocument(
            displayName: "bom-crlf.md",
            source: "# Original\r\n\r\nBody",
            encoding: .utf8WithBOM,
            lineEnding: .crlf
        )

        let plan = try IOSDocumentSavePlanner().makePlan(
            editedSource: "\u{FEFF}# Changed\n\nBody",
            for: loadResult
        )

        XCTAssertTrue(plan.writesCompleteOutput)
        XCTAssertEqual(plan.encoding, .utf8WithBOM)
        XCTAssertEqual(plan.lineEnding, .crlf)
        XCTAssertEqual(plan.normalizedSource, "# Changed\r\n\r\nBody")
        XCTAssertEqual(
            plan.completeOutput,
            Data([0xEF, 0xBB, 0xBF] + Array("# Changed\r\n\r\nBody".utf8))
        )
        XCTAssertFalse(plan.completeOutput.dropFirst(3).starts(with: [0xEF, 0xBB, 0xBF]))
    }

    func testIOSDocumentSavePlannerFailsClosedForReadOnlyAndUnsupportedEncoding() {
        let readOnly = makeLoadedDocument(
            displayName: "readonly.md",
            source: "# Readonly",
            access: .readOnly
        )
        let unsupported = makeLoadedDocument(
            displayName: "legacy.md",
            source: "# Legacy",
            encoding: .unsupported
        )
        let planner = IOSDocumentSavePlanner()

        XCTAssertThrowsError(
            try planner.makePlan(editedSource: "# Changed", for: readOnly)
        ) { error in
            XCTAssertEqual(error as? IOSDocumentSaveError, .readOnlyDocument)
        }

        XCTAssertThrowsError(
            try planner.makePlan(editedSource: "# Changed", for: unsupported)
        ) { error in
            XCTAssertEqual(error as? IOSDocumentSaveError, .unsupportedEncoding)
        }
    }

    func testIOSDocumentFileIOSaveUsesCompleteOutputWithPreservedEncodingAndLineEnding() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: directory)
        }

        let url = directory.appendingPathComponent("preserved.md")
        let loadResult = makeLoadedDocument(
            displayName: "preserved.md",
            source: "# Original\r\n\r\nBody",
            encoding: .utf8WithBOM,
            lineEnding: .crlf
        )
        try Data([0xEF, 0xBB, 0xBF] + Array("# Original\r\n\r\nBody".utf8)).write(to: url)

        let result = try IOSDocumentFileIO().saveDocument(
            editedSource: "# Saved\n\nBody",
            for: loadResult,
            to: url
        )

        XCTAssertEqual(
            try Data(contentsOf: url),
            Data([0xEF, 0xBB, 0xBF] + Array("# Saved\r\n\r\nBody".utf8))
        )
        XCTAssertEqual(result.savedSource, "# Saved\r\n\r\nBody")
        XCTAssertEqual(result.encoding, .utf8WithBOM)
        XCTAssertEqual(result.lineEnding, .crlf)
        XCTAssertEqual(result.byteCount, 18)
        XCTAssertNil(result.retainedDirtyBufferAfterFailure)
    }

    func testIOSDocumentFileIOSavesMarkdownOffMainActor() async throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: directory)
        }

        let url = directory.appendingPathComponent("background-save.md")
        let loadResult = makeLoadedDocument(
            displayName: "background-save.md",
            source: "# Original\n\nBody"
        )
        try "# Original\n\nBody".data(using: .utf8)?.write(to: url)

        let result = try await IOSDocumentFileIO().saveDocumentOffMainActor(
            editedSource: "# Saved\n\nBody",
            for: loadResult,
            to: url
        )

        XCTAssertEqual(result.value.savedSource, "# Saved\n\nBody")
        XCTAssertEqual(try String(contentsOf: url, encoding: .utf8), "# Saved\n\nBody")
        XCTAssertTrue(result.execution.scheduledWithDetachedTask)
        XCTAssertTrue(result.execution.stayedOffMainThread)
    }

    func testIOSDocumentFileIOSaveDetectsExternalMutationBeforeWrite() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: directory)
        }

        let url = directory.appendingPathComponent("external-change.md")
        let loadResult = makeLoadedDocument(
            displayName: "external-change.md",
            source: "# Original\n\nBody"
        )
        try "# Changed elsewhere\n\nBody".data(using: .utf8)?.write(to: url)

        XCTAssertThrowsError(
            try IOSDocumentFileIO().saveDocument(
                editedSource: "# User edit\n\nBody",
                for: loadResult,
                to: url
            )
        ) { error in
            XCTAssertEqual(
                error as? IOSDocumentSaveError,
                .externalMutation(retainedDirtyBuffer: "# User edit\n\nBody")
            )
        }
        XCTAssertEqual(
            try String(contentsOf: url, encoding: .utf8),
            "# Changed elsewhere\n\nBody"
        )
    }

    func testCanonicalMarkdownFixtureMatrixExistsAndIsSeeded() throws {
        let fixtureDirectory = Self.packageRoot
            .appendingPathComponent("Tests")
            .appendingPathComponent("Fixtures")
            .appendingPathComponent("Markdown")

        var isDirectory: ObjCBool = false
        XCTAssertTrue(
            FileManager.default.fileExists(atPath: fixtureDirectory.path, isDirectory: &isDirectory),
            "Expected iOS Markdown fixture directory at \(fixtureDirectory.path)"
        )
        XCTAssertTrue(isDirectory.boolValue)

        for fixtureName in Self.canonicalMarkdownFixtureNames {
            let fixtureURL = fixtureDirectory.appendingPathComponent(fixtureName)
            let attributes = try FileManager.default.attributesOfItem(atPath: fixtureURL.path)
            let fileSize = try XCTUnwrap(attributes[.size] as? NSNumber)

            XCTAssertGreaterThan(
                fileSize.intValue,
                0,
                "\(fixtureName) should be present and non-empty"
            )
        }
    }

    func testRichPreviewFixtureMatchesSharedCanonicalFixture() throws {
        let iosFixtureURL = Self.packageRoot
            .appendingPathComponent("Tests")
            .appendingPathComponent("Fixtures")
            .appendingPathComponent("Markdown")
            .appendingPathComponent("rich-preview.md")
        let sharedFixtureURL = Self.packageRoot
            .deletingLastPathComponent()
            .appendingPathComponent("Tests")
            .appendingPathComponent("Fixtures")
            .appendingPathComponent("Markdown")
            .appendingPathComponent("rich-preview.md")

        XCTAssertEqual(
            try Data(contentsOf: iosFixtureURL),
            try Data(contentsOf: sharedFixtureURL),
            "iOS rich-preview.md should remain a platform-local copy of the shared canonical fixture"
        )
    }

    private func makeLoadedDocument(
        displayName: String,
        source: String,
        access: MobileDocumentAccess = .readWrite,
        encoding: MarkdownTextEncoding = .utf8,
        lineEnding: MarkdownLineEnding? = nil
    ) -> MarkdownLoadResult {
        let handle = MobileDocumentHandle(
            identifier: "ios:url:/tmp/\(displayName)",
            displayName: displayName,
            origin: .documentPicker,
            access: access
        )
        return MarkdownLoadResult(
            handle: handle,
            metadata: MobileFileMetadata(
                displayName: displayName,
                byteCount: encoding == .utf8WithBOM ? source.utf8.count + 3 : source.utf8.count,
                contentTypeIdentifier: "net.daringfireball.markdown"
            ),
            source: source,
            encoding: encoding,
            lineEnding: lineEnding ?? MarkdownLineEnding.detect(in: source),
            loadedAt: Date(timeIntervalSince1970: 1_777_802_200)
        )
    }

}
