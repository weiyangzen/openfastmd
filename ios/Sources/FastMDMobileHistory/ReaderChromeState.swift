import FastMDMobileCore
import Foundation

/// Minimal monochrome reader chrome specification aligned with `Docs/zenlayout/phase2/`.
public struct ZenReaderPaletteTokens: Equatable, Sendable {
    public let backgroundWhite: Double
    public let surfaceWhite: Double
    public let secondarySurfaceWhite: Double
    public let primaryTextWhite: Double
    public let secondaryTextWhite: Double
    public let borderWhite: Double
    public let borderOpacity: Double

    public static let pureLight = ZenReaderPaletteTokens(
        backgroundWhite: 1.0,
        surfaceWhite: 1.0,
        secondarySurfaceWhite: 0.96,
        primaryTextWhite: 0.07,
        secondaryTextWhite: 0.40,
        borderWhite: 0.0,
        borderOpacity: 0.14
    )

    public static let pureDark = ZenReaderPaletteTokens(
        backgroundWhite: 0.0,
        surfaceWhite: 0.0,
        secondarySurfaceWhite: 0.07,
        primaryTextWhite: 0.96,
        secondaryTextWhite: 0.68,
        borderWhite: 1.0,
        borderOpacity: 0.16
    )

    public static func palette(for scheme: IOSReaderThemeScheme) -> ZenReaderPaletteTokens {
        scheme == .dark ? .pureDark : .pureLight
    }
}

public enum ZenReaderChromeDensity: String, Equatable, Sendable {
    case phone
    case regular
    case wide

    public var toolbarHeight: Double {
        self == .phone ? 52 : 58
    }

    public var controlSize: Double {
        self == .phone ? 34 : 36
    }

    public var horizontalPadding: Double {
        self == .phone ? 12 : 16
    }

    public var showsSubtitle: Bool {
        self != .phone
    }

    public var showsSearchClearButton: Bool {
        self != .phone
    }

    public var historyPaneWidth: Double? {
        self == .wide ? 300 : nil
    }
}

public enum ZenReaderToolbarActionKind: String, CaseIterable, Equatable, Sendable {
    case toggleHistory
    case openMarkdown
    case searchDocument
    case fontTier
    case toggleTheme

    public var symbolName: String {
        switch self {
        case .toggleHistory: return "clock"
        case .openMarkdown: return "folder"
        case .searchDocument: return "magnifyingglass"
        case .fontTier: return "textformat.size"
        case .toggleTheme: return "circle.lefthalf.filled"
        }
    }

    public var accessibilityLabel: String {
        switch self {
        case .toggleHistory: return "History"
        case .openMarkdown: return "Open Markdown"
        case .searchDocument: return "Search Document"
        case .fontTier: return "Font Size"
        case .toggleTheme: return "Switch Theme"
        }
    }
}

public struct ZenReaderChromeConfiguration: Equatable, Sendable {
    public let defaultHistoryPresentation: HistoryPanelPresentation
    public let emptyHeading: String
    public let emptySubtitle: String
    public let openButtonTitle: String
    public let sampleButtonTitle: String
    public let historyEmptyTitle: String
    public let historyNoResultsTitle: String
    public let historySearchPlaceholder: String
    public let missingFileBadgeTitle: String
    public let clearHistoryTitle: String

    public static let phase2Quiet = ZenReaderChromeConfiguration()

    public init(
        defaultHistoryPresentation: HistoryPanelPresentation = .collapsed,
        emptyHeading: String = "FastMD",
        emptySubtitle: String = "On-device Markdown reader",
        openButtonTitle: String = "Open Markdown",
        sampleButtonTitle: String = "Open Sample",
        historyEmptyTitle: String = "No Recent",
        historyNoResultsTitle: String = "No Results",
        historySearchPlaceholder: String = "Search local history",
        missingFileBadgeTitle: String = "Missing file",
        clearHistoryTitle: String = "Clear History"
    ) {
        self.defaultHistoryPresentation = defaultHistoryPresentation
        self.emptyHeading = emptyHeading
        self.emptySubtitle = emptySubtitle
        self.openButtonTitle = openButtonTitle
        self.sampleButtonTitle = sampleButtonTitle
        self.historyEmptyTitle = historyEmptyTitle
        self.historyNoResultsTitle = historyNoResultsTitle
        self.historySearchPlaceholder = historySearchPlaceholder
        self.missingFileBadgeTitle = missingFileBadgeTitle
        self.clearHistoryTitle = clearHistoryTitle
    }

    public var keepsHistoryFoldedByDefault: Bool {
        defaultHistoryPresentation == .collapsed
    }
}
