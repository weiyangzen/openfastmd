import AppKit
final class Poller {
    func start() {
        Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
            let p = NSEvent.mouseLocation
            _ = AXUIElementCopyElementAtPosition(systemWide, Float(p.x), Float(p.y), &element)
        }
        _ = CGWindowListCreateImage(.null, .optionOnScreenOnly, kCGNullWindowID, [])
    }
}
