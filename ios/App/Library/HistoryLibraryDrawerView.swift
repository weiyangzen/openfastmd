#if canImport(SwiftUI)
import FastMDMobileCore
import FastMDMobileHistory
import SwiftUI

@available(iOS 15.0, macOS 12.0, *)
public struct HistoryLibraryDrawerView: View {
    @ObservedObject public var historyStore: HistoryStore
    public let theme: ZenReaderTheme
    public let config: ZenReaderChromeConfiguration
    public let onSelectEntry: (HistoryEntry) -> Void
    public let onCollapse: () -> Void

    @State private var searchQuery = ""
    @State private var confirmClearPresented = false
    @State private var missingNoticeEntry: HistoryEntry?

    public init(
        historyStore: HistoryStore,
        theme: ZenReaderTheme,
        config: ZenReaderChromeConfiguration = .phase2Quiet,
        onSelectEntry: @escaping (HistoryEntry) -> Void = { _ in },
        onCollapse: @escaping () -> Void = {}
    ) {
        self.historyStore = historyStore
        self.theme = theme
        self.config = config
        self.onSelectEntry = onSelectEntry
        self.onCollapse = onCollapse
    }

    private var trimmedQuery: String {
        searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var displayedEntries: [HistoryEntry] {
        if trimmedQuery.isEmpty {
            return historyStore.entries
        }
        return historyStore.search(trimmedQuery, limit: 25).map(\.entry)
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            headerRow
            searchField
            contentList
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(theme.surfaceColor)
        .foregroundColor(theme.primaryTextColor)
        .onAppear {
            historyStore.refreshAvailability()
        }
        .confirmationDialog(
            config.clearHistoryTitle,
            isPresented: $confirmClearPresented,
            titleVisibility: .visible
        ) {
            Button(config.clearHistoryTitle, role: .destructive) {
                try? historyStore.clear()
                searchQuery = ""
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Removes local history and offline search index from this device.")
        }
        .alert(
            config.missingFileBadgeTitle,
            isPresented: Binding(
                get: { missingNoticeEntry != nil },
                set: { if !$0 { missingNoticeEntry = nil } }
            ),
            presenting: missingNoticeEntry
        ) { _ in
            Button("OK", role: .cancel) {
                missingNoticeEntry = nil
            }
        } message: { entry in
            Text("\(entry.redactedPath) is no longer present on disk.")
        }
    }

    private var headerRow: some View {
        HStack(spacing: 8) {
            Text("Recent")
                .font(.title3.weight(.bold))
                .foregroundColor(theme.primaryTextColor)

            Spacer()

            if !historyStore.entries.isEmpty {
                Button(config.clearHistoryTitle) {
                    confirmClearPresented = true
                }
                .font(.caption.weight(.semibold))
                .foregroundColor(theme.secondaryTextColor)
                .buttonStyle(.plain)
                .accessibilityIdentifier("fastmd.history.clear")
            }

            Button(action: onCollapse) {
                Image(systemName: "xmark")
            }
            .buttonStyle(ZenHairlineIconButtonStyle(theme: theme, size: 32))
            .accessibilityLabel("Collapse History")
            .accessibilityIdentifier("fastmd.history.collapse")
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.caption)
                .foregroundColor(theme.secondaryTextColor)
            TextField(config.historySearchPlaceholder, text: $searchQuery)
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .foregroundColor(theme.primaryTextColor)
                .accessibilityLabel("Search History")
                .accessibilityIdentifier("fastmd.history.search")

            if !searchQuery.isEmpty {
                Button {
                    searchQuery = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.caption)
                        .foregroundColor(theme.secondaryTextColor)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear History Search")
            }
        }
        .padding(.horizontal, 10)
        .frame(height: 36)
        .background(theme.surfaceColor)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(theme.borderColor, lineWidth: 1)
        )
    }

