import FastMDMobileCore
import Foundation
import SwiftUI

struct InspectedDiagramSelection: Identifiable, Equatable {
    let fence: ExtractedDiagramFence
    var id: Int { fence.index }
}

private struct StoredRecentDocumentRecord: Codable, Equatable {
    let identifier: String
    let displayName: String
    let bookmarkData: Data
    let contentTypeIdentifier: String?
    let lastOpenedAt: Date
    let byteCount: Int?
}

@MainActor
@available(iOS 15.0, *)
final class MobileReaderStore: ObservableObject {
    @Published private(set) var screenState: IOSReaderScreenState
    @Published private(set) var activeDocument: MarkdownLoadResult?
    @Published private(set) var diagramFences: [ExtractedDiagramFence] = []
    @Published private(set) var diagramSessions: [Int: DiagramBridgeSession] = [:]
    @Published var isDocumentPickerPresented = false
    @Published var isSearchVisible = false
    @Published var searchQuery = ""
    @Published var inspectedDiagram: InspectedDiagramSelection?
    @Published var pendingExternalLinkURL: URL?
    @Published var statusBanner: String?

    private let entryCoordinator = IOSDocumentEntryCoordinator()
    private let fileIO = IOSDocumentFileIO()
    private let engine = IOSReaderScreenEngine()
    private let preferencesStore = IOSReaderPreferencesStore()
    private let bookmarkResolver = IOSBookmarkResolver()
    private let linkPolicy = MobileLinkPolicy()
    private var recentStore: IOSRecentDocumentStore
    private var activeLoadTask: Task<Void, Never>?
    private var activeSearchTask: Task<Void, Never>?
    private var didProcessLaunchArguments = false

    private static let recentRecordsDefaultsKey = "fastmd.ios.recentDocumentBookmarks.v1"

    let appDisplayName: String
    let webBundleAvailable: Bool

    init(bundle: Bundle = .main) {
        let resolvedName = (bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let displayName = (resolvedName?.isEmpty == false) ? resolvedName! : "FastMD"
        self.appDisplayName = displayName
        self.webBundleAvailable = MobileWebBundleLocator.entry(in: bundle) != nil

        let prefs = preferencesStore.load()
        let savedRecords = Self.loadRecentRecords()
        self.recentStore = IOSRecentDocumentStore(records: savedRecords)

        let initial = IOSReaderScreenEngine().emptyState(
            recentDocuments: savedRecords.map(IOSRecentDocumentSummary.init(record:)),
            selectedFontTier: prefs.fontTier,
            themeScheme: prefs.themeScheme
        )
        self.screenState = Self.withTitle(displayName, on: initial)
    }

    var totalNetworkRequestCount: Int {
        diagramSessions.values.reduce(0) { $0 + $1.networkRequestCount }
    }

    var totalBlockedRequestCount: Int {
        diagramSessions.values.reduce(0) { $0 + $1.blockedRequestCount }
    }

    var securityPosture: IOSReleaseSecurityPosture {
        if webBundleAvailable {
            return IOSReleaseSecurityPosture(
                appTransportSecurityAllowsArbitraryLoads: false,
                privacyManifestTracksUsers: false,
                backgroundModes: [],
                usesWKWebViewRichRendering: true,
                localRendererPolicy: .vendoredLocalBundle(bundleResourceRoot: "WebBundle")
            )
        }
        return IOSReleaseSecurityPosture(
            appTransportSecurityAllowsArbitraryLoads: false,
            privacyManifestTracksUsers: false,
            backgroundModes: [],
            usesWKWebViewRichRendering: false,
            localRendererPolicy: .nativeFallbackOnly
        )
    }

    func handleLaunchArgumentsIfNeeded(_ arguments: [String] = CommandLine.arguments) {
        guard !didProcessLaunchArguments else { return }
        didProcessLaunchArguments = true

        if let path = argumentValue(after: "--open-file", in: arguments)
            ?? argumentValue(after: "-FASTMD_OPEN_FILE", in: arguments) {
            openLocalFileURL(URL(fileURLWithPath: path), entryPoint: .filesAppOpen)
            return
        }

        if let urlString = argumentValue(after: "--open-url", in: arguments)
            ?? argumentValue(after: "-FASTMD_OPEN_URL", in: arguments),
           let url = URL(string: urlString) {
            handleIncomingURL(url)
            return
        }

        if arguments.contains("--open-sample")
            || arguments.contains("--open-golden")
            || UserDefaults.standard.bool(forKey: "FASTMD_OPEN_SAMPLE") {
            openBundledSample()
        }
    }

    func openBundledSample() {
        let sampleURL = Bundle.main.url(forResource: "Sample", withExtension: "md")
            ?? Bundle.main.url(forResource: "Sample", withExtension: "md", subdirectory: "Resources")
        guard let sampleURL else {
            presentError(.openFailed, displayName: appDisplayName, message: "Bundled sample document is unavailable.")
            return
        }
        loadDocument(at: sampleURL, origin: .launcher, persistBookmark: false)
    }

    func openPickedDocument(at url: URL) {
        isDocumentPickerPresented = false
        openLocalFileURL(url, entryPoint: .documentPicker)
    }

    func handleIncomingURL(_ url: URL) {
        if url.isFileURL {
            openLocalFileURL(url, entryPoint: .filesAppOpen)
            return
        }

        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            presentError(.openFailed, displayName: appDisplayName, message: "Malformed incoming URL.")
            return
        }

        if components.host?.lowercased() == "sample" || components.path == "/sample" {
            openBundledSample()
            return
        }

        let queryItems = components.queryItems ?? []
        if let targetURLString = queryItems.first(where: { $0.name == "url" })?.value,
           let targetURL = URL(string: targetURLString), targetURL.isFileURL {
            openLocalFileURL(targetURL, entryPoint: .shareDocumentURL)
            return
        }

        if let sharedText = queryItems.first(where: { $0.name == "text" })?.value {
            let sharedName = queryItems.first(where: { $0.name == "name" })?.value ?? "Shared Markdown"
            openSharedText(sharedText, displayName: sharedName)
            return
        }

        presentError(.openFailed, displayName: appDisplayName, message: "Unsupported share action.")
    }

