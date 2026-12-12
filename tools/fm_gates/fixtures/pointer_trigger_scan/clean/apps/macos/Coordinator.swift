import AppKit
final class Coordinator {
    func open(url: URL) {
        previewPanel.showMarkdown(fileURL: url, near: NSEvent.mouseLocation)
    }
    func outside() -> Bool { !panel.frame.contains(NSEvent.mouseLocation) }
}
