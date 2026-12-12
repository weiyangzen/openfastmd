import Foundation
import XCTest
@testable import FastMDMobileCore

final class RendererPolicyTests: XCTestCase {
    func testRichRendererAuditRejectsDuplicatesAndUnsafeAssetNames() {
        let valid = LocalRichRendererRuntimeAudit(
            policy: .vendoredLocalBundle(bundleResourceRoot: "FastMDRenderers"),
            declaredAssetNames: ["diagram/bundle.min.mjs", "diagram/theme.css", "fonts/main.woff2", "shell/view.htm"]
        )
        XCTAssertTrue(valid.requiresVendoredAssetPackaging)
        XCTAssertTrue(valid.declaredAssetNamesAreUnique)
        XCTAssertTrue(valid.declaredAssetNamesAreLocalBundleReferences)
        XCTAssertEqual(valid.packagingStatus, .packagedLocalAssets)
        XCTAssertTrue(valid.canRenderStageOneRichBlocksOffline)

        let dup = LocalRichRendererRuntimeAudit(
            policy: .vendoredLocalBundle(bundleResourceRoot: "FastMDRenderers"),
            declaredAssetNames: ["bundle.js", "bundle.js"]
        )
        XCTAssertFalse(dup.declaredAssetNamesAreUnique)
        XCTAssertEqual(dup.packagingStatus, .missingLocalAssets)

        for unsafe in ["https://cdn.example.com/a.js", "javascript:alert(1)", "data:text/javascript;base64,QQ==", "/abs.js", "../escape.js", "a\\b.woff2", " spaced.js", "a.js?x=1", "a.css#h", "config.json"] {
            let audit = LocalRichRendererRuntimeAudit(
                policy: .vendoredLocalBundle(bundleResourceRoot: "FastMDRenderers"),
                declaredAssetNames: [unsafe]
            )
            XCTAssertFalse(audit.declaredAssetNamesAreLocalBundleReferences, unsafe)
            XCTAssertEqual(audit.packagingStatus, .missingLocalAssets)
        }
    }

    func testRequestBlockingPolicyAllowsBundledOnlyAndBlocksNetworkAndIFrames() throws {
        let root = URL(fileURLWithPath: "/App/FastMD.app/FastMDRenderers")
        let policy = IOSRichRendererRequestBlockingPolicy(bundledRendererRoot: root)

        XCTAssertEqual(policy.decision(for: root.appendingPathComponent("index.html"), context: .mainDocument).kind, .allowed)
        XCTAssertEqual(policy.decision(for: root.appendingPathComponent("app.mjs"), context: .script).kind, .allowed)
        XCTAssertEqual(policy.decision(for: root.appendingPathComponent("theme.css"), context: .stylesheet).kind, .allowed)
        XCTAssertEqual(policy.decision(for: root.appendingPathComponent("fonts/body.woff2"), context: .font).kind, .allowed)
        XCTAssertEqual(policy.decision(for: root.appendingPathComponent("images/diagram.webp"), context: .image).kind, .allowed)

        XCTAssertEqual(policy.decision(for: URL(fileURLWithPath: "/tmp/other.js"), context: .script).reason, .nonBundledFile)
        XCTAssertEqual(policy.decision(for: root.appendingPathComponent("../secret.js"), context: .script).reason, .nonBundledFile)
        XCTAssertEqual(policy.decision(for: root.appendingPathComponent("app.js"), context: .stylesheet).reason, .unsupportedRendererAssetType)

        XCTAssertTrue(policy.blocksAllStageOneForbiddenRequests(
            sampleRemoteURL: try XCTUnwrap(URL(string: "https://cdn.example.com/a.js")),
            sampleExternalNavigationURL: try XCTUnwrap(URL(string: "https://example.com/out")),
            sampleJavaScriptURL: try XCTUnwrap(URL(string: "javascript:alert(1)")),
            sampleDataURL: try XCTUnwrap(URL(string: "data:text/html;base64,QQ==")),
            sampleIframeURL: root.appendingPathComponent("frame.html")
        ))
    }