    func openRecentDocument(_ summary: IOSRecentDocumentSummary) {
        guard let record = recentStore.record(identifier: summary.identifier) else {
            presentError(.permissionLost, displayName: summary.displayName, message: "Document bookmark is no longer available.")
            return
        }

        var isStale = false
        let resolvedURL = try? URL(
            resolvingBookmarkData: record.bookmarkData,
            options: [],
            relativeTo: nil,
            bookmarkDataIsStale: &isStale
        )

        switch bookmarkResolver.resolve(record: record, resolvedURL: resolvedURL, isStale: isStale) {
        case .resolved(let url, _):
            loadDocument(at: url, origin: .recentBookmark, persistBookmark: true)
        case .permissionLost:
            presentError(.permissionLost, displayName: record.displayName, message: "Permission lost for recent file. Re-open it from the picker.")
        }
    }

    func clearRecentDocuments() {
        recentStore = IOSRecentDocumentStore()
        UserDefaults.standard.removeObject(forKey: Self.recentRecordsDefaultsKey)
        if screenState.isEmpty {
            screenState = Self.withTitle(
                appDisplayName,
                on: engine.emptyState(
                    recentDocuments: [],
                    selectedFontTier: screenState.selectedFontTier,
                    themeScheme: screenState.themeScheme
                )
            )
        }
    }

    func closeCurrentDocument() {
        activeLoadTask?.cancel()
        activeSearchTask?.cancel()
        activeDocument = nil
        diagramFences = []
        diagramSessions = [:]
        inspectedDiagram = nil
        isSearchVisible = false
        searchQuery = ""
        statusBanner = nil
        screenState = Self.withTitle(
            appDisplayName,
            on: engine.emptyState(
                recentDocuments: recentStore.records.map(IOSRecentDocumentSummary.init(record:)),
                selectedFontTier: screenState.selectedFontTier,
                themeScheme: screenState.themeScheme
            )
        )
    }

