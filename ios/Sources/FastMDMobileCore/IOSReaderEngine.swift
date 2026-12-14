import Foundation
import Darwin

@inline(__always)
func iosIsMainThreadForDiagnostics() -> Bool {
    pthread_main_np() != 0
}

public struct IOSOffMainActorExecutionMetadata: Equatable, Sendable {
    public let scheduledWithDetachedTask: Bool
    public let startedOnMainThread: Bool
    public let completedOnMainThread: Bool

    public init(scheduledWithDetachedTask: Bool, startedOnMainThread: Bool, completedOnMainThread: Bool) {
        self.scheduledWithDetachedTask = scheduledWithDetachedTask
        self.startedOnMainThread = startedOnMainThread
        self.completedOnMainThread = completedOnMainThread
    }

    public var stayedOffMainThread: Bool {
        scheduledWithDetachedTask && !startedOnMainThread && !completedOnMainThread
    }
}

public struct IOSOffMainActorWorkResult<Value: Sendable>: Sendable {
    public let value: Value
    public let execution: IOSOffMainActorExecutionMetadata
    public init(value: Value, execution: IOSOffMainActorExecutionMetadata) {
        self.value = value
        self.execution = execution
    }
}

public struct IOSDisplayNamePolicy: Equatable, Sendable {
    public let fallbackName: String
    public let maximumCharacterCount: Int

    public init(fallbackName: String = "Untitled Markdown", maximumCharacterCount: Int = 96) {
        self.fallbackName = fallbackName
        self.maximumCharacterCount = max(16, maximumCharacterCount)
    }

    public func displayName(for rawName: String?) -> String {
        guard let rawName else { return fallbackName }
        let flattened = rawName
            .replacingOccurrences(of: "\r", with: " ")
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "\t", with: " ")
        let collapsed = flattened.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        let leaf = collapsed.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? collapsed
        let trimmed = leaf.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return fallbackName }
        return truncate(trimmed)
    }

    private func truncate(_ name: String) -> String {
        guard name.count > maximumCharacterCount else { return name }
        let marker = "..."
        let ext = extensionToPreserve(in: name)
        let prefixCount = maximumCharacterCount - marker.count - ext.count
        guard prefixCount >= 8 else { return String(name.prefix(maximumCharacterCount - marker.count)) + marker }
        return String(name.prefix(prefixCount)) + marker + ext
    }

    private func extensionToPreserve(in name: String) -> String {
        guard let dot = name.lastIndex(of: "."), dot != name.startIndex else { return "" }
        let ext = String(name[dot...])
        return (ext.count <= 12 && ext.count < name.count) ? ext : ""
    }
}

public struct IOSRecentDocumentSummary: Equatable, Sendable {
    public let identifier: String
    public let displayName: String
    public let contentTypeIdentifier: String?
    public let byteCount: Int?
    public let lastOpenedAt: Date?

    public init(identifier: String, displayName: String, contentTypeIdentifier: String? = nil, byteCount: Int? = nil, lastOpenedAt: Date? = nil) {
        self.identifier = identifier
        self.displayName = IOSDisplayNamePolicy().displayName(for: displayName)
        self.contentTypeIdentifier = contentTypeIdentifier
        self.byteCount = byteCount
        self.lastOpenedAt = lastOpenedAt
    }

    public init(record: IOSRecentDocumentRecord) {
        self.init(identifier: record.identifier, displayName: record.displayName, contentTypeIdentifier: record.contentTypeIdentifier, byteCount: record.byteCount, lastOpenedAt: record.lastOpenedAt)
    }
}

public struct IOSReaderProgress: Equatable, Sendable {
    public let title: String
    public let message: String
    public init(title: String, message: String) {
        self.title = title
        self.message = message
    }
}

public struct IOSReaderSearchTextRange: Equatable, Sendable {
    public let startUTF16Offset: Int
    public let lengthUTF16: Int
    public init(startUTF16Offset: Int, lengthUTF16: Int) {
        self.startUTF16Offset = startUTF16Offset
        self.lengthUTF16 = lengthUTF16
    }
    public var endUTF16Offset: Int { startUTF16Offset + lengthUTF16 }
}