    func testNativeRendererCoversAllMarkdownBlocksAndSanitizesHTML() throws {
        let source = """
        # H1
        ## H2

        Mixed **bold** *it* ***bi*** ~~del~~ `code` <mark>hi</mark> <sub>2</sub> <sup>3</sup> $E=mc^2$ [ext](https://example.com) <hello@example.com> \\*escaped\\*

        > Level 1
        > > Level 2

        - [x] Done
        - [ ] Open

        1. First
        2. Second

        | Col1 | Col2 |
        | --- | --- |
        | A | B |

        ```swift
        let x = 1
        ```

        ```mermaid
        flowchart TD
            A --> B
        ```

        ```mallard
        tree TD
          root "R"
        ```

        $$
        a^2 + b^2 = c^2
        $$

        ![Local](assets/local.png)

        ![Remote](https://example.com/remote.png)

        ---

        [^f1]: Footnote body

        <details><summary>Info</summary><script>alert(1)</script><p>Safe text</p></details>
        """
        let doc = MarkdownParserAdapter().parse(source)
        let blocks = MarkdownNativeRenderer().render(document: doc, source: source)

        XCTAssertTrue(blocks.contains { $0.role == .heading && $0.headingLevel == 1 })
        let para = try XCTUnwrap(blocks.first { $0.role == .paragraph })
        XCTAssertTrue(para.inlineRuns.contains { $0.styles.contains(.bold) && $0.text == "bold" })
        XCTAssertTrue(para.inlineRuns.contains { $0.styles.contains(.inlineMath) && $0.text == "E=mc^2" })
        XCTAssertTrue(para.inlineRuns.contains { $0.linkDecision?.kind == .confirm })
        XCTAssertTrue(para.inlineRuns.contains { $0.linkDecision?.kind == .allowed })

        XCTAssertEqual(blocks.first { $0.role == .blockquote }?.blockquoteLines.map(\.depth), [1, 2])
        XCTAssertEqual(blocks.first { $0.role == .taskList }?.listItems.map(\.checked), [true, false])
        XCTAssertEqual(blocks.first { $0.role == .orderedList }?.listItems.map(\.marker), ["1.", "2."])
        XCTAssertEqual(blocks.first { $0.role == .table }?.table?.rows.count, 2)
        XCTAssertEqual(blocks.first { $0.role == .codeFence }?.codeBlock?.language, "swift")

        let fallbacks = blocks.compactMap(\.richFallback)
        XCTAssertEqual(fallbacks.map(\.kind), [.mermaidDiagramSource, .mallardDiagramSource, .blockMath])
        XCTAssertTrue(fallbacks.allSatisfy { !$0.allowsNetworkRequests && !$0.allowsExternalNavigation && !$0.allowsRemoteSubresources })

        let images = blocks.compactMap(\.image)
        XCTAssertEqual(images.map(\.isRemote), [false, true])
        XCTAssertEqual(images.map(\.loadsAutomatically), [true, false])

        let html = try XCTUnwrap(blocks.first { $0.role == .htmlFallback }?.htmlFallback)
        XCTAssertEqual(html.kind, .detailsDisclosure)
        XCTAssertEqual(html.summary, "Info")
        XCTAssertFalse(html.sanitizedText.contains("alert"))
        XCTAssertTrue(html.sanitizedText.contains("Safe text"))
    }

    func testPreferencesTypographyAndThemeTokens() throws {
        let suiteName = "FastMD.Prefs.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = IOSReaderPreferencesStore()
        XCTAssertEqual(store.load(from: defaults), IOSReaderPreferences())
        store.save(IOSReaderPreferences(fontTier: .reader, themeScheme: .dark), to: defaults)
        XCTAssertEqual(store.load(from: defaults), IOSReaderPreferences(fontTier: .reader, themeScheme: .dark))

        for tier in MobileFontTier.allCases {
            let typo = NativeMarkdownTypography(fontTier: tier)
            XCTAssertGreaterThan(typo.metrics(for: .heading1).pointSize, typo.metrics(for: .paragraph).pointSize)
            XCTAssertTrue(typo.metrics(for: .code).usesMonospace)
        }
        XCTAssertNotEqual(IOSReaderSemanticColorTokens.tokens(for: .light), IOSReaderSemanticColorTokens.tokens(for: .dark))
    }
}