    func changeFontTier(_ tier: MobileFontTier) {
        preferencesStore.saveFontTier(tier)
        screenState = IOSReaderScreenState(
            readerState: screenState.readerState,
            title: screenState.title,
            subtitle: screenState.subtitle,
            selectedFontTier: tier,
            themeScheme: screenState.themeScheme,
            recentDocuments: screenState.recentDocuments,
            renderedBlocks: screenState.renderedBlocks,
            progress: screenState.progress,
            errorCode: screenState.errorCode,
            searchState: screenState.searchState,
            isOpenActionAvailable: screenState.isOpenActionAvailable,
            isSearchAvailable: screenState.isSearchAvailable,
            editSession: screenState.editSession
        )
    }

    func toggleThemeScheme() {
        let next: IOSReaderThemeScheme = screenState.themeScheme == .light ? .dark : .light
        preferencesStore.saveThemeScheme(next)
        screenState = IOSReaderScreenState(
            readerState: screenState.readerState,
            title: screenState.title,
            subtitle: screenState.subtitle,
            selectedFontTier: screenState.selectedFontTier,
            themeScheme: next,
            recentDocuments: screenState.recentDocuments,
            renderedBlocks: screenState.renderedBlocks,
            progress: screenState.progress,
            errorCode: screenState.errorCode,
            searchState: screenState.searchState,
            isOpenActionAvailable: screenState.isOpenActionAvailable,
            isSearchAvailable: screenState.isSearchAvailable,
            editSession: screenState.editSession
        )
    }

    func toggleSearch() {
        if isSearchVisible {
            clearSearch()
        } else if screenState.isSearchAvailable {
            isSearchVisible = true
        }
    }

