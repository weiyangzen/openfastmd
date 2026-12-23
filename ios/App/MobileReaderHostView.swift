import FastMDMobileCore
import SwiftUI
import UIKit

private struct VisibleBlockFrame: Equatable {
    let index: Int
    let blockID: String
    let minY: CGFloat
}

private struct VisibleBlockPreferenceKey: PreferenceKey {
    static var defaultValue: [VisibleBlockFrame] = []
    static func reduce(value: inout [VisibleBlockFrame], nextValue: () -> [VisibleBlockFrame]) {
        value.append(contentsOf: nextValue())
    }
}

@available(iOS 15.0, *)
struct MobileReaderHostView: View {
    @ObservedObject var store: MobileReaderStore
    @Environment(\.openURL) private var systemOpenURL
    @Environment(\.layoutDirection) private var layoutDirection
    private let accessibilityPolicy = IOSReaderAccessibilityPolicy()

    var body: some View {
        VStack(spacing: 0) {
            if store.screenState.readerState != .empty {
                toolbar
            }
            if store.isSearchVisible || store.screenState.isSearchVisible {
                searchBar
            }
            if let banner = store.statusBanner {
                statusStrip(banner)
            }
            Divider()
            content
        }
        .background(Color(.systemBackground))
        .foregroundColor(.primary)
        .preferredColorScheme(store.screenState.themeScheme == .dark ? .dark : .light)
        .sheet(isPresented: $store.isDocumentPickerPresented) {
            MobileDocumentPicker(
                onPickURL: { url in store.openPickedDocument(at: url) },
                onCancel: { store.isDocumentPickerPresented = false }
            )
        }
        .sheet(isPresented: $store.isFolderPickerPresented) {
            MobileFolderPicker(
                onPickFolder: { url in store.handleFolderPicked(url) },
                onCancel: { store.cancelFolderPicker() }
            )
        }
        .sheet(item: $store.pendingSaveCopyExport) { job in
            MobileExportCopyPicker(tempFile: job.tempFile) { savedURL in
                store.finishSaveCopy(savedURL: savedURL)
            }
        }
        .sheet(item: $store.pendingShareCopyJob) { job in
            MobileShareCopySheet(tempFile: job.tempFile) { completed in
                store.finishShareCopy(completed: completed)
            }
        }
        .sheet(item: $store.inspectedDiagram) { selection in
            MobileDiagramInspectorSheet(store: store, fence: selection.fence)
        }
        .sheet(item: $store.editingDiagram) { selection in
            MobileDiagramSourceEditorSheet(store: store, fence: selection.fence)
        }
        .alert(
            "Open External Link?",
            isPresented: Binding(
                get: { store.pendingExternalLinkURL != nil },
                set: { if !$0 { store.pendingExternalLinkURL = nil } }
            ),
            presenting: store.pendingExternalLinkURL
        ) { url in
            Button("Open in Browser") {
                store.pendingExternalLinkURL = nil
                systemOpenURL(url)
            }
            Button("Cancel", role: .cancel) {
                store.pendingExternalLinkURL = nil
            }
        } message: { url in
            Text(url.host ?? url.absoluteString)
        }
        .alert(
            "Folder Access Needed",
            isPresented: Binding(
                get: { store.pendingFolderGrantPrompt != nil && !store.isFolderPickerPresented },
                set: { if !$0 && !store.isFolderPickerPresented { store.pendingFolderGrantPrompt = nil } }
            )
        ) {
            Button("Choose Folder") {
                store.isFolderPickerPresented = true
            }
            Button("Cancel", role: .cancel) {
                store.cancelFolderPicker()
            }
        } message: {
            Text("Select the containing folder in Files or iCloud Drive to open linked Markdown.")
        }
    }

