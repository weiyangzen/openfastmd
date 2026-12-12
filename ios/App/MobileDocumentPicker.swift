import FastMDMobileCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

@available(iOS 15.0, *)
struct MobileDocumentPicker: UIViewControllerRepresentable {
    let onPickURL: (URL) -> Void
    let onCancel: () -> Void

    static var supportedContentTypes: [UTType] {
        var candidates: [UTType] = []
        if let markdown = UTType("net.daringfireball.markdown") {
            candidates.append(markdown)
        }
        if let publicMarkdown = UTType("public.markdown") {
            candidates.append(publicMarkdown)
        }
        if let mdExtension = UTType(filenameExtension: "md") {
            candidates.append(mdExtension)
        }
        candidates.append(.plainText)
        candidates.append(.text)

        var seen = Set<UTType>()
        return candidates.filter { seen.insert($0).inserted }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(onPickURL: onPickURL, onCancel: onCancel)
    }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let config = IOSDocumentPickerConfiguration(
            allowedContentTypes: Self.supportedContentTypes,
            allowsMultipleSelection: false
        )
        let picker = config.makeDocumentPicker()
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        private let onPickURL: (URL) -> Void
        private let onCancel: () -> Void

        init(onPickURL: @escaping (URL) -> Void, onCancel: @escaping () -> Void) {
            self.onPickURL = onPickURL
            self.onCancel = onCancel
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            guard let url = urls.first else {
                onCancel()
                return
            }
            onPickURL(url)
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            onCancel()
        }
    }
}