public struct IOSReaderSearchMatch: Equatable, Sendable {
    public let blockID: MarkdownBlockID
    public let blockOrdinal: Int
    public let range: IOSReaderSearchTextRange
    public let preview: String
    public init(blockID: MarkdownBlockID, blockOrdinal: Int, range: IOSReaderSearchTextRange, preview: String) {
        self.blockID = blockID
        self.blockOrdinal = blockOrdinal
        self.range = range
        self.preview = preview
    }
}

public struct IOSReaderSearchState: Equatable, Sendable {
    public let query: String
    public let matches: [IOSReaderSearchMatch]
    public let selectedMatchIndex: Int?
    public init(query: String, matches: [IOSReaderSearchMatch], selectedMatchIndex: Int?) {
        self.query = query
        self.matches = matches
        self.selectedMatchIndex = selectedMatchIndex
    }
    public var resultCount: Int { matches.count }
    public var selectedMatch: IOSReaderSearchMatch? {
        guard let idx = selectedMatchIndex, matches.indices.contains(idx) else { return nil }
        return matches[idx]
    }
    public var resultSummary: String {
        guard let idx = selectedMatchIndex, !matches.isEmpty else { return "0 of 0" }
        return "\(idx + 1) of \(matches.count)"
    }
}

public struct IOSReaderSearchEngine: Equatable, Sendable {
    public init() {}

    public func searchOffMainActor(query: String, in blocks: [NativeMarkdownBlockPresentation], selectedMatchIndex: Int = 0) async -> IOSOffMainActorWorkResult<IOSReaderSearchState> {
        await Task.detached(priority: .userInitiated) {
            let started = iosIsMainThreadForDiagnostics()
            let value = search(query: query, in: blocks, selectedMatchIndex: selectedMatchIndex)
            return IOSOffMainActorWorkResult(value: value, execution: IOSOffMainActorExecutionMetadata(scheduledWithDetachedTask: true, startedOnMainThread: started, completedOnMainThread: iosIsMainThreadForDiagnostics()))
        }.value
    }

    public func search(query: String, in blocks: [NativeMarkdownBlockPresentation], selectedMatchIndex: Int = 0) -> IOSReaderSearchState {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return IOSReaderSearchState(query: "", matches: [], selectedMatchIndex: nil) }
        let matches = blocks.flatMap { blockMatches(in: $0, query: q) }
        let selected: Int? = matches.isEmpty ? nil : min(max(0, selectedMatchIndex), matches.count - 1)
        return IOSReaderSearchState(query: q, matches: matches, selectedMatchIndex: selected)
    }

    public func next(in state: IOSReaderSearchState) -> IOSReaderSearchState {
        guard !state.matches.isEmpty else { return state }
        let current = state.selectedMatchIndex ?? -1
        return IOSReaderSearchState(query: state.query, matches: state.matches, selectedMatchIndex: (current + 1) % state.matches.count)
    }

    public func previous(in state: IOSReaderSearchState) -> IOSReaderSearchState {
        guard !state.matches.isEmpty else { return state }
        let current = state.selectedMatchIndex ?? 0
        return IOSReaderSearchState(query: state.query, matches: state.matches, selectedMatchIndex: (current - 1 + state.matches.count) % state.matches.count)
    }

    private func blockMatches(in block: NativeMarkdownBlockPresentation, query: String) -> [IOSReaderSearchMatch] {
        let text = block.plainText as NSString
        guard text.length > 0, (query as NSString).length > 0 else { return [] }
        var results: [IOSReaderSearchMatch] = []
        var searchRange = NSRange(location: 0, length: text.length)
        let ordinal = Int(block.id.rawValue.split(separator: ":").last ?? "") ?? 0
        while searchRange.location < text.length {
            let found = text.range(of: query, options: [.caseInsensitive, .diacriticInsensitive], range: searchRange)
            if found.location == NSNotFound { break }
            results.append(IOSReaderSearchMatch(
                blockID: block.id,
                blockOrdinal: ordinal,
                range: IOSReaderSearchTextRange(startUTF16Offset: found.location, lengthUTF16: found.length),
                preview: text.substring(with: found)
            ))
            let nextLoc = found.location + max(found.length, 1)
            guard nextLoc <= text.length else { break }
            searchRange = NSRange(location: nextLoc, length: text.length - nextLoc)
        }
        return results
    }
}

