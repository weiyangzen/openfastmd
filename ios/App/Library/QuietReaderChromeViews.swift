#if canImport(SwiftUI)
import FastMDMobileCore
import FastMDMobileHistory
import SwiftUI

@available(iOS 15.0, macOS 12.0, *)
public struct QuietReaderToolbar: View {
    public let title: String
    public let subtitle: String?
    public let theme: ZenReaderTheme
    public let density: ZenReaderChromeDensity
    public let isHistoryExpanded: Bool
    public let isOpenEnabled: Bool
    public let isSearchEnabled: Bool
    public let selectedFontTier: MobileFontTier
    public let onToggleHistory: () -> Void
    public let onOpenDocument: () -> Void
    public let onToggleSearch: () -> Void
    public let onSelectFontTier: (MobileFontTier) -> Void
    public let onToggleTheme: () -> Void

    public init(
        title: String,
        subtitle: String? = nil,
        theme: ZenReaderTheme,
        density: ZenReaderChromeDensity = .regular,
        isHistoryExpanded: Bool = false,
        isOpenEnabled: Bool = true,
        isSearchEnabled: Bool = true,
        selectedFontTier: MobileFontTier = .default,
        onToggleHistory: @escaping () -> Void = {},
        onOpenDocument: @escaping () -> Void = {},
        onToggleSearch: @escaping () -> Void = {},
        onSelectFontTier: @escaping (MobileFontTier) -> Void = { _ in },
        onToggleTheme: @escaping () -> Void = {}
    ) {
        self.title = title
        self.subtitle = subtitle
        self.theme = theme
        self.density = density
        self.isHistoryExpanded = isHistoryExpanded
        self.isOpenEnabled = isOpenEnabled
        self.isSearchEnabled = isSearchEnabled
        self.selectedFontTier = selectedFontTier
        self.onToggleHistory = onToggleHistory
        self.onOpenDocument = onOpenDocument
        self.onToggleSearch = onToggleSearch
        self.onSelectFontTier = onSelectFontTier
        self.onToggleTheme = onToggleTheme
    }

    public var body: some View {
        let target = CGFloat(density.controlSize)
        HStack(spacing: density == .phone ? 8 : 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(IOSDisplayNamePolicy().displayName(for: title))
                    .font(.system(size: density == .phone ? 15 : 16, weight: .bold))
                    .foregroundColor(theme.primaryTextColor)
                    .lineLimit(1)
                if density.showsSubtitle, let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.caption)
                        .foregroundColor(theme.secondaryTextColor)
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 8)

            HStack(spacing: density == .phone ? 6 : 8) {
                Button(action: onToggleHistory) {
                    Image(systemName: isHistoryExpanded ? "clock.fill" : ZenReaderToolbarActionKind.toggleHistory.symbolName)
                }
                .buttonStyle(ZenHairlineIconButtonStyle(theme: theme, size: target))
                .accessibilityLabel(ZenReaderToolbarActionKind.toggleHistory.accessibilityLabel)
                .accessibilityIdentifier("fastmd.toolbar.history")

                Button(action: onOpenDocument) {
                    Image(systemName: ZenReaderToolbarActionKind.openMarkdown.symbolName)
                }
                .buttonStyle(ZenHairlineIconButtonStyle(theme: theme, size: target))
                .disabled(!isOpenEnabled)
                .accessibilityLabel(ZenReaderToolbarActionKind.openMarkdown.accessibilityLabel)
                .accessibilityIdentifier("fastmd.toolbar.open")

                Button(action: onToggleSearch) {
                    Image(systemName: ZenReaderToolbarActionKind.searchDocument.symbolName)
                }
                .buttonStyle(ZenHairlineIconButtonStyle(theme: theme, size: target))
                .disabled(!isSearchEnabled)
                .accessibilityLabel(ZenReaderToolbarActionKind.searchDocument.accessibilityLabel)
                .accessibilityIdentifier("fastmd.toolbar.search")

                Menu {
                    ForEach(MobileFontTier.allCases, id: \.self) { tier in
                        Button {
                            onSelectFontTier(tier)
                        } label: {
                            HStack {
                                Text(fontTierLabel(tier))
                                if tier == selectedFontTier {
                                    Image(systemName: "checkmark")
                                }
                            }
                        }
                    }
                } label: {
                    Image(systemName: "textformat.size")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundColor(theme.primaryTextColor)
                        .frame(minWidth: target, minHeight: target)
                        .background(theme.surfaceColor)
                        .overlay(
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(theme.borderColor, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .accessibilityLabel(ZenReaderToolbarActionKind.fontTier.accessibilityLabel)
                .accessibilityIdentifier("fastmd.toolbar.font")

                Button(action: onToggleTheme) {
                    Image(systemName: ZenReaderToolbarActionKind.toggleTheme.symbolName)
                }
                .buttonStyle(ZenHairlineIconButtonStyle(theme: theme, size: target))
                .accessibilityLabel(ZenReaderToolbarActionKind.toggleTheme.accessibilityLabel)
                .accessibilityIdentifier("fastmd.toolbar.theme")
            }
        }
        .padding(.horizontal, CGFloat(density.horizontalPadding))
        .frame(height: CGFloat(density.toolbarHeight))
        .background(theme.surfaceColor)
        .overlay(
            Rectangle()
                .fill(theme.borderColor)
                .frame(height: 1),
            alignment: .bottom
        )
    }

    private func fontTierLabel(_ tier: MobileFontTier) -> String {
        switch tier {
        case .compact: return "Compact"
        case .default: return "Default"
        case .large: return "Large"
        case .reader: return "Reader"
        }
    }
}

@available(iOS 15.0, macOS 12.0, *)
public struct QuietReaderSearchBar: View {
    @Binding public var query: String
    public let resultSummary: String
    public let hasMatches: Bool
    public let theme: ZenReaderTheme
    public let density: ZenReaderChromeDensity
    public let onPrevious: () -> Void
    public let onNext: () -> Void
    public let onClear: () -> Void

