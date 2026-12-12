import Darwin
import Foundation

struct TriggerMutexStatus: Equatable, Sendable {
    let mutexName: String
    let acquired: Bool
    let holderPid: Int32?
    let holderBundleId: String?
    let holderProductName: String?
}

/// Cross-edition trigger mutex (`fastmd.trigger.v1`) ensuring at most one running edition
/// installs the Finder Space key listener on the host.
final class TriggerMutexManager: @unchecked Sendable {
    static let sharedMutexName = "fastmd.trigger.v1"

    static let shared = TriggerMutexManager()

    private let runtimeDirectory: URL
    private let mutexName: String
    private let bundleIdentifier: String
    private let productName: String
    private let lock = NSLock()
    private var lockFileDescriptor: Int32 = -1
    private var lastStatus: TriggerMutexStatus

    init(
        runtimeDirectory: URL = TriggerMutexManager.defaultRuntimeDirectory(),
        mutexName: String = TriggerMutexManager.sharedMutexName,
        bundleIdentifier: String = Bundle.main.bundleIdentifier ?? ProcessInfo.processInfo.processName,
        productName: String = RuntimeLogger.productName
    ) {
        self.runtimeDirectory = runtimeDirectory
        self.mutexName = mutexName
        self.bundleIdentifier = bundleIdentifier
        self.productName = productName
        self.lastStatus = TriggerMutexStatus(
            mutexName: mutexName,
            acquired: false,
            holderPid: nil,
            holderBundleId: nil,
            holderProductName: nil
        )
    }

    deinit {
        release()
    }

    static func defaultRuntimeDirectory() -> URL {
        if let custom = ProcessInfo.processInfo.environment["FASTMD_RUNTIME_DIR"],
           !custom.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return URL(fileURLWithPath: custom, isDirectory: true)
        }
        return FileManager.default.temporaryDirectory
            .appendingPathComponent("fastmd-runtime", isDirectory: true)
    }

    private var lockFileURL: URL {
        let sanitized = mutexName.map { ch -> Character in
            (ch.isASCII && (ch.isLetter || ch.isNumber)) || ch == "." || ch == "_" || ch == "-" ? ch : "_"
        }
        return runtimeDirectory.appendingPathComponent("\(String(sanitized)).lock", isDirectory: false)
    }

    @discardableResult
    func acquireIfAvailable() -> TriggerMutexStatus {
        lock.lock()
        defer { lock.unlock() }

        if lockFileDescriptor >= 0 {
            return lastStatus
        }

        try? FileManager.default.createDirectory(at: runtimeDirectory, withIntermediateDirectories: true)
        let path = lockFileURL.path
        let fd = open(path, O_CREAT | O_RDWR, 0o644)
        guard fd >= 0 else {
            lastStatus = TriggerMutexStatus(
                mutexName: mutexName,
                acquired: false,
                holderPid: nil,
                holderBundleId: nil,
                holderProductName: nil
            )
            return lastStatus
        }

        if flock(fd, LOCK_EX | LOCK_NB) != 0 {
            let meta = readLockMetadata(at: path)
            close(fd)
            lastStatus = TriggerMutexStatus(
                mutexName: mutexName,
                acquired: false,
                holderPid: meta.pid,
                holderBundleId: meta.bundleId,
                holderProductName: meta.productName
            )
            return lastStatus
        }

        let existing = readLockMetadata(at: path)
        let currentPid = getpid()
        if let otherPid = existing.pid,
           otherPid > 0,
           otherPid != currentPid,
           kill(otherPid, 0) == 0 {
            flock(fd, LOCK_UN)
            close(fd)
            lastStatus = TriggerMutexStatus(
                mutexName: mutexName,
                acquired: false,
                holderPid: otherPid,
                holderBundleId: existing.bundleId,
                holderProductName: existing.productName
            )
            return lastStatus
        }

        let content = "pid=\(currentPid)\nbundleId=\(bundleIdentifier)\nproductName=\(productName)\n"
        ftruncate(fd, 0)
        lseek(fd, 0, SEEK_SET)
        let bytes = Array(content.utf8)
        bytes.withUnsafeBytes { ptr in
            if let base = ptr.baseAddress {
                _ = Darwin.write(fd, base, bytes.count)
            }
        }
        fsync(fd)

        lockFileDescriptor = fd
        lastStatus = TriggerMutexStatus(
            mutexName: mutexName,
            acquired: true,
            holderPid: currentPid,
            holderBundleId: bundleIdentifier,
            holderProductName: productName
        )
        return lastStatus
    }

    func currentStatus() -> TriggerMutexStatus {
        lock.lock()
        defer { lock.unlock() }
        if lockFileDescriptor >= 0 {
            return lastStatus
        }
        let existing = readLockMetadata(at: lockFileURL.path)
        if let otherPid = existing.pid, otherPid > 0, kill(otherPid, 0) == 0 {
            return TriggerMutexStatus(
                mutexName: mutexName,
                acquired: false,
                holderPid: otherPid,
                holderBundleId: existing.bundleId,
                holderProductName: existing.productName
            )
        }
        return lastStatus
    }

    func release() {
        lock.lock()
        defer { lock.unlock() }
        if lockFileDescriptor >= 0 {
            let path = lockFileURL.path
            flock(lockFileDescriptor, LOCK_UN)
            close(lockFileDescriptor)
            lockFileDescriptor = -1
            unlink(path)
        }
        lastStatus = TriggerMutexStatus(
            mutexName: mutexName,
            acquired: false,
            holderPid: nil,
            holderBundleId: nil,
            holderProductName: nil
        )
    }

    private func readLockMetadata(at path: String) -> (pid: Int32?, bundleId: String?, productName: String?) {
        guard let text = try? String(contentsOfFile: path, encoding: .utf8) else {
            return (nil, nil, nil)
        }
        var pid: Int32?
        var bundleId: String?
        var productName: String?
        for line in text.split(separator: "\n") {
            let parts = line.split(separator: "=", maxSplits: 1).map(String.init)
            guard parts.count == 2 else { continue }
            switch parts[0] {
            case "pid": pid = Int32(parts[1].trimmingCharacters(in: .whitespaces))
            case "bundleId": bundleId = parts[1].trimmingCharacters(in: .whitespaces)
            case "productName": productName = parts[1].trimmingCharacters(in: .whitespaces)
            default: break
            }
        }
        return (pid, bundleId, productName)
    }
}
