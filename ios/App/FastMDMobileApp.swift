import SwiftUI
import UIKit

@main
@available(iOS 15.0, *)
struct FastMDMobileApp: App {
    var body: some Scene {
        WindowGroup {
            MobileReaderSceneRootView()
        }
    }
}

/// Each WindowGroup scene owns an isolated MobileReaderStore, DocumentNavStack,
/// 8-version / 16 MiB LRU cache, and balanced security-scoped folder grants.
@available(iOS 15.0, *)
private struct MobileReaderSceneRootView: View {
    @StateObject private var store = MobileReaderStore()

    var body: some View {
        MobileReaderHostView(store: store)
            .onAppear {
                store.handleLaunchArgumentsIfNeeded()
            }
            .onOpenURL { url in
                store.handleIncomingURL(url)
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)) { _ in
                store.handleMemoryWarning()
            }
    }
}