    public init(
        query: Binding<String>,
        resultSummary: String,
        hasMatches: Bool,
        theme: ZenReaderTheme,
        density: ZenReaderChromeDensity = .regular,
        onPrevious: @escaping () -> Void = {},
        onNext: @escaping () -> Void = {},
        onClear: @escaping () -> Void = {}
    ) {
        self._query = query
        self.resultSummary = resultSummary
        self.hasMatches = hasMatches
        self.theme = theme
        self.density = density
        self.onPrevious = onPrevious
        self.onNext = onNext
        self.onClear = onClear
    }

    public var body: some View {
        let target = CGFloat(density.controlSize)
        HStack(spacing: 8) {
            TextField("Search document", text: $query)
                .textFieldStyle(.plain)
                .font(.system(size: 14))
                .foregroundColor(theme.primaryTextColor)
                .padding(.horizontal, 10)
                .frame(height: target)
                .background(theme.surfaceColor)
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(theme.borderColor, lineWidth: 1)
                )
                .accessibilityLabel("Search Query")

            Text(resultSummary)
                .font(.caption.monospacedDigit())
                .foregroundColor(theme.secondaryTextColor)
                .frame(minWidth: 50, alignment: .trailing)
                .accessibilityLabel("Search Result Count")

            Button(action: onPrevious) {
                Image(systemName: "chevron.up")
            }
            .buttonStyle(ZenHairlineIconButtonStyle(theme: theme, size: target))
            .disabled(!hasMatches)
            .accessibilityLabel("Previous Search Result")

            Button(action: onNext) {
                Image(systemName: "chevron.down")
            }
            .buttonStyle(ZenHairlineIconButtonStyle(theme: theme, size: target))
            .disabled(!hasMatches)
            .accessibilityLabel("Next Search Result")

            if density.showsSearchClearButton {
                Button(action: onClear) {
                    Image(systemName: "xmark")
                }
                .buttonStyle(ZenHairlineIconButtonStyle(theme: theme, size: target))
                .accessibilityLabel("Clear Search")
            }
        }
        .padding(.horizontal, CGFloat(density.horizontalPadding))
        .padding(.vertical, 8)
        .background(theme.surfaceColor)
        .overlay(
            Rectangle()
                .fill(theme.borderColor)
                .frame(height: 1),
            alignment: .bottom
        )
    }
}

@available(iOS 15.0, macOS 12.0, *)
public struct QuietEmptyReaderView: View {
    public let config: ZenReaderChromeConfiguration
    public let theme: ZenReaderTheme
    public let onOpenDocument: () -> Void
    public let onOpenSample: () -> Void

    public init(
        config: ZenReaderChromeConfiguration = .phase2Quiet,
        theme: ZenReaderTheme,
        onOpenDocument: @escaping () -> Void = {},
        onOpenSample: @escaping () -> Void = {}
    ) {
        self.config = config
        self.theme = theme
        self.onOpenDocument = onOpenDocument
        self.onOpenSample = onOpenSample
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Text(config.emptyHeading)
                    .font(.title2.weight(.semibold))
                    .foregroundColor(theme.primaryTextColor)
                Text(config.emptySubtitle)
                    .font(.subheadline)
                    .foregroundColor(theme.secondaryTextColor)
            }

