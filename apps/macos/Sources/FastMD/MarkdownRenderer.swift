import Foundation

enum MarkdownRenderer {
    enum BackgroundMode: String, Encodable {
        case white
        case black

        var opposite: BackgroundMode {
            switch self {
            case .white: .black
            case .black: .white
            }
        }
    }

    static let widthTiers = [560, 960, 1440, 1920]

    static func clampedWidthTierIndex(_ index: Int) -> Int {
        max(0, min(index, widthTiers.count - 1))
    }

    static func offlineFallbackHTML(title: String = "FastMD Preview") -> String {
        let escapedTitle = title
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
        return """
        <!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src fastmd-local: data: blob:; media-src fastmd-local: data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
          <title>\(escapedTitle)</title>
          <style>
            :root { color-scheme: light dark; }
            * { box-sizing: border-box; }
            body {
              margin: 0;
              padding: 24px;
              font-family: -apple-system, BlinkMacSystemFont, sans-serif;
              background: #ffffff;
              color: #111111;
            }
            @media (prefers-color-scheme: dark) {
              body { background: #000000; color: #f5f5f5; }
            }
            .fallback-card {
              border: 1px solid #d4d4d4;
              border-radius: 12px;
              padding: 16px;
            }
          </style>
        </head>
        <body>
          <main id="app" data-fallback-shell="true">
            <div class="fallback-card">WebBundle resources are unavailable in this runtime.</div>
          </main>
        </body>
        </html>
        """
    }
}
