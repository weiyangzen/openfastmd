import FastMDMobileCore
import SwiftUI
import UIKit

@available(iOS 15.0, *)
struct MobileReaderHostView: View {
    @ObservedObject var store: MobileReaderStore
    @Environment(\.openURL) private var openURL
    private let accessibilityPolicy = IOSReaderAccessibilityPolicy()

    var body: some View {
        VStack(spacing: 0) {
            toolbar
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
        .sheet(item: $store.inspectedDiagram) { selection in
            MobileDiagramInspectorSheet(store: store, fence: selection.fence)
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
                openURL(url)
            }
            Button("Cancel", role: .cancel) {
                store.pendingExternalLinkURL = nil
            }
        } message: { url in
            Text(url.absoluteString)
        }
    }

    private var toolbar: some View {
        HStack(spacing: 12) {
            if store.activeDocument != nil || store.screenState.readerState == .error || store.screenState.readerState == .permissionLost {
                Button(action: store.closeCurrentDocument) {
                    Image(systemName: "chevron.left")
                }
                .accessibilityLabel("Back to Library")
            }

            VStack(alignment: .leading, spacing: 2) {
                Text(store.screenState.title)
                    .font(.headline)
                    .lineLimit(1)
                    .accessibilityIdentifier("fastmd.reader.title")
                HStack(spacing: 6) {
                    if let subtitle = store.screenState.subtitle {
                        Text(subtitle)
                    } else {
                        Text("Offline Read-Only")
                    }
                    Text("· Net \(store.totalNetworkRequestCount)")
                        .accessibilityIdentifier("fastmd.reader.networkCount")
                }
                .font(.caption)
                .foregroundColor(.secondary)
                .lineLimit(1)
            }

            Spacer(minLength: 8)

            Button {
                store.isDocumentPickerPresented = true
            } label: {
                Image(systemName: "folder")
            }
            .disabled(!store.screenState.isOpenActionAvailable)
            .accessibilityLabel(accessibilityLabel(.openMarkdown))
            .accessibilityIdentifier("fastmd.action.open")

            Button(action: store.toggleSearch) {
                Image(systemName: "magnifyingglass")
            }
            .disabled(!store.screenState.isSearchAvailable)
            .accessibilityLabel(accessibilityLabel(.searchDocument))

            Menu {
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
                Divider()
                Button {
                    store.toggleThemeScheme()
                } label: {
                    Label(
                        store.screenState.themeScheme == .dark ? "Light Appearance" : "Dark Appearance",
                        systemImage: store.screenState.themeScheme == .dark ? "sun.max" : "moon"
                    )
                }
            } label: {
                Image(systemName: "textformat.size")
            }
            .accessibilityLabel(accessibilityLabel(.fontSize))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    private var searchBar: some View {
        HStack(spacing: 8) {
            TextField(
                "Search document",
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
                VStack(alignment: .leading, spacing: 6) {
                    Text(store.appDisplayName)
                        .font(.title2.weight(.semibold))
                    Text("Native Markdown preview with offline sandboxed diagrams.")
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                }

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
                        Label("Open Golden Sample", systemImage: "doc.richtext")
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
                                    if let bytes = document.byteCount {
                                        Text("\(bytes) B")
                                            .font(.caption2)
                                            .foregroundColor(.secondary)
                                    }
                                }
                                .padding(.vertical, 6)
                            }
                            .tint(.primary)
                        }
                    }
                }

