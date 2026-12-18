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
    static let edgeInset: CGFloat = 20
    static let cascadeStep: CGFloat = 28
    static let titleStripHeight: CGFloat = 44
    /// Comfortable reading height ratio on the active monitor's visible work area.
    static let readingHeightRatio: CGFloat = 0.82
    /// Minimum comfortable reading height (when the screen allows).
    static let minReadingHeight: CGFloat = 560
    /// Optical vertical placement bias in AppKit bottom-up coordinates (0.54 = ~46% from top).
    static let opticalVerticalBias: CGFloat = 0.54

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

    static func bestFitWidthTierIndex(in visibleFrame: NSRect) -> Int {
        let availableWidth = max(visibleFrame.width - edgeInset * 2, 320)
        // Prefer an uncrowded reading column (~72% of monitor width, at least 960pt when space permits).
        let comfortableMaxWidth = min(availableWidth, max(960, visibleFrame.width * 0.72))

        for index in MarkdownRenderer.widthTiers.indices.reversed() {
            let candidateWidth = CGFloat(MarkdownRenderer.widthTiers[index])
            if candidateWidth <= comfortableMaxWidth {
                return index
            }
        }
        return 0
    }

    static func bestFitWidthTierIndex(near point: NSPoint) -> Int {
        bestFitWidthTierIndex(in: visibleFrameForPanel(near: point))
    }

    static func comfortableReadingHeight(in visibleBounds: NSRect) -> CGFloat {
        let availableHeight = max(visibleBounds.height - edgeInset * 2, 320)
        let targetHeight = (visibleBounds.height * readingHeightRatio).rounded()
        let floorHeight = min(minReadingHeight, availableHeight)
        return min(availableHeight, max(floorHeight, targetHeight))
    }

    static func frameForPanel(in bounds: NSRect, widthTierIndex: Int) -> NSRect {
        let availableWidth = max(bounds.width - edgeInset * 2, 320)
        let availableHeight = max(bounds.height - edgeInset * 2, 320)

        let clampedIndex = MarkdownRenderer.clampedWidthTierIndex(widthTierIndex)
        let requestedWidth = CGFloat(MarkdownRenderer.widthTiers[clampedIndex])
        let width = min(requestedWidth, availableWidth)
        let height = comfortableReadingHeight(in: bounds)

        let inset = NSRect(
            x: bounds.minX + edgeInset,
            y: bounds.minY + edgeInset,
            width: availableWidth,
            height: availableHeight
        )
        let originX = inset.midX - width / 2
        let originY = inset.minY + (inset.height - height) * opticalVerticalBias
        return clampedRect(
            NSRect(x: originX.rounded(), y: originY.rounded(), width: width, height: height),
            within: inset
        )
    }

    static func frameForPanel(near point: NSPoint, widthTierIndex: Int) -> NSRect {
        frameForPanel(in: visibleFrameForPanel(near: point), widthTierIndex: widthTierIndex)
    }

    /// Resizes a visible panel to the requested width tier in place around its current midpoint,
    /// preserving its comfortable reading height and clamping cleanly inside the active monitor's inset.
    static func frameResizingAround(
        _ currentFrame: NSRect,
        widthTierIndex: Int,
        visibleBounds: NSRect? = nil
    ) -> NSRect {
        let bounds = visibleBounds ?? visibleFrameForPanel(intersecting: currentFrame)
        let availableWidth = max(bounds.width - edgeInset * 2, 320)
        let availableHeight = max(bounds.height - edgeInset * 2, 320)
        let inset = NSRect(
            x: bounds.minX + edgeInset,
            y: bounds.minY + edgeInset,
            width: availableWidth,
            height: availableHeight
        )

        let clampedIndex = MarkdownRenderer.clampedWidthTierIndex(widthTierIndex)
        let width = min(CGFloat(MarkdownRenderer.widthTiers[clampedIndex]), availableWidth)
        let baseHeight = currentFrame.height > 0 ? currentFrame.height : comfortableReadingHeight(in: bounds)
        let height = min(availableHeight, max(min(minReadingHeight, availableHeight), baseHeight))
        let originX = (currentFrame.midX - width / 2).rounded()
        let originY = (currentFrame.midY - height / 2).rounded()
        return clampedRect(NSRect(x: originX, y: originY, width: width, height: height), within: inset)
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