public struct IOSReaderScreenState: Equatable, Sendable {
    public let readerState: ReaderState
    public let title: String
    public let subtitle: String?
    public let access: MobileDocumentAccess
    public let selectedFontTier: MobileFontTier
    public let themeScheme: IOSReaderThemeScheme
    public let recentDocuments: [IOSRecentDocumentSummary]
    public let renderedBlocks: [NativeMarkdownBlockPresentation]
    public let progress: IOSReaderProgress?
    public let errorCode: FastMDErrorCode?
    public let searchState: IOSReaderSearchState?
    public let isOpenActionAvailable: Bool
    public let isSearchAvailable: Bool
    public let editSession: IOSReaderEditSession?

    public init(
        readerState: ReaderState,
        title: String,
        subtitle: String? = nil,
        access: MobileDocumentAccess? = nil,
        selectedFontTier: MobileFontTier = .default,
        themeScheme: IOSReaderThemeScheme = .light,
        recentDocuments: [IOSRecentDocumentSummary] = [],
        renderedBlocks: [NativeMarkdownBlockPresentation] = [],
        progress: IOSReaderProgress? = nil,
        errorCode: FastMDErrorCode? = nil,
        searchState: IOSReaderSearchState? = nil,
        isOpenActionAvailable: Bool = true,
        isSearchAvailable: Bool = false,
        editSession: IOSReaderEditSession? = nil
    ) {
        self.readerState = readerState
        self.title = IOSDisplayNamePolicy().displayName(for: title)
        self.subtitle = subtitle
        self.access = access ?? (readerState == .readOnly ? .readOnly : .readWrite)
        self.selectedFontTier = selectedFontTier
        self.themeScheme = themeScheme
        self.recentDocuments = recentDocuments
        self.renderedBlocks = renderedBlocks
        self.progress = progress
        self.errorCode = errorCode
        self.searchState = searchState
        self.isOpenActionAvailable = isOpenActionAvailable
        self.isSearchAvailable = isSearchAvailable
        self.editSession = editSession
    }

    public var isEmpty: Bool { readerState == .empty }
    public var isProgressVisible: Bool { progress != nil && (readerState == .loading || readerState == .rendering) }
    public var isReadyForReading: Bool { readerState == .ready || readerState == .readOnly }
    public var isSearchVisible: Bool { readerState == .searching || searchState != nil }
}

public struct IOSReaderLazyRenderingPolicy: Equatable, Sendable {
    public let containerName: String
    public let rendersOnlyVisibleBlocksInitially: Bool
    public let stableIdentityKey: String
    public let maxContentWidth: Double
    public let horizontalOverflowContainedRoles: Set<NativeMarkdownBlockRole>

    public init(
        containerName: String = "LazyVStack",
        rendersOnlyVisibleBlocksInitially: Bool = true,
        stableIdentityKey: String = "MarkdownBlockID",
        maxContentWidth: Double = 760,
        horizontalOverflowContainedRoles: Set<NativeMarkdownBlockRole> = [.table, .codeFence]
    ) {
        self.containerName = containerName
        self.rendersOnlyVisibleBlocksInitially = rendersOnlyVisibleBlocksInitially
        self.stableIdentityKey = stableIdentityKey
        self.maxContentWidth = maxContentWidth
        self.horizontalOverflowContainedRoles = horizontalOverflowContainedRoles
    }

    public var satisfiesStageOneLazyBlockRendering: Bool {
        containerName == "LazyVStack" && rendersOnlyVisibleBlocksInitially && stableIdentityKey == "MarkdownBlockID" && maxContentWidth > 0 && horizontalOverflowContainedRoles.isSuperset(of: [.table, .codeFence])
    }
}

