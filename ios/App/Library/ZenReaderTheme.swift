#if canImport(SwiftUI)
import FastMDMobileCore
import FastMDMobileHistory
import SwiftUI

@available(iOS 15.0, macOS 12.0, *)
public struct ZenReaderTheme: Equatable, Sendable {
    public let scheme: IOSReaderThemeScheme
    public let tokens: ZenReaderPaletteTokens

    public init(scheme: IOSReaderThemeScheme) {
        self.scheme = scheme
        self.tokens = ZenReaderPaletteTokens.palette(for: scheme)
    }

    public var backgroundColor: Color {
        Color(white: tokens.backgroundWhite)
    }

    public var surfaceColor: Color {
        Color(white: tokens.surfaceWhite)
    }

    public var secondarySurfaceColor: Color {
        Color(white: tokens.secondarySurfaceWhite)
    }

    public var primaryTextColor: Color {
        Color(white: tokens.primaryTextWhite)
    }

    public var secondaryTextColor: Color {
        Color(white: tokens.secondaryTextWhite)
    }

    public var borderColor: Color {
        Color(white: tokens.borderWhite).opacity(tokens.borderOpacity)
    }

    public var invertedFillColor: Color {
        primaryTextColor
    }

    public var invertedTextColor: Color {
        backgroundColor
    }

    public static func density(forWidth width: CGFloat) -> ZenReaderChromeDensity {
        if width <= 480 {
            return .phone
        }
        if width >= 1024 {
            return .wide
        }
        return .regular
    }
}

@available(iOS 15.0, macOS 12.0, *)
struct ZenHairlineIconButtonStyle: ButtonStyle {
    let theme: ZenReaderTheme
    let size: CGFloat

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .semibold))
            .foregroundColor(theme.primaryTextColor)
            .frame(minWidth: size, minHeight: size)
            .background(theme.surfaceColor)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(theme.borderColor, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .opacity(configuration.isPressed ? 0.65 : 1.0)
    }
}
#endif