    func updateSearchQuery(_ query: String) {
        searchQuery = query
        activeSearchTask?.cancel()
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            screenState = engine.clearSearch(from: screenState)
            return
        }
        let snapshot = screenState
        activeSearchTask = Task {
            let result = await engine.searchingStateOffMainActor(from: snapshot, query: trimmed)
            guard !Task.isCancelled else { return }
            self.screenState = result.value
        }
    }

    func nextSearchMatch() {
        screenState = engine.nextSearchMatch(from: screenState)
    }

    func previousSearchMatch() {
        screenState = engine.previousSearchMatch(from: screenState)
    }

    func clearSearch() {
        activeSearchTask?.cancel()
        isSearchVisible = false
        searchQuery = ""
        screenState = engine.clearSearch(from: screenState)
    }

    func updateDiagramSession(_ session: DiagramBridgeSession, for fenceIndex: Int) {
        if diagramSessions[fenceIndex] != session {
            diagramSessions[fenceIndex] = session
        }
    }

    func session(for fenceIndex: Int) -> DiagramBridgeSession {
        diagramSessions[fenceIndex] ?? DiagramBridgeSession(isReadOnly: true)
    }

    func toggleDualView(for fenceIndex: Int) {
        var current = session(for: fenceIndex)
        current.apply(.dualViewToggle(mode: nil))
        diagramSessions[fenceIndex] = current
    }

    func toggleTreeFold(for fenceIndex: Int, nodeID: String = "root") {
        var current = session(for: fenceIndex)
        current.apply(.treeFold(nodeID: nodeID, collapsed: nil))
        diagramSessions[fenceIndex] = current
    }

    func adjustZoom(for fenceIndex: Int, scale: Double) {
        var current = session(for: fenceIndex)
        current.apply(.pinchZoom(scale: scale))
        diagramSessions[fenceIndex] = current
    }

    func handleLinkTap(_ rawURLString: String) {
        let decision = linkPolicy.decision(for: rawURLString, isRemoteResource: false)
        switch decision.kind {
        case .confirm, .allowed:
            if let normalized = decision.normalizedURLString, let url = URL(string: normalized) {
                pendingExternalLinkURL = url
            }
        case .blocked:
            statusBanner = "Blocked unsafe link scheme."
        }
    }

    func diagramFence(for block: NativeMarkdownBlockPresentation) -> ExtractedDiagramFence? {
        diagramFences.first { fence in
            fence.startLine == block.sourceRange.startLine && fence.endLine == block.sourceRange.endLine
        } ?? diagramFences.first { fence in
            guard let kind = block.richFallback?.kind else { return false }
            let expected: DiagramFenceLang = kind == .mallardDiagramSource ? .mallard : .mermaid
            return fence.lang == expected && fence.source.trimmingCharacters(in: .whitespacesAndNewlines) == (block.richFallback?.source ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    private func openLocalFileURL(_ url: URL, entryPoint: IOSDocumentEntryPoint) {
        let displayName = IOSDisplayNamePolicy().displayName(for: url.lastPathComponent)
        do {
            let request = IOSDocumentEntryRequest(
                entryPoint: entryPoint,
                url: url,
                isUserSelected: entryPoint == .documentPicker
            )
            let action = try entryCoordinator.action(for: request)
            switch action {
            case .openDocumentURL(let validatedURL, let origin, let persistBookmark):
                loadDocument(at: validatedURL, origin: origin, persistBookmark: persistBookmark)
            case .loadSharedText(let text, let name):
                openSharedText(text, displayName: name)
            case .showLauncher:
                closeCurrentDocument()
            }
        } catch let error as IOSDocumentEntryError {
            let message: String
            switch error {
            case .unsupportedDocumentType:
                message = "Only Markdown files (.md, .markdown, .mdown, .mkd) can be opened."
            default:
                message = "Could not open \(displayName)."
            }
            presentError(.openFailed, displayName: displayName, message: message)
        } catch {
            presentError(.openFailed, displayName: displayName, message: "Could not open \(displayName).")
        }
    }

    private func openSharedText(_ text: String, displayName: String) {
        activeLoadTask?.cancel()
        activeSearchTask?.cancel()
        statusBanner = nil
        do {
            let loadResult = try entryCoordinator.makeTemporarySharedTextLoadResult(
                text: text,
                displayName: displayName
            )
            screenState = engine.renderingState(
                displayName: loadResult.metadata.displayName,
                selectedFontTier: screenState.selectedFontTier,
                themeScheme: screenState.themeScheme
            )
            activeLoadTask = Task {
                await renderLoadedResult(loadResult)
            }
        } catch {
            presentError(.openFailed, displayName: displayName, message: "Shared Markdown text was empty.")
        }
    }

    private func loadDocument(at url: URL, origin: MobileSourceOrigin, persistBookmark: Bool) {
        activeLoadTask?.cancel()
        activeSearchTask?.cancel()
        statusBanner = nil
        isSearchVisible = false
        searchQuery = ""

        let displayName = IOSDisplayNamePolicy().displayName(for: url.lastPathComponent)
        let fontTier = screenState.selectedFontTier
        let theme = screenState.themeScheme
        screenState = engine.loadingState(displayName: displayName, selectedFontTier: fontTier, themeScheme: theme)

        activeLoadTask = Task {
            let bookmarkData: Data? = persistBookmark
                ? IOSSecurityScopedAccess.withAccess(to: url) { _ in
                    try? url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
                }
                : nil

            do {
                let loadWork = try await fileIO.loadDocumentOffMainActor(
                    at: url,
                    origin: origin,
                    access: .readOnly,
                    bookmarkData: bookmarkData
                )
                guard !Task.isCancelled else { return }

                if persistBookmark, let bookmarkData {
                    try? recentStore.upsertUserSelectedDocument(
                        url: url,
                        bookmarkData: bookmarkData,
                        contentTypeIdentifier: loadWork.value.metadata.contentTypeIdentifier,
                        openedAt: loadWork.value.loadedAt,
                        byteCount: loadWork.value.metadata.byteCount
                    )
                    Self.saveRecentRecords(recentStore.records)
                }

                self.screenState = self.engine.renderingState(
                    displayName: loadWork.value.metadata.displayName,
                    selectedFontTier: fontTier,
                    themeScheme: theme
                )
                await renderLoadedResult(loadWork.value)
            } catch let entryError as IOSDocumentEntryError {
                guard !Task.isCancelled else { return }
                let code: FastMDErrorCode = entryError == .unsupportedEncoding ? .unsupportedEncoding : .readFailed
                let message = entryError == .unsupportedEncoding
                    ? "\(displayName) uses an unsupported text encoding (UTF-8 required)."
                    : "Failed to read \(displayName)."
                presentError(code, displayName: displayName, message: message)
            } catch {
                guard !Task.isCancelled else { return }
                presentError(.readFailed, displayName: displayName, message: "Failed to read \(displayName).")
            }
        }
    }

    private func renderLoadedResult(_ loadResult: MarkdownLoadResult) async {
        let renderResult = await engine.renderDocumentOffMainActor(loadResult)
        guard !Task.isCancelled else { return }
        let fences = DiagramFenceCodec.extractDiagramFences(from: loadResult.source)
        var initialSessions: [Int: DiagramBridgeSession] = [:]
        for fence in fences {
            initialSessions[fence.index] = DiagramBridgeSession(isReadOnly: true)
        }

        self.activeDocument = loadResult
        self.diagramFences = fences
        self.diagramSessions = initialSessions
        let ready = engine.readyState(
            loadResult: loadResult,
            renderedBlocks: renderResult.renderedBlocks,
            selectedFontTier: screenState.selectedFontTier,
            themeScheme: screenState.themeScheme
        )
        self.screenState = IOSReaderScreenState(
            readerState: ready.readerState,
            title: ready.title,
            subtitle: ready.subtitle,
            selectedFontTier: ready.selectedFontTier,
            themeScheme: ready.themeScheme,
            recentDocuments: recentStore.records.map(IOSRecentDocumentSummary.init(record:)),
            renderedBlocks: ready.renderedBlocks,
            isOpenActionAvailable: true,
            isSearchAvailable: ready.isSearchAvailable
        )
    }

    private func presentError(_ code: FastMDErrorCode, displayName: String, message: String) {
        activeDocument = nil
        diagramFences = []
        diagramSessions = [:]
        statusBanner = message
        screenState = engine.errorState(
            displayName: displayName,
            errorCode: code,
            selectedFontTier: screenState.selectedFontTier,
            themeScheme: screenState.themeScheme
        )
    }

    private func argumentValue(after flag: String, in arguments: [String]) -> String? {
        guard let idx = arguments.firstIndex(of: flag), idx + 1 < arguments.count else {
            return nil
        }
        return arguments[idx + 1]
    }

    private static func withTitle(_ title: String, on state: IOSReaderScreenState) -> IOSReaderScreenState {
        IOSReaderScreenState(
            readerState: state.readerState,
            title: title,
            subtitle: state.subtitle,
            selectedFontTier: state.selectedFontTier,
            themeScheme: state.themeScheme,
            recentDocuments: state.recentDocuments,
            renderedBlocks: state.renderedBlocks,
            progress: state.progress,
            errorCode: state.errorCode,
            searchState: state.searchState,
            isOpenActionAvailable: state.isOpenActionAvailable,
            isSearchAvailable: state.isSearchAvailable,
            editSession: state.editSession
        )
    }

    private static func loadRecentRecords() -> [IOSRecentDocumentRecord] {
        guard let data = UserDefaults.standard.data(forKey: recentRecordsDefaultsKey),
              let decoded = try? JSONDecoder().decode([StoredRecentDocumentRecord].self, from: data) else {
            return []
        }
        return decoded.map {
            IOSRecentDocumentRecord(
                identifier: $0.identifier,
                displayName: $0.displayName,
                bookmarkData: $0.bookmarkData,
                contentTypeIdentifier: $0.contentTypeIdentifier,
                lastOpenedAt: $0.lastOpenedAt,
                byteCount: $0.byteCount
            )
        }
    }

    private static func saveRecentRecords(_ records: [IOSRecentDocumentRecord]) {
        let encodedRecords = Array(records.prefix(20)).map {
            StoredRecentDocumentRecord(
                identifier: $0.identifier,
                displayName: $0.displayName,
                bookmarkData: $0.bookmarkData,
                contentTypeIdentifier: $0.contentTypeIdentifier,
                lastOpenedAt: $0.lastOpenedAt,
                byteCount: $0.byteCount
            )
        }
        if let data = try? JSONEncoder().encode(encodedRecords) {
            UserDefaults.standard.set(data, forKey: recentRecordsDefaultsKey)
        }
    }
}