                postureSummaryCard
            }
            .padding(20)
            .frame(maxWidth: 720, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }

    private var postureSummaryCard: some View {
        let posture = store.securityPosture
        return VStack(alignment: .leading, spacing: 6) {
            Text("Runtime Posture")
                .font(.caption.weight(.semibold))
                .foregroundColor(.secondary)
            Text("Network requests: \(store.totalNetworkRequestCount) · Blocked: \(store.totalBlockedRequestCount)")
                .font(.caption.monospaced())
            Text("Diagram bundle: \(store.webBundleAvailable ? "Local WebBundle" : "Offline native shell fallback")")
                .font(.caption)
                .foregroundColor(.secondary)
            Text("Security audit: \(posture.satisfiesStageOneReleasePosture ? "Satisfied" : "Check posture")")
                .font(.caption)
                .foregroundColor(.secondary)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.secondarySystemBackground))
        .cornerRadius(8)
    }

    private var progressView: some View {
        VStack(spacing: 12) {
            ProgressView()
            Text(store.screenState.progress?.title ?? "Working")
                .font(.headline)
            Text(store.screenState.progress?.message ?? "")
                .font(.subheadline)
                .foregroundColor(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var readerScrollView: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                ForEach(store.screenState.renderedBlocks, id: \.id) { block in
                    blockView(block)
                }
            }
            .padding(16)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .accessibilityIdentifier("fastmd.reader.scroll")
    }

    private var errorView: some View {
        VStack(spacing: 14) {
            Image(systemName: "exclamationmark.triangle")
                .font(.largeTitle)
                .foregroundColor(.secondary)
            Text(store.screenState.errorCode == .permissionLost ? "Permission Lost" : "Unable to Open Document")
                .font(.headline)
            if let message = store.statusBanner {
                Text(message)
                    .font(.subheadline)
                    .foregroundColor(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 24)
            }
            HStack(spacing: 12) {
                Button("Open File") {
                    store.isDocumentPickerPresented = true
                }
                .buttonStyle(.borderedProminent)
                .tint(.primary)
                .foregroundColor(Color(.systemBackground))

                Button("Open Sample") {
                    store.openBundledSample()
                }
                .buttonStyle(.bordered)
                .tint(.primary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder
    private func blockView(_ block: NativeMarkdownBlockPresentation) -> some View {
        switch block.role {
        case .heading:
            inlineText(for: block)
                .font(headingFont(level: block.headingLevel ?? 1))
                .accessibilityAddTraits(.isHeader)

        case .paragraph, .footnote:
            inlineText(for: block)
                .font(bodyFont)
                .lineSpacing(lineSpacing)

        case .blockquote:
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(block.blockquoteLines.enumerated()), id: \.offset) { _, line in
                    Text(line.plainText)
                        .font(bodyFont)
                        .padding(.leading, CGFloat(max(0, line.depth - 1) * 14))
                }
            }
            .padding(.leading, 10)
            .overlay(
                Rectangle()
                    .fill(Color.secondary)
                    .frame(width: 3),
                alignment: .leading
            )

        case .unorderedList, .orderedList, .taskList:
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(block.listItems.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(listMarker(for: item))
                            .font(bodyFont.monospacedDigit())
                            .foregroundColor(.secondary)
                        Text(item.plainText)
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
                        if rowIdx == 0 {
                            Divider()
                        }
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
                fallbackCard(
                    title: block.richFallback?.title ?? "Rich block",
                    text: block.richFallback?.source ?? block.plainText
                )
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
                    Button("Open Link") {
                        store.handleLinkTap(image.source)
                    }
                    .font(.caption)
                    .buttonStyle(.bordered)
                    .tint(.primary)
                }
                .padding(10)
                .background(Color(.secondarySystemBackground))
                .cornerRadius(8)
            } else {
                fallbackCard(
                    title: "Local image",
                    text: block.image?.altText ?? block.plainText
                )
            }

        case .horizontalRule:
            Divider()

        case .htmlFallback:
            fallbackCard(
                title: htmlFallbackTitle(block.htmlFallback),
                text: block.htmlFallback?.sanitizedText ?? block.plainText
            )
        }
    }

    private func fallbackCard(title: String, text: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.caption)
                .foregroundColor(.secondary)
            Text(text)
                .font(codeFont)
                .lineSpacing(lineSpacing)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.secondarySystemBackground))
        .cornerRadius(8)
    }

    private func inlineText(for block: NativeMarkdownBlockPresentation) -> Text {
        let searchRanges = store.screenState.searchState?.matches
            .filter { $0.blockID == block.id }
            .map(\.range)
            .sorted { $0.startUTF16Offset < $1.startUTF16Offset } ?? []

        if !searchRanges.isEmpty {
            return highlightedPlainText(block.plainText, ranges: searchRanges)
        }

        guard !block.inlineRuns.isEmpty else {
            return Text(block.plainText)
        }

        return block.inlineRuns.reduce(Text("")) { partial, run in
            var piece = Text(run.text)
            if run.styles.contains(.bold) {
                piece = piece.bold()
            }
            if run.styles.contains(.italic) {
                piece = piece.italic()
            }
            if run.styles.contains(.strikethrough) {
                piece = piece.strikethrough()
            }
            if run.styles.contains(.inlineCode) {
                piece = piece.font(codeFont)
            }
            if run.linkDecision != nil {
                piece = piece.underline()
            }
            return partial + piece
        }
    }

    private func highlightedPlainText(_ plainText: String, ranges: [IOSReaderSearchTextRange]) -> Text {
        let nsText = plainText as NSString
        var cursor = 0
        var output = Text("")
        for range in ranges {
            if range.startUTF16Offset > cursor {
                output = output + Text(nsText.substring(with: NSRange(location: cursor, length: range.startUTF16Offset - cursor)))
            }
            output = output + Text(nsText.substring(with: NSRange(location: range.startUTF16Offset, length: range.lengthUTF16)))
                .bold()
                .underline()
            cursor = range.endUTF16Offset
        }
        if cursor < nsText.length {
            output = output + Text(nsText.substring(with: NSRange(location: cursor, length: nsText.length - cursor)))
        }
        return output
    }

    private var typography: NativeMarkdownTypography {
        NativeMarkdownTypography(fontTier: store.screenState.selectedFontTier)
    }

    private var bodyFont: Font {
        .system(size: typography.metrics(for: .paragraph).pointSize)
    }

    private var codeFont: Font {
        .system(size: typography.metrics(for: .code).pointSize, design: .monospaced)
    }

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
        if let checked = item.checked {
            return checked ? "[x]" : "[ ]"
        }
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

