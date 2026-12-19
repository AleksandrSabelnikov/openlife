import AppKit
import LocalAuthentication

// The service owns this process. No password, token or biometric sample crosses the webview.
if CommandLine.arguments.last == "watch" {
    let parent = getppid()
    func locked(_ notification: Notification) {
        FileHandle.standardOutput.write(Data("locked\n".utf8))
    }
    let center = DistributedNotificationCenter.default()
    _ = center.addObserver(forName: Notification.Name("com.apple.screenIsLocked"),
                                    object: nil, queue: .main, using: locked)
    let workspace = NSWorkspace.shared.notificationCenter
    _ = workspace.addObserver(forName: NSWorkspace.sessionDidResignActiveNotification,
                                        object: nil, queue: .main, using: locked)
    _ = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in
        if getppid() != parent || parent == 1 { exit(0) }
    }
    RunLoop.main.run()
    exit(1)
}

let context = LAContext()
context.localizedFallbackTitle = ""
let policy = LAPolicy.deviceOwnerAuthenticationWithBiometrics
guard context.canEvaluatePolicy(policy, error: nil), context.biometryType == .touchID else { exit(1) }
if CommandLine.arguments.last == "available" {
    print("available")
    exit(0)
}
guard CommandLine.arguments.last == "verify" else { exit(1) }
context.evaluatePolicy(policy, localizedReason: "Подтвердите доступ к OpenLife") { success, _ in
    guard success else { exit(1) }
    let data: Data?
    if #available(macOS 15, *) {
        data = context.domainState.biometry.stateHash
    } else {
        data = context.evaluatedPolicyDomainState
    }
    guard let state = data, !state.isEmpty else { exit(1) }
    print(state.base64EncodedString())
    exit(0)
}
dispatchMain()
