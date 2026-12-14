import AppKit

/// Preview panel window that lets WKWebView receive all toolbar clicks first.
/// Window dragging is initiated explicitly by the web shell only on blank toolbar background
/// via `start_preview_window_drag` (`performDrag(with:)`), never by intercepting the entire top strip.
final class PreviewPanelWindow: NSPanel {
    var onCancelOperation: (() -> Void)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func cancelOperation(_ sender: Any?) {
        onCancelOperation?()
    }
}

enum PreviewPanelPlacement {
    static let edgeInset: CGFloat = 12
    static let cascadeStep: CGFloat = 28
    static let titleStripHeight: CGFloat = 44

    static func visibleFrameForPanel(near point: NSPoint) -> NSRect {
        let allScreens = NSScreen.screens
        let screen = allScreens.first(where: { NSMouseInRect(point, $0.frame, false) }) ?? NSScreen.main
        return screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    }

    static func visibleFrameForPanel(intersecting frame: NSRect) -> NSRect {
        let screens = NSScreen.screens
        var bestScreen: NSScreen?
        var bestArea: CGFloat = 0
        for screen in screens {
            let inter = screen.visibleFrame.intersection(frame)
            if !inter.isNull {
                let area = inter.width * inter.height
                if area > bestArea {
                    bestArea = area
                    bestScreen = screen
                }
            }
        }
        return (bestScreen ?? NSScreen.main)?.visibleFrame
            ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    }

    static func bestFitWidthTierIndex(near point: NSPoint) -> Int {
        let visibleFrame = visibleFrameForPanel(near: point)
        let aspectRatio: CGFloat = 4.0 / 3.0
        let availableWidth = max(visibleFrame.width - edgeInset * 2, 320)
        let availableHeight = max(visibleFrame.height - edgeInset * 2, 240)

        for index in MarkdownRenderer.widthTiers.indices.reversed() {
            let candidateWidth = CGFloat(MarkdownRenderer.widthTiers[index])
            let candidateHeight = candidateWidth / aspectRatio
            if candidateWidth <= availableWidth && candidateHeight <= availableHeight {
                return index
            }
        }
        return 0
    }

    static func frameForPanel(near point: NSPoint, widthTierIndex: Int) -> NSRect {
        let bounds = visibleFrameForPanel(near: point)
        let aspectRatio: CGFloat = 4.0 / 3.0
        let pointerOffset: CGFloat = 18
        let availableWidth = max(bounds.width - edgeInset * 2, 320)
        let availableHeight = max(bounds.height - edgeInset * 2, 240)
        let maxFitWidth = min(availableWidth, availableHeight * aspectRatio)
        let maxFitHeight = maxFitWidth / aspectRatio

        let clampedIndex = MarkdownRenderer.clampedWidthTierIndex(widthTierIndex)
        let requestedWidth = CGFloat(MarkdownRenderer.widthTiers[clampedIndex])
        let requestedHeight = requestedWidth / aspectRatio
        let width = min(requestedWidth, maxFitWidth)
        let height = min(requestedHeight, maxFitHeight)
        let preferred = NSSize(width: width, height: height)

        var origin = NSPoint(x: point.x + pointerOffset, y: point.y - preferred.height - pointerOffset)
        let minX = bounds.minX + edgeInset
        let maxX = bounds.maxX - preferred.width - edgeInset
        let minY = bounds.minY + edgeInset
        let maxY = bounds.maxY - preferred.height - edgeInset

        if origin.x > maxX { origin.x = point.x - preferred.width - pointerOffset }
        if origin.x < minX { origin.x = minX }
        if origin.x > maxX { origin.x = maxX }

        if origin.y < minY { origin.y = point.y + pointerOffset }
        if origin.y > maxY { origin.y = maxY }
        if origin.y < minY { origin.y = minY }

        return NSRect(origin: origin, size: preferred)
    }