@available(iOS 15.0, *)
private struct MobileDiagramCardView: View {
    @ObservedObject var store: MobileReaderStore
    let fence: ExtractedDiagramFence

    var body: some View {
        let session = store.session(for: fence.index)
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(fence.lang.rawValue.uppercased())
                    .font(.caption.monospaced().weight(.semibold))
                Text("Lines \(fence.startLine)-\(fence.endLine)")
                    .font(.caption)
                    .foregroundColor(.secondary)
                Spacer()
                Button(session.dualViewMode == .graph ? "Matrix" : "Graph") {
                    store.toggleDualView(for: fence.index)
                }
                .font(.caption)
                .buttonStyle(.bordered)
                .tint(.primary)

                Button(session.collapsedNodeIDs.contains("root") ? "Expand Branch" : "Fold") {
                    store.toggleTreeFold(for: fence.index, nodeID: "root")
                }
                .font(.caption)
                .buttonStyle(.bordered)
                .tint(.primary)

                Button {
                    store.inspectedDiagram = InspectedDiagramSelection(fence: fence)
                } label: {
                    Image(systemName: "arrow.up.left.and.arrow.down.right")
                }
                .accessibilityLabel("Inspect Diagram")
            }

            MobileDiagramWebView(
                fence: fence,
                dualViewMode: session.dualViewMode,
                collapsedNodeIDs: session.collapsedNodeIDs,
                zoomScale: session.zoomScale
            ) { updated in
                store.updateDiagramSession(updated, for: fence.index)
            }
            .frame(height: 220)
            .cornerRadius(6)
            .overlay(
                RoundedRectangle(cornerRadius: 6)
                    .stroke(Color(.separator), lineWidth: 1)
            )
            .accessibilityIdentifier("fastmd.diagram.\(fence.index)")
        }
        .padding(10)
        .background(Color(.secondarySystemBackground))
        .cornerRadius(8)
    }
}

@available(iOS 15.0, *)
private struct MobileDiagramInspectorSheet: View {
    @ObservedObject var store: MobileReaderStore
    let fence: ExtractedDiagramFence

    var body: some View {
        let session = store.session(for: fence.index)
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Text("\(fence.lang.rawValue.capitalized) · Lines \(fence.startLine)-\(fence.endLine)")
                    .font(.headline)
                Spacer()
                Button("-") {
                    store.adjustZoom(for: fence.index, scale: session.zoomScale - 0.25)
                }
                .buttonStyle(.bordered)
                .tint(.primary)

                Text(String(format: "%.2fx", session.zoomScale))
                    .font(.caption.monospaced())

                Button("+") {
                    store.adjustZoom(for: fence.index, scale: session.zoomScale + 0.25)
                }
                .buttonStyle(.bordered)
                .tint(.primary)

                Button(session.dualViewMode == .graph ? "Matrix" : "Graph") {
                    store.toggleDualView(for: fence.index)
                }
                .buttonStyle(.bordered)
                .tint(.primary)

                Button("Done") {
                    store.inspectedDiagram = nil
                }
            }
            .padding(14)

            Divider()

            MobileDiagramWebView(
                fence: fence,
                dualViewMode: session.dualViewMode,
                collapsedNodeIDs: session.collapsedNodeIDs,
                zoomScale: session.zoomScale
            ) { updated in
                store.updateDiagramSession(updated, for: fence.index)
            }
        }
    }
}
