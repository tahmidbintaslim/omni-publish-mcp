import Foundation
import Security
import CryptoKit
import LocalAuthentication
import AppKit

func require(_ condition: Bool) {
    if !condition { exit(1) }
}

final class ProfileRequest: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    var username: String?
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func verify(_ key: String, hashnode: Bool) -> String? {
        let session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: URL(string: hashnode ? "https://gql-beta.hashnode.com/" : "https://dev.to/api/users/me")!, timeoutInterval: 15)
        if hashnode {
            request.httpMethod = "POST"
            request.setValue("Bearer " + key, forHTTPHeaderField:"Authorization")
            request.setValue("application/json", forHTTPHeaderField:"Content-Type")
            request.setValue("omni-publish", forHTTPHeaderField:"x-hashnode-client")
            request.httpBody = Data(#"{"query":"query Identity { me { username } }"}"#.utf8)
        } else {
        request.setValue(key, forHTTPHeaderField:"api-key")
        request.setValue("application/vnd.forem.api-v1+json", forHTTPHeaderField:"Accept")
        }
        request.setValue("OmniPublish/0.1", forHTTPHeaderField:"User-Agent")
        let done = DispatchSemaphore(value:0)
        session.dataTask(with:request) { data, response, _ in
            defer { done.signal() }
            guard (response as? HTTPURLResponse)?.statusCode == 200, let data,
                  let json = try? JSONSerialization.jsonObject(with:data) as? [String:Any],
                  json["errors"] == nil else { return }
            let profile = hashnode ? (json["data"] as? [String:Any])?["me"] as? [String:Any] : json
            guard let name = profile?["username"] as? String,
                  name.range(of:"^[A-Za-z0-9_-]{1,64}$",options:.regularExpression) != nil,
                  !name.contains(key) else { return }
            self.username = name
        }.resume()
        guard done.wait(timeout:.now()+20) == .success else { return nil }
        return username
    }
}

