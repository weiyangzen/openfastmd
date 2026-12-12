import AppKit

final class PreviewPanelWindow: NSPanel {
    var shouldStartTopChromeDrag: ((NSEvent) -> Bool)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown, shouldStartTopChromeDrag?(event) == true {
            performDrag(with: event)
            return
        }
        super.sendEvent(event)
    }
}

enum PreviewPanelPlacement {
    static func visibleFrameForPanel(near point: NSPoint) -> NSRect {
        let allScreens = NSScreen.screens
        let screen = allScreens.first(where: { NSMouseInRect(point, $0.frame, false) }) ?? NSScreen.main
        return screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    }

    static func bestFitWidthTierIndex(near point: NSPoint) -> Int {
        let visibleFrame = visibleFrameForPanel(near: point)
        let aspectRatio: CGFloat = 4.0 / 3.0
        let edgeInset: CGFloat = 12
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
        let edgeInset: CGFloat = 12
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

    static func offsetPinnedLinkFrame(from sourceFrame: NSRect?) -> NSRect? {
        guard let sourceFrame else { return nil }
        let screens = NSScreen.screens
        let containingScreen = screens.first(where: { $0.visibleFrame.intersects(sourceFrame) }) ?? NSScreen.main
        let visibleFrame = containingScreen?.visibleFrame
            ?? NSScreen.main?.visibleFrame
            ?? NSRect(x: 0, y: 0, width: 1440, height: 900)

        var offsetFrame = sourceFrame.offsetBy(dx: 28, dy: -28)
        offsetFrame.origin.x = min(max(offsetFrame.origin.x, visibleFrame.minX + 12), visibleFrame.maxX - offsetFrame.width - 12)
        offsetFrame.origin.y = min(max(offsetFrame.origin.y, visibleFrame.minY + 12), visibleFrame.maxY - offsetFrame.height - 12)
        return offsetFrame
    }

    static func scaledFrame(_ frame: NSRect, scale: CGFloat, yOffset: CGFloat) -> NSRect {
        let scaledSize = NSSize(width: frame.width * scale, height: frame.height * scale)
        let originX = frame.midX - scaledSize.width / 2
        let originY = frame.midY - scaledSize.height / 2 + yOffset
        return NSRect(origin: NSPoint(x: originX, y: originY), size: scaledSize)
    }
}
