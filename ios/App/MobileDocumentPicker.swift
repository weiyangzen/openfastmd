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

@available(iOS 15.0, *)
struct MobileFolderPicker: UIViewControllerRepresentable {
    let onPickFolder: (URL) -> Void
    let onCancel: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onPickFolder: onPickFolder, onCancel: onCancel)
    }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
        picker.allowsMultipleSelection = false
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        private let onPickFolder: (URL) -> Void
        private let onCancel: () -> Void

        init(onPickFolder: @escaping (URL) -> Void, onCancel: @escaping () -> Void) {
            self.onPickFolder = onPickFolder
            self.onCancel = onCancel
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            guard let folderURL = urls.first else {
                onCancel()
                return
            }
            onPickFolder(folderURL)
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            onCancel()
        }
    }
}

@available(iOS 15.0, *)
struct MobileExportCopyPicker: UIViewControllerRepresentable {
    let tempFile: IOSSaveCopyTempFile
    let onComplete: (Bool) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(tempFile: tempFile, onComplete: onComplete)
    }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forExporting: [tempFile.fileURL], asCopy: true)
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        private let tempFile: IOSSaveCopyTempFile
        private let onComplete: (Bool) -> Void

        init(tempFile: IOSSaveCopyTempFile, onComplete: @escaping (Bool) -> Void) {
            self.tempFile = tempFile
            self.onComplete = onComplete
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            tempFile.cleanup()
            onComplete(!urls.isEmpty)
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            tempFile.cleanup()
            onComplete(false)
        }
    }
}

@available(iOS 15.0, *)
struct MobileShareCopySheet: UIViewControllerRepresentable {
    let tempFile: IOSSaveCopyTempFile
    let onComplete: (Bool) -> Void

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: [tempFile.fileURL], applicationActivities: nil)
        controller.completionWithItemsHandler = { _, completed, _, _ in
            tempFile.cleanup()
            onComplete(completed)
        }
        return controller
    }

    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}