    private var toolbar: some View {
        HStack(spacing: 10) {
            Button(action: store.goBack) {
                Image(systemName: "chevron.left")
                    .frame(minWidth: 44, minHeight: 44)
            }
            .disabled(!store.canGoBack)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("fastmd.nav.back")

            Button(action: store.goForward) {
                Image(systemName: "chevron.right")
                    .frame(minWidth: 44, minHeight: 44)
            }
            .disabled(!store.canGoForward)
            .accessibilityLabel("Forward")
            .accessibilityIdentifier("fastmd.nav.forward")

            HStack(spacing: 4) {
                Text(store.screenState.title)
                    .font(.headline)
                    .lineLimit(1)
                    .accessibilityIdentifier("fastmd.reader.title")
                if store.isReadOnlyDocument && store.activeDocument != nil {
                    Image(systemName: "lock")
                        .font(.caption)
                        .foregroundColor(.secondary)
                        .accessibilityLabel("Read-only document")
                }
            }

            Spacer(minLength: 8)

            Button(action: store.toggleSearch) {
                Image(systemName: "magnifyingglass")
                    .frame(minWidth: 44, minHeight: 44)
            }
            .disabled(!store.screenState.isSearchAvailable)
            .accessibilityLabel(accessibilityLabel(.searchDocument))
            .accessibilityIdentifier("fastmd.action.search")

            Menu {
                Button {
                    store.closeCurrentDocument()
                } label: {
                    Label("Library", systemImage: "books.vertical")
                }
                Button {
                    store.isDocumentPickerPresented = true
                } label: {
                    Label("Open File", systemImage: "folder")
                }
                if store.activeDocument != nil {
                    Divider()
                    Button {
                        store.startSaveCopy()
                    } label: {
                        Label("Export HTML", systemImage: "square.and.arrow.down")
                    }
                    Button {
                        store.startSavePdfCopy()
                    } label: {
                        Label("Export PDF", systemImage: "doc.richtext")
                    }
                    Button {
                        store.startShareCopy()
                    } label: {
                        Label("Share Copy", systemImage: "square.and.arrow.up")
                    }
                }
                Divider()
                Menu("Text Size") {
                    ForEach(MobileFontTier.allCases, id: \.self) { tier in
                        Button {
                            store.changeFontTier(tier)
                        } label: {
                            HStack {
                                Text(fontTierTitle(tier))
                                if tier == store.screenState.selectedFontTier {
                                    Image(systemName: "checkmark")
                                }
                            }
                        }
                    }
                }
                Button {
                    store.toggleThemeScheme()
                } label: {
                    Label(
                        store.screenState.themeScheme == .dark ? "Light Appearance" : "Dark Appearance",
                        systemImage: store.screenState.themeScheme == .dark ? "sun.max" : "moon"
                    )
                }
            } label: {
                Image(systemName: "ellipsis.circle")
                    .frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel("More")
            .accessibilityIdentifier("fastmd.action.more")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
    }

    private var searchBar: some View {
        HStack(spacing: 8) {
            TextField(
                "Find in document",
                text: Binding(
                    get: { store.searchQuery },
                    set: { store.updateSearchQuery($0) }
                )
            )
            .textFieldStyle(.roundedBorder)
            .accessibilityLabel("Search Query")

            Text(store.screenState.searchState?.resultSummary ?? "0 of 0")
                .font(.caption)
                .foregroundColor(.secondary)
                .frame(minWidth: 52, alignment: .trailing)

            Button(action: store.previousSearchMatch) {
                Image(systemName: "chevron.up")
            }
            .disabled((store.screenState.searchState?.resultCount ?? 0) == 0)
            .accessibilityLabel(accessibilityLabel(.previousSearchResult))

            Button(action: store.nextSearchMatch) {
                Image(systemName: "chevron.down")
            }
            .disabled((store.screenState.searchState?.resultCount ?? 0) == 0)
            .accessibilityLabel(accessibilityLabel(.nextSearchResult))

            Button(action: store.clearSearch) {
                Image(systemName: "xmark.circle")
            }
            .accessibilityLabel(accessibilityLabel(.clearSearch))
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 10)
    }

    private func statusStrip(_ message: String) -> some View {
        HStack {
            Text(message)
                .font(.caption)
                .foregroundColor(.secondary)
            Spacer()
            Button("Dismiss") {
                store.statusBanner = nil
            }
            .font(.caption)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .background(Color(.secondarySystemBackground))
    }

    @ViewBuilder
    private var content: some View {
        switch store.screenState.readerState {
        case .empty:
            emptyView
        case .loading, .rendering, .saving:
            progressView
        case .ready, .readOnly, .searching, .editingSource, .editingBlock:
            readerScrollView
        case .permissionLost, .error:
            errorView
        }
    }

    private var emptyView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text(store.appDisplayName)
                    .font(.title2.weight(.semibold))

                VStack(spacing: 10) {
                    Button {
                        store.isDocumentPickerPresented = true
                    } label: {
                        Label("Open Markdown File", systemImage: "folder")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.primary)
                    .foregroundColor(Color(.systemBackground))
                    .accessibilityIdentifier("fastmd.empty.openFile")

                    Button {
                        store.openBundledSample()
                    } label: {
                        Label("Open Sample", systemImage: "doc.richtext")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .tint(.primary)
                    .accessibilityIdentifier("fastmd.empty.openSample")
                }

                if !store.screenState.recentDocuments.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Text("Recent")
                                .font(.headline)
                            Spacer()
                            Button("Clear", action: store.clearRecentDocuments)
                                .font(.caption)
                                .foregroundColor(.secondary)
                        }
                        ForEach(store.screenState.recentDocuments, id: \.identifier) { document in
                            Button {
                                store.openRecentDocument(document)
                            } label: {
                                HStack {
                                    Image(systemName: "doc.text")
                                        .foregroundColor(.secondary)
                                    Text(document.displayName)
                                        .lineLimit(1)
                                    Spacer()
                                }
                                .padding(.vertical, 6)
                            }
                            .tint(.primary)
                        }
                    }
                }
            }
            .padding(20)
            .frame(maxWidth: 720, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }

    private var progressView: some View {
        VStack(spacing: 12) {
            ProgressView()
            Text(store.screenState.progress?.title ?? "Working")
                .font(.headline)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var readerScrollView: some View {
        GeometryReader { viewportProxy in
            ScrollViewReader { scrollProxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        ForEach(Array(store.screenState.renderedBlocks.enumerated()), id: \.element.id) { idx, block in
                            blockView(block)
                                .id(block.id.rawValue)
                                .background(
                                    GeometryReader { blockProxy in
                                        Color.clear.preference(
                                            key: VisibleBlockPreferenceKey.self,
                                            value: [
                                                VisibleBlockFrame(
                                                    index: idx,
                                                    blockID: block.id.rawValue,
                                                    minY: blockProxy.frame(in: .named("fastmd.reader.viewport")).minY
                                                )
                                            ]
                                        )
                                    }
                                )
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: 760, alignment: .leading)
                    .frame(maxWidth: .infinity)
                }
                .coordinateSpace(name: "fastmd.reader.viewport")
                .onPreferenceChange(VisibleBlockPreferenceKey.self) { frames in
                    let sorted = frames.sorted { $0.index < $1.index }
                    if let firstVisible = sorted.first(where: { $0.minY >= -20 }) ?? sorted.last {
                        let offsetPx = max(0, Double(-firstVisible.minY))
                        store.updateScrollAnchor(
                            IOSScrollAnchor(blockIndex: firstVisible.index, offsetPx: offsetPx, blockId: firstVisible.blockID)
                        )
                    }
                }
                .onChange(of: store.scrollRestoreGeneration) { _ in
                    let anchor = store.scrollAnchorToRestore
                    let targetID = anchor.blockId
                        ?? store.screenState.renderedBlocks[safe: anchor.blockIndex]?.id.rawValue
                    if let targetID {
                        scrollProxy.scrollTo(targetID, anchor: .top)
                    }
                }
                .simultaneousGesture(edgeSwipeGesture(viewportWidth: viewportProxy.size.width))
                .accessibilityIdentifier("fastmd.reader.scroll")
            }
        }
    }

    private func edgeSwipeGesture(viewportWidth: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 24, coordinateSpace: .local)
            .onEnded { value in
                guard store.inspectedDiagram == nil, !store.isSearchVisible else { return }
                let dx = value.translation.width
                let dy = value.translation.height
                guard abs(dx) >= 64, abs(dx) >= abs(dy) * 1.5 else { return }
                let startX = value.startLocation.x
                let edgeThreshold: CGFloat = 24
                let isLeadingEdge = layoutDirection == .rightToLeft
                    ? startX >= viewportWidth - edgeThreshold
                    : startX <= edgeThreshold
                let isTrailingEdge = layoutDirection == .rightToLeft
                    ? startX <= edgeThreshold
                    : startX >= viewportWidth - edgeThreshold
                let inwardFromLeading = layoutDirection == .rightToLeft ? dx < 0 : dx > 0
                let inwardFromTrailing = layoutDirection == .rightToLeft ? dx > 0 : dx < 0

                if isLeadingEdge && inwardFromLeading && store.canGoBack {
                    store.goBack()
                } else if isTrailingEdge && inwardFromTrailing && store.canGoForward {
                    store.goForward()
                }
            }
    }