public struct IOSRenderPipelineResult: Sendable {
    public let document: MarkdownRenderDocument
    public let renderedBlocks: [NativeMarkdownBlockPresentation]
    public let execution: IOSOffMainActorExecutionMetadata
    public init(document: MarkdownRenderDocument, renderedBlocks: [NativeMarkdownBlockPresentation], execution: IOSOffMainActorExecutionMetadata) {
        self.document = document
        self.renderedBlocks = renderedBlocks
        self.execution = execution
    }
}

public struct IOSReaderScreenEngine: Equatable, Sendable {
    public let parser: MarkdownParserAdapter
    public let renderer: MarkdownNativeRenderer
    public let searchEngine: IOSReaderSearchEngine
    public let lazyRenderingPolicy: IOSReaderLazyRenderingPolicy

    public init(
        parser: MarkdownParserAdapter = MarkdownParserAdapter(),
        renderer: MarkdownNativeRenderer = MarkdownNativeRenderer(),
        searchEngine: IOSReaderSearchEngine = IOSReaderSearchEngine(),
        lazyRenderingPolicy: IOSReaderLazyRenderingPolicy = IOSReaderLazyRenderingPolicy()
    ) {
        self.parser = parser
        self.renderer = renderer
        self.searchEngine = searchEngine
        self.lazyRenderingPolicy = lazyRenderingPolicy
    }

    public func emptyState(recentDocuments: [IOSRecentDocumentSummary] = [], selectedFontTier: MobileFontTier = .default, themeScheme: IOSReaderThemeScheme = .light) -> IOSReaderScreenState {
        IOSReaderScreenState(readerState: .empty, title: "FastMD", subtitle: recentDocuments.isEmpty ? nil : "Recent documents", selectedFontTier: selectedFontTier, themeScheme: themeScheme, recentDocuments: recentDocuments, isOpenActionAvailable: true, isSearchAvailable: false)
    }

    public func loadingState(displayName: String, selectedFontTier: MobileFontTier = .default, themeScheme: IOSReaderThemeScheme = .light) -> IOSReaderScreenState {
        IOSReaderScreenState(readerState: .loading, title: displayName, selectedFontTier: selectedFontTier, themeScheme: themeScheme, progress: IOSReaderProgress(title: "Opening", message: "Reading Markdown source"), isOpenActionAvailable: false, isSearchAvailable: false)
    }

    public func renderingState(displayName: String, selectedFontTier: MobileFontTier = .default, themeScheme: IOSReaderThemeScheme = .light) -> IOSReaderScreenState {
        IOSReaderScreenState(readerState: .rendering, title: displayName, selectedFontTier: selectedFontTier, themeScheme: themeScheme, progress: IOSReaderProgress(title: "Rendering", message: "Preparing native Markdown blocks"), isOpenActionAvailable: false, isSearchAvailable: false)
    }

    public func readyState(loadResult: MarkdownLoadResult, renderedBlocks: [NativeMarkdownBlockPresentation], selectedFontTier: MobileFontTier = .default, themeScheme: IOSReaderThemeScheme = .light) -> IOSReaderScreenState {
        let access = loadResult.handle.access
        let state: ReaderState = access == .readWrite ? .ready : .readOnly
        return IOSReaderScreenState(
            readerState: state,
            title: loadResult.metadata.displayName,
            subtitle: nil,
            access: access,
            selectedFontTier: selectedFontTier,
            themeScheme: themeScheme,
            renderedBlocks: renderedBlocks,
            isOpenActionAvailable: true,
            isSearchAvailable: !renderedBlocks.isEmpty
        )
    }

    public func errorState(displayName: String = "FastMD", errorCode: FastMDErrorCode, selectedFontTier: MobileFontTier = .default, themeScheme: IOSReaderThemeScheme = .light) -> IOSReaderScreenState {
        IOSReaderScreenState(readerState: errorCode == .permissionLost ? .permissionLost : .error, title: displayName, selectedFontTier: selectedFontTier, themeScheme: themeScheme, errorCode: errorCode, isOpenActionAvailable: true, isSearchAvailable: false)
    }

