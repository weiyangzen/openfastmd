import FastMDMobileCore
import SwiftUI

@available(iOS 15.0, *)
struct MobileDiagramCardView: View {
    @ObservedObject var store: MobileReaderStore
    let fence: ExtractedDiagramFence

    var body: some View {
        let session = store.session(for: fence.index)
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(fence.lang.rawValue.uppercased())
                    .font(.caption.monospaced().weight(.semibold))
                Spacer()
                Button(session.dualViewMode == .graph ? "Matrix" : "Graph") {
                    store.toggleDualView(for: fence.index)
                }
                .font(.caption)
                .buttonStyle(.bordered)
                .tint(.primary)

                Button {
                    store.editingDiagram = InspectedDiagramSelection(fence: fence)
                } label: {
                    Image(systemName: "pencil")
                }
                .accessibilityLabel("Edit Diagram Source")
                .accessibilityIdentifier("fastmd.diagram.edit.\(fence.index)")

                Button {
                    store.inspectedDiagram = InspectedDiagramSelection(fence: fence)
                } label: {
                    Image(systemName: "arrow.up.left.and.arrow.down.right")
                }
                .accessibilityLabel("Inspect Diagram")
            }

            MobileDiagramWebView(
                fence: fence,
                dualViewMode: session.dualViewMode,
                collapsedNodeIDs: session.collapsedNodeIDs,
                zoomScale: session.zoomScale
            ) { updated in
                store.updateDiagramSession(updated, for: fence.index)
            }
            .frame(height: 220)
            .cornerRadius(6)
            .overlay(
                RoundedRectangle(cornerRadius: 6)
                    .stroke(Color(.separator), lineWidth: 1)
            )
            .accessibilityIdentifier("fastmd.diagram.\(fence.index)")
            .onTapGesture(count: 2) {
                store.editingDiagram = InspectedDiagramSelection(fence: fence)
            }
        }
        .padding(10)
        .background(Color(.secondarySystemBackground))
        .cornerRadius(8)
    }
}

@available(iOS 15.0, *)
struct MobileDiagramInspectorSheet: View {
    @ObservedObject var store: MobileReaderStore
    let fence: ExtractedDiagramFence

    var body: some View {
        let session = store.session(for: fence.index)
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Text(fence.lang.rawValue.capitalized)
                    .font(.headline)
                Spacer()
                Button("-") {
                    store.adjustZoom(for: fence.index, scale: session.zoomScale - 0.25)
                }
                .buttonStyle(.bordered)
                .tint(.primary)

                Text(String(format: "%.2fx", session.zoomScale))
                    .font(.caption.monospaced())

                Button("+") {
                    store.adjustZoom(for: fence.index, scale: session.zoomScale + 0.25)
                }
                .buttonStyle(.bordered)
                .tint(.primary)

                Button(session.dualViewMode == .graph ? "Matrix" : "Graph") {
                    store.toggleDualView(for: fence.index)
                }
                .buttonStyle(.bordered)
                .tint(.primary)

                Button("Done") {
                    store.inspectedDiagram = nil
                }
            }
            .padding(14)

            Divider()

            MobileDiagramWebView(
                fence: fence,
                dualViewMode: session.dualViewMode,
                collapsedNodeIDs: session.collapsedNodeIDs,
                zoomScale: session.zoomScale
            ) { updated in
                store.updateDiagramSession(updated, for: fence.index)
            }
        }
    }
}

@available(iOS 15.0, *)
struct MobileDiagramSourceEditorSheet: View {
    @ObservedObject var store: MobileReaderStore
    let fence: ExtractedDiagramFence
    @State private var draft: String

    init(store: MobileReaderStore, fence: ExtractedDiagramFence) {
        self.store = store
        self.fence = fence
        self._draft = State(initialValue: fence.source)
    }

    var body: some View {
        NavigationView {
            TextEditor(text: $draft)
                .font(.system(.body, design: .monospaced))
                .disableAutocorrection(true)
                .textInputAutocapitalization(.never)
                .padding(12)
                .navigationTitle("Edit \(fence.lang.rawValue.capitalized)")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") {
                            store.editingDiagram = nil
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") {
                            store.commitDiagramSourceEdit(for: fence, updatedSource: draft)
                        }
                    }
                }
        }
    }
}
