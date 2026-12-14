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