    public func searchingState(from state: IOSReaderScreenState, query: String, selectedMatchIndex: Int = 0) -> IOSReaderScreenState {
        let searchState = searchEngine.search(query: query, in: state.renderedBlocks, selectedMatchIndex: selectedMatchIndex)
        return state.replacingSearchState(searchState)
    }

    public func nextSearchMatch(from state: IOSReaderScreenState) -> IOSReaderScreenState {
        guard let searchState = state.searchState else { return state }
        return state.replacingSearchState(searchEngine.next(in: searchState))
    }

    public func previousSearchMatch(from state: IOSReaderScreenState) -> IOSReaderScreenState {
        guard let searchState = state.searchState else { return state }
        return state.replacingSearchState(searchEngine.previous(in: searchState))
    }

    public func clearSearch(from state: IOSReaderScreenState) -> IOSReaderScreenState {
        let readerState: ReaderState = state.access == .readOnly ? .readOnly : .ready
        return IOSReaderScreenState(
            readerState: readerState,
            title: state.title,
            subtitle: state.subtitle,
            access: state.access,
            selectedFontTier: state.selectedFontTier,
            themeScheme: state.themeScheme,
            recentDocuments: state.recentDocuments,
            renderedBlocks: state.renderedBlocks,
            isOpenActionAvailable: state.isOpenActionAvailable,
            isSearchAvailable: state.isSearchAvailable
        )
    }

    public func renderLoadedDocumentStates(_ loadResult: MarkdownLoadResult, selectedFontTier: MobileFontTier = .default, themeScheme: IOSReaderThemeScheme = .light) async -> [IOSReaderScreenState] {
        let loading = loadingState(displayName: loadResult.metadata.displayName, selectedFontTier: selectedFontTier, themeScheme: themeScheme)
        await Task.yield()
        let rendering = renderingState(displayName: loadResult.metadata.displayName, selectedFontTier: selectedFontTier, themeScheme: themeScheme)
        await Task.yield()
        let result = await renderDocumentOffMainActor(loadResult)
        let ready = readyState(loadResult: loadResult, renderedBlocks: result.renderedBlocks, selectedFontTier: selectedFontTier, themeScheme: themeScheme)
        return [loading, rendering, ready]
    }

    public func renderDocumentOffMainActor(_ loadResult: MarkdownLoadResult) async -> IOSRenderPipelineResult {
        await Task.detached(priority: .userInitiated) {
            let started = iosIsMainThreadForDiagnostics()
            let doc = parser.parse(loadResult.source)
            let blocks = renderer.render(document: doc, source: loadResult.source)
            return IOSRenderPipelineResult(document: doc, renderedBlocks: blocks, execution: IOSOffMainActorExecutionMetadata(scheduledWithDetachedTask: true, startedOnMainThread: started, completedOnMainThread: iosIsMainThreadForDiagnostics()))
        }.value
    }

    public func searchingStateOffMainActor(from state: IOSReaderScreenState, query: String, selectedMatchIndex: Int = 0) async -> IOSOffMainActorWorkResult<IOSReaderScreenState> {
        let res = await searchEngine.searchOffMainActor(query: query, in: state.renderedBlocks, selectedMatchIndex: selectedMatchIndex)
        return IOSOffMainActorWorkResult(value: state.replacingSearchState(res.value), execution: res.execution)
    }
}

private extension IOSReaderScreenState {
    func replacingSearchState(_ searchState: IOSReaderSearchState) -> IOSReaderScreenState {
        IOSReaderScreenState(readerState: .searching, title: title, subtitle: subtitle, access: access, selectedFontTier: selectedFontTier, themeScheme: themeScheme, recentDocuments: recentDocuments, renderedBlocks: renderedBlocks, progress: progress, errorCode: errorCode, searchState: searchState, isOpenActionAvailable: isOpenActionAvailable, isSearchAvailable: isSearchAvailable)
    }
}