            VStack(spacing: 10) {
                Button(action: onOpenDocument) {
                    Label(config.openButtonTitle, systemImage: "folder")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundColor(theme.invertedTextColor)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .background(theme.invertedFillColor)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("fastmd.quietEmpty.openFile")

                Button(action: onOpenSample) {
                    Label(config.sampleButtonTitle, systemImage: "doc.text")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundColor(theme.primaryTextColor)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .background(theme.surfaceColor)
                        .overlay(
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(theme.borderColor, lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("fastmd.quietEmpty.openSample")
            }

            Spacer(minLength: 0)
        }
        .padding(24)
        .frame(maxWidth: 520, maxHeight: .infinity, alignment: .topLeading)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(theme.backgroundColor)
    }
}

@available(iOS 15.0, macOS 12.0, *)
public struct QuietProgressStatusView: View {
    public let title: String
    public let theme: ZenReaderTheme

    public init(title: String, theme: ZenReaderTheme) {
        self.title = title
        self.theme = theme
    }

    public var body: some View {
        VStack(spacing: 12) {
            ProgressView()
                .tint(theme.primaryTextColor)
            Text(title)
                .font(.headline)
                .foregroundColor(theme.primaryTextColor)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.backgroundColor)
        .accessibilityElement(children: .combine)
    }
}

@available(iOS 15.0, macOS 12.0, *)
public struct QuietErrorReaderView: View {
    public let title: String
    public let rawMessage: String?
    public let theme: ZenReaderTheme
    public let onOpenDocument: () -> Void

    public init(
        title: String,
        rawMessage: String? = nil,
        theme: ZenReaderTheme,
        onOpenDocument: @escaping () -> Void = {}
    ) {
        self.title = title
        self.rawMessage = rawMessage
        self.theme = theme
        self.onOpenDocument = onOpenDocument
    }

    public var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "doc.questionmark")
                .font(.title)
                .foregroundColor(theme.secondaryTextColor)
            Text(title)
                .font(.headline)
                .foregroundColor(theme.primaryTextColor)
            if let rawMessage, !rawMessage.isEmpty {
                Text(PathRedactor.redactMessage(rawMessage))
                    .font(.subheadline)
                    .foregroundColor(theme.secondaryTextColor)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 24)
            }
            Button(action: onOpenDocument) {
                Text("Open Markdown")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundColor(theme.invertedTextColor)
                    .padding(.horizontal, 18)
                    .frame(height: 40)
                    .background(theme.invertedFillColor)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
            }
            .buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.backgroundColor)
    }
}

@available(iOS 15.0, macOS 12.0, *)
public struct QuietInlineBlockEditorCard: View {
    @Binding public var text: String
    public let hasUnsavedChanges: Bool
    public let theme: ZenReaderTheme
    public let onCancel: () -> Void
    public let onSave: () -> Void

    public init(
        text: Binding<String>,
        hasUnsavedChanges: Bool = false,
        theme: ZenReaderTheme,
        onCancel: @escaping () -> Void = {},
        onSave: @escaping () -> Void = {}
    ) {
        self._text = text
        self.hasUnsavedChanges = hasUnsavedChanges
        self.theme = theme
        self.onCancel = onCancel
        self.onSave = onSave
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(hasUnsavedChanges ? "Unsaved block changes" : "Block")
                    .font(.caption.weight(.semibold))
                    .foregroundColor(theme.secondaryTextColor)
                Spacer()
                Text("Inline edit")
                    .font(.caption)
                    .foregroundColor(theme.secondaryTextColor)
            }

            TextEditor(text: $text)
                .font(.system(size: 13, design: .monospaced))
                .foregroundColor(theme.primaryTextColor)
                .frame(minHeight: 108, maxHeight: 140)
                .padding(8)
                .background(theme.backgroundColor)
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(theme.borderColor, lineWidth: 1)
                )

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel", action: onCancel)
                    .font(.caption.weight(.semibold))
                    .foregroundColor(theme.primaryTextColor)
                    .padding(.horizontal, 12)
                    .frame(height: 30)
                    .background(theme.surfaceColor)
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(theme.borderColor, lineWidth: 1)
                    )
                    .buttonStyle(.plain)

                Button("Save", action: onSave)
                    .font(.caption.weight(.semibold))
                    .foregroundColor(theme.invertedTextColor)
                    .padding(.horizontal, 12)
                    .frame(height: 30)
                    .background(theme.invertedFillColor)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .buttonStyle(.plain)
            }
        }
        .padding(12)
        .background(theme.secondarySurfaceColor)
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(theme.borderColor, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }
}
#endif
