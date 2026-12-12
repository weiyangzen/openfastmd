@preconcurrency import ApplicationServices
@preconcurrency import CoreGraphics
import Foundation

enum AccessibilityPermissionManager {
    static func isTrusted() -> Bool {
        AXIsProcessTrusted()
    }

    static func ensureTrusted(prompt: Bool) -> Bool {
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: prompt] as CFDictionary
        return AXIsProcessTrustedWithOptions(options)
    }

    static func ensureInputMonitoring(prompt: Bool) -> Bool {
        if CGPreflightListenEventAccess() {
            return true
        }
        guard prompt else {
            return false
        }
        return CGRequestListenEventAccess()
    }
}