    @ViewBuilder
    private var contentList: some View {
        let items = displayedEntries
        if items.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text(trimmedQuery.isEmpty ? config.historyEmptyTitle : config.historyNoResultsTitle)
                    .font(.subheadline.weight(.medium))
                    .foregroundColor(theme.secondaryTextColor)
            }
            .padding(.top, 12)
            .frame(maxWidth: .infinity, alignment: .topLeading)
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(items) { entry in
                        historyRow(entry)
                        Rectangle()
                            .fill(theme.borderColor)
                            .frame(height: 1)
                    }
                }
            }
        }
    }

    private func historyRow(_ entry: HistoryEntry) -> some View {
        Button {
            if entry.missing {
                missingNoticeEntry = entry
            } else {
                onSelectEntry(entry)
            }
        } label: {
            HStack(alignment: .center, spacing: 10) {
                Image(systemName: entry.missing ? "exclamationmark.triangle" : "doc.text")
                    .font(.system(size: 13))
                    .foregroundColor(theme.secondaryTextColor)

                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.displayName)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundColor(entry.missing ? theme.secondaryTextColor : theme.primaryTextColor)
                        .lineLimit(1)
                    Text(entry.redactedPath)
                        .font(.caption2)
                        .foregroundColor(theme.secondaryTextColor)
                        .lineLimit(1)
                }

                Spacer(minLength: 6)

                if entry.missing {
                    Text(config.missingFileBadgeTitle)
                        .font(.caption2.weight(.semibold))
                        .foregroundColor(theme.secondaryTextColor)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .overlay(
                            RoundedRectangle(cornerRadius: 4)
                                .stroke(theme.borderColor, lineWidth: 1)
                        )
                }
            }
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(entry.missing ? "Missing History \(entry.displayName)" : "Open History \(entry.displayName)")
    }
}

@available(iOS 15.0, macOS 12.0, *)
public struct ZenReaderWorkspaceContainer<ReaderContent: View>: View {
    @ObservedObject public var historyStore: HistoryStore
    public let theme: ZenReaderTheme
    public let availableWidth: CGFloat
    public let onSelectHistoryEntry: (HistoryEntry) -> Void
    private let readerContent: () -> ReaderContent

    public init(
        historyStore: HistoryStore,
        theme: ZenReaderTheme,
        availableWidth: CGFloat,
        onSelectHistoryEntry: @escaping (HistoryEntry) -> Void = { _ in },
        @ViewBuilder readerContent: @escaping () -> ReaderContent
    ) {
        self.historyStore = historyStore
        self.theme = theme
        self.availableWidth = availableWidth
        self.onSelectHistoryEntry = onSelectHistoryEntry
        self.readerContent = readerContent
    }

    private var density: ZenReaderChromeDensity {
        ZenReaderTheme.density(forWidth: availableWidth)
    }

    public var body: some View {
        HStack(spacing: 0) {
            readerContent()
                .frame(maxWidth: .infinity, maxHeight: .infinity)

            if let paneWidth = density.historyPaneWidth, !historyStore.isPanelCollapsed {
                Rectangle()
                    .fill(theme.borderColor)
                    .frame(width: 1)
                HistoryLibraryDrawerView(
                    historyStore: historyStore,
                    theme: theme,
                    onSelectEntry: onSelectHistoryEntry,
                    onCollapse: { historyStore.setPanelPresentation(.collapsed) }
                )
                .frame(width: CGFloat(paneWidth))
            }
        }
        .background(theme.backgroundColor)
        .sheet(
            isPresented: Binding(
                get: { density.historyPaneWidth == nil && !historyStore.isPanelCollapsed },
                set: { presented in
                    historyStore.setPanelPresentation(presented ? .expanded : .collapsed)
                }
            )
        ) {
            HistoryLibraryDrawerView(
                historyStore: historyStore,
                theme: theme,
                onSelectEntry: { entry in
                    historyStore.setPanelPresentation(.collapsed)
                    onSelectHistoryEntry(entry)
                },
                onCollapse: { historyStore.setPanelPresentation(.collapsed) }
            )
        }
    }
}
#endif