    /// Computes a cascaded peer window frame (+28, -28 in AppKit coordinates, then reflections
    /// and inset grid scan) ensuring distinct reachable title strips without ever moving `sourceFrame`.
    static func cascadePeerFrame(
        from sourceFrame: NSRect,
        existingFrames: [NSRect],
        visibleBounds: NSRect? = nil
    ) -> NSRect {
        let bounds = visibleBounds ?? visibleFrameForPanel(intersecting: sourceFrame)
        let inset = bounds.insetBy(dx: edgeInset, dy: edgeInset)
        let usableWidth = max(inset.width, 320)
        let usableHeight = max(inset.height, 240)

        var size = NSSize(
            width: min(sourceFrame.width, usableWidth),
            height: min(sourceFrame.height, usableHeight)
        )
        // If full-size source would force identical origin, shrink slightly to guarantee a 28pt title offset.
        if abs(usableWidth - size.width) < cascadeStep && abs(usableHeight - size.height) < cascadeStep {
            size.width = max(320, usableWidth - cascadeStep)
            size.height = max(240, usableHeight - cascadeStep)
        }

        let allExisting = existingFrames.isEmpty ? [sourceFrame] : existingFrames
        let offsets: [(CGFloat, CGFloat)] = [
            (cascadeStep, -cascadeStep),
            (-cascadeStep, -cascadeStep),
            (cascadeStep, cascadeStep),
            (-cascadeStep, cascadeStep),
            (cascadeStep * 2, -cascadeStep * 2),
            (-cascadeStep * 2, -cascadeStep * 2),
            (cascadeStep * 3, -cascadeStep * 3),
        ]

        var candidates: [NSRect] = offsets.map { dx, dy in
            clampedRect(
                NSRect(x: sourceFrame.origin.x + dx, y: sourceFrame.origin.y + dy, width: size.width, height: size.height),
                within: inset
            )
        }

        // Grid scan fallback in inset area.
        var stepIdx = 0
        while stepIdx < 8 {
            let x = inset.minX + CGFloat(stepIdx) * cascadeStep
            let y = inset.maxY - size.height - CGFloat(stepIdx) * cascadeStep
            candidates.append(clampedRect(NSRect(x: x, y: y, width: size.width, height: size.height), within: inset))
            stepIdx += 1
        }

        for candidate in candidates {
            if hasDistinctTitleStrip(candidate, against: allExisting) {
                return candidate
            }
        }

        // Maximize minimum distance from existing origins if tight.
        return candidates.max { lhs, rhs in
            minOriginDistance(lhs, to: allExisting) < minOriginDistance(rhs, to: allExisting)
        } ?? clampedRect(sourceFrame.offsetBy(dx: cascadeStep, dy: -cascadeStep), within: inset)
    }

    static func scaledFrame(_ frame: NSRect, scale: CGFloat, yOffset: CGFloat) -> NSRect {
        let scaledSize = NSSize(width: frame.width * scale, height: frame.height * scale)
        let originX = frame.midX - scaledSize.width / 2
        let originY = frame.midY - scaledSize.height / 2 + yOffset
        return NSRect(origin: NSPoint(x: originX, y: originY), size: scaledSize)
    }

    private static func clampedRect(_ rect: NSRect, within inset: NSRect) -> NSRect {
        let minX = inset.minX
        let maxX = max(minX, inset.maxX - rect.width)
        let minY = inset.minY
        let maxY = max(minY, inset.maxY - rect.height)
        return NSRect(
            x: min(max(rect.origin.x, minX), maxX),
            y: min(max(rect.origin.y, minY), maxY),
            width: rect.width,
            height: rect.height
        )
    }

    private static func hasDistinctTitleStrip(_ candidate: NSRect, against existing: [NSRect]) -> Bool {
        for frame in existing {
            let dx = abs(candidate.origin.x - frame.origin.x)
            let dy = abs(candidate.maxY - frame.maxY)
            if dx < 16 && dy < 16 {
                return false
            }
        }
        return true
    }

    private static func minOriginDistance(_ candidate: NSRect, to existing: [NSRect]) -> CGFloat {
        existing.map { hypot(candidate.origin.x - $0.origin.x, candidate.maxY - $0.maxY) }.min() ?? .greatestFiniteMagnitude
    }
}