    private var errorView: some View {
        VStack(spacing: 14) {
            Image(systemName: "exclamationmark.triangle")
                .font(.largeTitle)
                .foregroundColor(.secondary)
            Text(store.screenState.errorCode == .permissionLost ? "Permission Lost" : "Unable to Open Document")
                .font(.headline)
            Button("Open File") {
                store.isDocumentPickerPresented = true
            }
            .buttonStyle(.borderedProminent)
            .tint(.primary)
            .foregroundColor(Color(.systemBackground))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder
    private func blockView(_ block: NativeMarkdownBlockPresentation) -> some View {
        let searchRanges = store.screenState.searchState?.matches
            .filter { $0.blockID == block.id }
            .map(\.range) ?? []

        switch block.role {
        case .heading:
            interactiveInlineText(runs: block.inlineRuns, fallback: block.plainText, searchRanges: searchRanges)
                .font(headingFont(level: block.headingLevel ?? 1))
                .accessibilityAddTraits(.isHeader)

        case .paragraph, .footnote:
            interactiveInlineText(runs: block.inlineRuns, fallback: block.plainText, searchRanges: searchRanges)
                .font(bodyFont)
                .lineSpacing(lineSpacing)

        case .blockquote:
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(block.blockquoteLines.enumerated()), id: \.offset) { _, line in
                    interactiveInlineText(runs: line.inlineRuns, fallback: line.plainText, searchRanges: [])
                        .font(bodyFont)
                        .padding(.leading, CGFloat(max(0, line.depth - 1) * 14))
                }
            }
            .padding(.leading, 10)
            .overlay(Rectangle().fill(Color.secondary).frame(width: 3), alignment: .leading)

        case .unorderedList, .orderedList, .taskList:
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(block.listItems.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(listMarker(for: item))
                            .font(bodyFont.monospacedDigit())
                            .foregroundColor(.secondary)
                        interactiveInlineText(runs: item.inlineRuns, fallback: item.plainText, searchRanges: [])
                            .font(bodyFont)
                    }
                    .padding(.leading, CGFloat(item.nestingLevel * 18))
                }
            }

