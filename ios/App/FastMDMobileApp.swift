import SwiftUI

@main
@available(iOS 15.0, *)
struct FastMDMobileApp: App {
    @StateObject private var store = MobileReaderStore()

    var body: some Scene {
        WindowGroup {
            MobileReaderHostView(store: store)
                .onAppear {
                    store.handleLaunchArgumentsIfNeeded()
                }
                .onOpenURL { url in
                    store.handleIncomingURL(url)
                }
        }
    }
}