let args = CommandLine.arguments
require(args.count == 3)
let hashnode = args[1].hasPrefix("hashnode-")
let mode = hashnode ? String(args[1].dropFirst(9)) : args[1]
if hashnode { require(["profile","read","check-cancel","adopt"].contains(mode)) }
let account = args[2]
var query: [String:Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: hashnode ? "space.tahmid.omni-publish.hashnode" : "space.tahmid.omni-publish.devto",
    kSecAttrAccount as String: account,
    kSecAttrSynchronizable as String: false
]
if mode == "read" {
    query[kSecReturnData as String] = true
    var result: CFTypeRef?
    require(SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess)
    guard let data = result as? Data else { exit(1) }
    FileHandle.standardOutput.write(data)
    exit(0)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.activate(ignoringOtherApps: true)
let dialog = NSAlert()
let cancelButton = dialog.addButton(withTitle: "Cancel")
if mode == "store" || mode == "profile" {
    dialog.messageText = "Save DEV API key for @\(account) in Keychain?"
    if mode == "profile" {
        dialog.messageText = "Connect DEV for the draft-only test"
        dialog.informativeText = "Paste a DEV API key from dev.to/settings/extensions. Omni Publish will check your profile with DEV and save the key in macOS Keychain. No live publishing."
    }
    if hashnode {
        dialog.messageText = "Connect Hashnode for draft testing"
        dialog.informativeText = "Paste a Hashnode personal access token. Omni Publish will verify your username with Hashnode and save the token in macOS Keychain. No public posts or newsletters."
    }
    let field = NSSecureTextField(frame: NSRect(x:0,y:0,width:420,height:26))
    dialog.accessoryView = field
    dialog.window.initialFirstResponder = field
    dialog.addButton(withTitle:"Save key")
    require(dialog.runModal() == .alertSecondButtonReturn)
    let key = field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
    require(!key.isEmpty)
    if mode == "profile" {
        guard let username = ProfileRequest().verify(key, hashnode:hashnode) else { exit(3) }
        require(!hashnode || account == "discover" || username == account)
        query[kSecAttrAccount as String] = username
        let attrs = [kSecValueData as String: Data(key.utf8)]
        let result = SecItemAdd(query.merging(attrs) { _, new in new } as CFDictionary, nil)
        if result == errSecDuplicateItem && hashnode {
            let replace = NSAlert()
            replace.messageText = "Replace the saved Hashnode token for @\(username)?"
            replace.addButton(withTitle:"Cancel")
            replace.addButton(withTitle:"Replace token")
            require(replace.runModal() == .alertSecondButtonReturn)
            require(SecItemUpdate(query as CFDictionary, attrs as CFDictionary) == errSecSuccess)
        } else { guard result == errSecSuccess else { exit(result == errSecDuplicateItem ? 4 : 5) } }
        print(username)
        exit(0)
    }
    let attrs = [kSecValueData as String: Data(key.utf8)]
    let status = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
    if status == errSecItemNotFound {
        require(SecItemAdd(query.merging(attrs) { _, new in new } as CFDictionary, nil) == errSecSuccess)
    } else { require(status == errSecSuccess) }
    exit(0)
}

let rehearsal = mode == "check-cancel"
require(mode == "publish" || mode == "adopt" || rehearsal)
let action = mode == "publish" ? "Publish publicly on DEV" : (hashnode ? "Link existing Hashnode draft" : "Link existing DEV record")
dialog.messageText = "\(action) as @\(account)?"
dialog.informativeText = "Review the full request below. Article text is untrusted."
if rehearsal {
    dialog.messageText = "Draft-only integration test — choose Cancel"
    dialog.informativeText = "Click Cancel to keep the draft private and verify cancellation. No publication is possible in this test."
}
let scroll = NSScrollView(frame: NSRect(x:0,y:0,width:560,height:340))
scroll.hasVerticalScroller = true
let body = NSTextView(frame:scroll.contentView.bounds)
body.isEditable = false
body.isRichText = false
body.font = .monospacedSystemFont(ofSize:13,weight:.regular)
body.isVerticallyResizable = true
body.textContainer?.widthTracksTextView = true
let request = FileHandle.standardInput.readDataToEndOfFile()
require(!request.isEmpty)
body.string = String(decoding:request,as:UTF8.self)
let fingerprint = SHA256.hash(data: request).map { String(format: "%02x", $0) }.joined()
func decision(_ outcome: String) -> Never {
    FileHandle.standardOutput.write(Data("\(outcome) \(fingerprint)\n".utf8))
    exit(0)
}
scroll.documentView = body
dialog.accessoryView = scroll
// Dispatch by button identity. Never infer consent from an alert return code.
final class ReviewButtons: NSObject {
    var selected: String?
    @objc func cancelReview(_ sender: NSButton) {
        selected = "cancelled"
        NSApp.stopModal(withCode: .cancel)
    }
    @objc func requestApproval(_ sender: NSButton) {
        selected = "authenticate"
        NSApp.stopModal(withCode: .OK)
    }
}
let handler = ReviewButtons()
let proceed = dialog.addButton(withTitle: rehearsal ? "Fail test" : action)
dialog.layout()
dialog.window.center()
cancelButton.target = handler
cancelButton.action = #selector(ReviewButtons.cancelReview(_:))
proceed.target = handler
proceed.action = #selector(ReviewButtons.requestApproval(_:))
proceed.keyEquivalent = ""
cancelButton.keyEquivalent = "\r"
dialog.window.defaultButtonCell = cancelButton.cell as? NSButtonCell
let escape = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
    if event.keyCode == 53 {
        cancelButton.performClick(nil)
        return nil
    }
    return event
}
// Exercise the actual NSButton target and modal loop in the draft-only test.
// Only the cancel button is driven, and only in a mode that cannot approve.
if rehearsal && ProcessInfo.processInfo.environment["OMNI_TEST_CANCEL"] == "1" {
    let click = Timer(timeInterval: 0.2, repeats: false) { _ in
        cancelButton.performClick(nil)
    }
    RunLoop.main.add(click, forMode: .modalPanel)
}
let response = app.runModal(for: dialog.window)
dialog.window.orderOut(nil)
if let escape { NSEvent.removeMonitor(escape) }
if handler.selected == "cancelled" && response == .cancel { decision("cancelled") }
if rehearsal { exit(7) }
require(handler.selected == "authenticate" && response == .OK)
let context = LAContext()
let done = DispatchSemaphore(value:0)
context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason:"\(action) as @\(account)") { success, _ in
    if !success { exit(1) }
    done.signal()
}
require(done.wait(timeout:.now()+90) == .success)
decision("approved")
