import FastMDMobileCore
import Foundation
import SwiftUI

struct InspectedDiagramSelection: Identifiable, Equatable {
    let fence: ExtractedDiagramFence
    var id: Int { fence.index }
}

struct PendingIOSFolderGrant: Identifiable, Equatable {
    let id = UUID()
    let rawHref: String
    let parts: [String]
    let fragment: String
    let sourceIdentity: IOSSourceFileIdentity
}

struct PresentedSaveCopyJob: Identifiable {
    let id: UUID
    let tempFile: IOSSaveCopyTempFile
    let suggestedName: String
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
    @Published internal(set) var screenState: IOSReaderScreenState
    @Published internal(set) var activeDocument: MarkdownLoadResult?
    @Published internal(set) var diagramFences: [ExtractedDiagramFence] = []
    @Published internal(set) var diagramSessions: [String: DiagramBridgeSession] = [:]
    @Published internal(set) var canGoBack = false
    @Published internal(set) var canGoForward = false
    @Published internal(set) var activeVisitID: UUID?
    @Published internal(set) var scrollAnchorToRestore: IOSScrollAnchor = .origin
    @Published internal(set) var scrollRestoreGeneration: UInt64 = 0
    @Published var isDocumentPickerPresented = false
    @Published var isFolderPickerPresented = false
    @Published var isSearchVisible = false
    @Published var searchQuery = ""
    @Published var inspectedDiagram: InspectedDiagramSelection?
    @Published var editingDiagram: InspectedDiagramSelection?
    @Published var pendingExternalLinkURL: URL?
    @Published var pendingFolderGrantPrompt: PendingIOSFolderGrant?
    @Published var pendingSaveCopyExport: PresentedSaveCopyJob?
    @Published var pendingShareCopyJob: PresentedSaveCopyJob?
    @Published var statusBanner: String?

    let sceneSession: IOSReaderSceneSession
    let appDisplayName: String
    let webBundleAvailable: Bool

    let entryCoordinator = IOSDocumentEntryCoordinator()
    let fileIO = IOSDocumentFileIO()
    let engine = IOSReaderScreenEngine()
    let preferencesStore = IOSReaderPreferencesStore()
    let bookmarkResolver = IOSBookmarkResolver()
    let linkPolicy = MobileLinkPolicy()
    var recentStore: IOSRecentDocumentStore
    var activeDocumentURL: URL?
    var activeContentSHA256: String?
    var activeLoadTask: Task<Void, Never>?
    var activeSearchTask: Task<Void, Never>?
    private var didProcessLaunchArguments = false

    static let recentRecordsDefaultsKey = "fastmd.ios.recentDocumentBookmarks.v1"