        case .table:
            ScrollView(.horizontal, showsIndicators: true) {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array((block.table?.rows ?? []).enumerated()), id: \.offset) { rowIdx, row in
                        HStack(spacing: 12) {
                            ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                                Text(cell)
                                    .font(rowIdx == 0 ? bodyFont.weight(.semibold) : bodyFont)
                                    .frame(minWidth: 90, alignment: .leading)
                            }
                        }
                        if rowIdx == 0 { Divider() }
                    }
                }
                .padding(10)
            }
            .background(Color(.secondarySystemBackground))
            .cornerRadius(8)

        case .codeFence:
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(block.codeBlock?.language ?? "code")
                        .font(.caption.monospaced())
                        .foregroundColor(.secondary)
                    Spacer()
                    if let codeBlock = block.codeBlock {
                        Button {
                            UIPasteboard.general.string = codeBlock.code
                            store.statusBanner = "Copied code block."
                        } label: {
                            Image(systemName: "doc.on.doc")
                        }
                        .accessibilityLabel(accessibilityLabel(.copyCode))
                    }
                }
                ScrollView(.horizontal, showsIndicators: true) {
                    Text(block.codeBlock?.code ?? block.plainText)
                        .font(codeFont)
                        .padding(10)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(Color(.secondarySystemBackground))
            .cornerRadius(8)

        case .richFallback:
            if let fence = store.diagramFence(for: block) {
                MobileDiagramCardView(store: store, fence: fence)
            } else {
                fallbackCard(title: block.richFallback?.title ?? "Rich block", text: block.richFallback?.source ?? block.plainText)
            }

        case .image:
            if let image = block.image, image.isRemote {
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Remote image blocked offline")
                            .font(.caption.weight(.semibold))
                            .foregroundColor(.secondary)
                        Text(image.altText.isEmpty ? image.source : image.altText)
                            .font(bodyFont)
                    }
                    Spacer()
                    Button("Open Link") { store.handleLinkTap(image.source) }
                        .font(.caption)
                        .buttonStyle(.bordered)
                        .tint(.primary)
                }
                .padding(10)
                .background(Color(.secondarySystemBackground))
                .cornerRadius(8)
            } else {
                fallbackCard(title: "Local image", text: block.image?.altText ?? block.plainText)
            }

        case .horizontalRule:
            Divider()

        case .htmlFallback:
            fallbackCard(title: htmlFallbackTitle(block.htmlFallback), text: block.htmlFallback?.sanitizedText ?? block.plainText)
        }
    }

    private func interactiveInlineText(
        runs: [NativeMarkdownInlineRun],
        fallback: String,
        searchRanges: [IOSReaderSearchTextRange]
    ) -> some View {
        let effectiveRuns = runs.isEmpty ? [NativeMarkdownInlineRun(text: fallback)] : runs
        let segments = IOSInlineHighlightPlanner.segments(runs: effectiveRuns, searchRanges: searchRanges)
        var linkTable: [String: String] = [:]
        var attributed = AttributedString()

        for (idx, seg) in segments.enumerated() {
            var piece = AttributedString(seg.text)
            if seg.styles.contains(.inlineCode) {
                piece.font = codeFont
            } else if seg.styles.contains(.bold) && seg.styles.contains(.italic) {
                piece.inlinePresentationIntent = [.stronglyEmphasized, .emphasized]
            } else if seg.styles.contains(.bold) {
                piece.inlinePresentationIntent = .stronglyEmphasized
            } else if seg.styles.contains(.italic) {
                piece.inlinePresentationIntent = .emphasized
            }
            if seg.styles.contains(.strikethrough) {
                piece.strikethroughStyle = .single
            }
            if seg.isSearchMatch {
                piece.backgroundColor = Color(.quaternaryLabel)
                piece.inlinePresentationIntent = .stronglyEmphasized
            }
            if let decision = seg.linkDecision, let target = decision.normalizedURLString {
                piece.underlineStyle = .single
                let token = "L\(idx)"
                linkTable[token] = target
                piece.link = URL(string: "fastmd-link://\(token)")
            }
            attributed.append(piece)
        }

        return Text(attributed)
            .environment(\.openURL, OpenURLAction { url in
                if url.scheme == "fastmd-link", let host = url.host, let rawTarget = linkTable[host] {
                    store.handleLinkTap(rawTarget)
                    return .handled
                }
                store.handleLinkTap(url.absoluteString)
                return .handled
            })
    }

    private func fallbackCard(title: String, text: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.caption).foregroundColor(.secondary)
            Text(text).font(codeFont).lineSpacing(lineSpacing)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.secondarySystemBackground))
        .cornerRadius(8)
    }

    private var typography: NativeMarkdownTypography {
        NativeMarkdownTypography(fontTier: store.screenState.selectedFontTier)
    }

    private var bodyFont: Font { .system(size: typography.metrics(for: .paragraph).pointSize) }
    private var codeFont: Font { .system(size: typography.metrics(for: .code).pointSize, design: .monospaced) }

    private var lineSpacing: CGFloat {
        let m = typography.metrics(for: .paragraph)
        return CGFloat(m.pointSize * (m.lineHeightMultiple - 1))
    }

    private func headingFont(level: Int) -> Font {
        let surface: NativeMarkdownTextSurface
        switch level {
        case 1: surface = .heading1
        case 2: surface = .heading2
        case 3: surface = .heading3
        case 4: surface = .heading4
        case 5: surface = .heading5
        default: surface = .heading6
        }
        return .system(size: typography.metrics(for: surface).pointSize, weight: .semibold)
    }

    private func fontTierTitle(_ tier: MobileFontTier) -> String {
        switch tier {
        case .compact: return "Compact"
        case .default: return "Default"
        case .large: return "Large"
        case .reader: return "Reader"
        }
    }

    private func listMarker(for item: NativeMarkdownListItem) -> String {
        if let checked = item.checked { return checked ? "[x]" : "[ ]" }
        return item.marker
    }

    private func htmlFallbackTitle(_ fallback: NativeMarkdownHTMLFallback?) -> String {
        switch fallback?.kind {
        case .detailsDisclosure: return fallback?.summary ?? "Details"
        case .videoPlaceholder: return "Video"
        case .genericSanitizedText, .none: return "HTML"
        }
    }

    private func accessibilityLabel(_ control: IOSReaderAccessibilityControl) -> String {
        accessibilityPolicy.iconOnlyControlLabels[control] ?? control.label
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}