    init(bundle: Bundle = .main, sceneSession: IOSReaderSceneSession = IOSReaderSceneSession()) {
        self.sceneSession = sceneSession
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

    var isReadOnlyDocument: Bool {
        screenState.access == .readOnly || screenState.readerState == .readOnly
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

    func handleMemoryWarning() {
        sceneSession.handleMemoryWarning()
    }

    func updateScrollAnchor(_ anchor: IOSScrollAnchor) {
        sceneSession.updateScrollAnchor(anchor)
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
        let grant = IOSFolderGrant(
            rootURL: sampleURL.deletingLastPathComponent(),
            bookmarkData: nil,
            sourceBreadcrumbs: [sampleURL.lastPathComponent],
            isSecurityScoped: false
        )
        loadRootDocument(
            at: sampleURL,
            origin: .launcher,
            persistBookmark: false,
            folderGrant: grant,
            breadcrumbs: [sampleURL.lastPathComponent]
        )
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
        let resolvedURL = try? URL(resolvingBookmarkData: record.bookmarkData, options: [], relativeTo: nil, bookmarkDataIsStale: &isStale)
        switch bookmarkResolver.resolve(record: record, resolvedURL: resolvedURL, isStale: isStale) {
        case .resolved(let url, _):
            loadRootDocument(at: url, origin: .recentBookmark, persistBookmark: true)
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
        Task {
            _ = try? await sceneSession.navStack.closeReader()
            self.activeDocument = nil
            self.activeDocumentURL = nil
            self.activeContentSHA256 = nil
            self.activeVisitID = nil
            self.diagramFences = []
            self.diagramSessions = [:]
            self.inspectedDiagram = nil
            self.isSearchVisible = false
            self.searchQuery = ""
            self.statusBanner = nil
            self.sceneSession.setFolderGrant(nil, breadcrumbs: [])
            self.syncNavigationAvailability()
            self.screenState = Self.withTitle(
                self.appDisplayName,
                on: self.engine.emptyState(
                    recentDocuments: self.recentStore.records.map(IOSRecentDocumentSummary.init(record:)),
                    selectedFontTier: self.screenState.selectedFontTier,
                    themeScheme: self.screenState.themeScheme
                )
            )
        }
    }

    func changeFontTier(_ tier: MobileFontTier) {
        preferencesStore.saveFontTier(tier)
        screenState = IOSReaderScreenState(
            readerState: screenState.readerState,
            title: screenState.title,
            subtitle: screenState.subtitle,
            access: screenState.access,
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
            access: screenState.access,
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

    func nextSearchMatch() { screenState = engine.nextSearchMatch(from: screenState) }
    func previousSearchMatch() { screenState = engine.previousSearchMatch(from: screenState) }

    func clearSearch() {
        activeSearchTask?.cancel()
        isSearchVisible = false
        searchQuery = ""
        screenState = engine.clearSearch(from: screenState)
    }

    func diagramKey(for fenceIndex: Int) -> String {
        "\(activeVisitID?.uuidString ?? "root"):\(fenceIndex)"
    }

    func updateDiagramSession(_ session: DiagramBridgeSession, for fenceIndex: Int) {
        let key = diagramKey(for: fenceIndex)
        if diagramSessions[key] != session { diagramSessions[key] = session }
    }

    func session(for fenceIndex: Int) -> DiagramBridgeSession {
        diagramSessions[diagramKey(for: fenceIndex)] ?? DiagramBridgeSession(isReadOnly: true)
    }

    func toggleDualView(for fenceIndex: Int) {
        var current = session(for: fenceIndex)
        current.apply(.dualViewToggle(mode: nil))
        diagramSessions[diagramKey(for: fenceIndex)] = current
    }

    func adjustZoom(for fenceIndex: Int, scale: Double) {
        var current = session(for: fenceIndex)
        current.apply(.pinchZoom(scale: scale))
        diagramSessions[diagramKey(for: fenceIndex)] = current
    }

    func diagramFence(for block: NativeMarkdownBlockPresentation) -> ExtractedDiagramFence? {
        diagramFences.first { $0.startLine == block.sourceRange.startLine && $0.endLine == block.sourceRange.endLine }
            ?? diagramFences.first { fence in
                guard let kind = block.richFallback?.kind else { return false }
                let expected: DiagramFenceLang = kind == .mallardDiagramSource ? .mallard : .mermaid
                return fence.lang == expected
                    && fence.source.trimmingCharacters(in: .whitespacesAndNewlines)
                    == (block.richFallback?.source ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            }
    }

    func commitDiagramSourceEdit(for fence: ExtractedDiagramFence, updatedSource: String) {
        guard let doc = activeDocument else { return }
        let bodyStart = fence.startLine + 1
        let bodyEnd = max(bodyStart, fence.endLine)
        let lines = updatedSource
            .replacingOccurrences(of: "\r\n", with: "\n")
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map(String.init)
        do {
            let nextMarkdown = try DiagramFenceCodec.applyDocumentEdit(
                startLine: bodyStart,
                endLine: bodyEnd,
                replacementLines: lines,
                to: doc.source
            )
            let updatedMetadata = MobileFileMetadata(
                displayName: doc.metadata.displayName,
                byteCount: nextMarkdown.utf8.count,
                contentTypeIdentifier: doc.metadata.contentTypeIdentifier,
                modifiedAt: Date()
            )
            let updatedDoc = MarkdownLoadResult(
                handle: doc.handle,
                metadata: updatedMetadata,
                source: nextMarkdown,
                encoding: doc.encoding,
                lineEnding: doc.lineEnding,
                loadedAt: Date()
            )
            activeDocument = updatedDoc
            activeContentSHA256 = IOSSaveCopyFilenamePolicy.sha256Hex(Data(nextMarkdown.utf8))
            diagramFences = DiagramFenceCodec.extractDiagramFences(from: nextMarkdown)
            let fontTier = screenState.selectedFontTier
            let theme = screenState.themeScheme
            let recents = recentStore.records.map(IOSRecentDocumentSummary.init(record:))
            Task { [weak self] in
                guard let self else { return }
                let renderResult = await self.engine.renderDocumentOffMainActor(updatedDoc)
                let ready = self.engine.readyState(
                    loadResult: updatedDoc,
                    renderedBlocks: renderResult.renderedBlocks,
                    selectedFontTier: fontTier,
                    themeScheme: theme
                )
                self.screenState = IOSReaderScreenState(
                    readerState: ready.readerState,
                    title: ready.title,
                    subtitle: nil,
                    access: ready.access,
                    selectedFontTier: ready.selectedFontTier,
                    themeScheme: ready.themeScheme,
                    recentDocuments: recents,
                    renderedBlocks: ready.renderedBlocks,
                    isOpenActionAvailable: true,
                    isSearchAvailable: ready.isSearchAvailable
                )
            }
            if let url = activeDocumentURL {
                let accessed = url.startAccessingSecurityScopedResource()
                defer { if accessed { url.stopAccessingSecurityScopedResource() } }
                do {
                    try nextMarkdown.write(to: url, atomically: true, encoding: .utf8)
                    statusBanner = "Saved diagram source."
                } catch {
                    statusBanner = "Updated preview (use Export HTML/PDF to save read-only file)."
                }
            } else {
                statusBanner = "Updated diagram preview."
            }
            editingDiagram = nil
        } catch {
            statusBanner = "Unable to apply diagram edit: \(error.localizedDescription)"
        }
    }

    func syncNavigationAvailability() {
        canGoBack = sceneSession.navStack.canGoBack
        canGoForward = sceneSession.navStack.canGoForward
    }

    func presentError(_ code: FastMDErrorCode, displayName: String, message: String) {
        if sceneSession.navStack.current != nil {
            statusBanner = message
            return
        }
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
        guard let idx = arguments.firstIndex(of: flag), idx + 1 < arguments.count else { return nil }
        return arguments[idx + 1]
    }

    static func withTitle(_ title: String, on state: IOSReaderScreenState) -> IOSReaderScreenState {
        IOSReaderScreenState(
            readerState: state.readerState,
            title: title,
            subtitle: state.subtitle,
            access: state.access,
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

    static func loadRecentRecords() -> [IOSRecentDocumentRecord] {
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

    static func saveRecentRecords(_ records: [IOSRecentDocumentRecord]) {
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
