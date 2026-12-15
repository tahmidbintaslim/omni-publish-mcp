import Foundation
import AppKit
import Security

// Only these fixed operations may use the credential. The token never leaves this process.
typealias Object = [String: Any]
let identity = "query Identity { account { id organizations { id } } }"
let channels = "query Channels($org:OrganizationId!){ channels(input:{organizationId:$org}) {id name service isDisconnected isLocked organizationId} }"
let readPost = "query ReadDraft($id:PostId!){ post(input:{id:$id}) { id status dueAt text channel { id } } }"
let create = "mutation CreateDraft($channel:ChannelId!,$text:String!){ createPost(input:{channelId:$channel,text:$text,saveToDraft:true,schedulingType:automatic,mode:addToQueue}) { __typename ... on PostActionSuccess { post { id status dueAt text channel { id } } } } }"
let edit = "mutation EditDraft($id:PostId!,$text:String!){ editPost(input:{id:$id,text:$text,saveToDraft:true}) { __typename ... on PostActionSuccess { post { id status dueAt text channel { id } } } } }"

func ensure(_ ok: Bool, _ code: Int32 = 1) {
    if !ok { exit(code) }
}
func emit(_ object: Object) -> Never {
    guard let data = try? JSONSerialization.data(withJSONObject: object) else { exit(1) }
    FileHandle.standardOutput.write(data)
    exit(0)
}
final class API: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    var result: Data?
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
    func call(_ key: String, _ document: String, _ variables: Object = [:]) -> Object {
        var request = URLRequest(url: URL(string:"https://api.buffer.com")!, timeoutInterval:25)
        request.httpMethod = "POST"
        request.setValue("Bearer " + key, forHTTPHeaderField:"Authorization")
        request.setValue("application/json", forHTTPHeaderField:"Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject:["query":document,"variables":variables])
        let session = URLSession(configuration:.ephemeral, delegate:self, delegateQueue:nil)
        defer { session.invalidateAndCancel() }
        let done = DispatchSemaphore(value:0)
        session.dataTask(with:request) { data, response, _ in
            defer { done.signal() }
            if (response as? HTTPURLResponse)?.statusCode == 200 { self.result = data }
        }.resume()
        guard done.wait(timeout:.now()+30) == .success, let bytes = result,
              let json = try? JSONSerialization.jsonObject(with:bytes) as? Object,
              json["errors"] == nil, let data = json["data"] as? Object,
              !String(decoding:bytes,as:UTF8.self).contains(key) else { exit(3) }
        return data
    }
}

let args = CommandLine.arguments
ensure(args.count == 3)
let op = args[1], account = args[2]
var query: Object = [
    kSecClass as String:kSecClassGenericPassword,
    kSecAttrService as String:"space.tahmid.omni-publish.buffer",
    kSecAttrSynchronizable as String:false,
    kSecAttrAccount as String:account
]
if op == "login" {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    app.activate(ignoringOtherApps:true)
    let dialog = NSAlert()
    dialog.messageText = "Connect Buffer for drafts"
    dialog.informativeText = "Enter a Buffer personal API key. Omni Publish verifies the account and stores the key in macOS Keychain. No scheduling or publishing."
    let field = NSSecureTextField(frame:NSRect(x:0,y:0,width:420,height:26))
    dialog.accessoryView = field
    dialog.window.initialFirstResponder = field
    dialog.addButton(withTitle:"Cancel")
    dialog.addButton(withTitle:"Save key")
    ensure(dialog.runModal() == .alertSecondButtonReturn,2)
    let key = field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
    ensure(!key.isEmpty)
    guard let profile = API().call(key,identity)["account"] as? Object,
          let id = profile["id"] as? String, account == "discover" || account == id else { exit(4) }
    query[kSecAttrAccount as String] = id
    let attr = [kSecValueData as String:Data(key.utf8)]
    let status = SecItemAdd(query.merging(attr) { _,new in new } as CFDictionary,nil)
    if status == errSecDuplicateItem {
        let confirm = NSAlert()
        confirm.messageText = "Replace your saved Buffer key?"
        confirm.addButton(withTitle:"Cancel")
        confirm.addButton(withTitle:"Replace")
        ensure(confirm.runModal() == .alertSecondButtonReturn,2)
        ensure(SecItemUpdate(query as CFDictionary,attr as CFDictionary) == errSecSuccess)
    } else { ensure(status == errSecSuccess) }
    emit(profile)
}
ensure(["identity","channels","read","create","edit"].contains(op))
query[kSecReturnData as String] = true
var item: CFTypeRef?
guard SecItemCopyMatching(query as CFDictionary,&item) == errSecSuccess, let bytes = item as? Data,
      let key = String(data:bytes,encoding:.utf8) else { exit(5) }
guard let input = try? JSONSerialization.jsonObject(with:FileHandle.standardInput.readDataToEndOfFile()) as? Object else { exit(1) }
if op == "identity" { emit(API().call(key,identity)) }
if op == "channels", let org = input["org"] as? String { emit(API().call(key,channels,["org":org])) }
if op == "read", let id = input["id"] as? String { emit(API().call(key,readPost,["id":id])) }
guard let text = input["text"] as? String, !text.isEmpty, let channel = input["channel"] as? String else { exit(1) }
if op == "create" { emit(API().call(key,create,["channel":channel,"text":text])) }
if op == "edit", let id = input["id"] as? String {
    guard let prior = API().call(key,readPost,["id":id])["post"] as? Object,
          prior["status"] as? String == "draft", prior["dueAt"] is NSNull,
          (prior["channel"] as? Object)?["id"] as? String == channel,
          let original = input["original"] as? String, prior["text"] as? String == original else { exit(6) }
    emit(API().call(key,edit,["id":id,"text":text]))
}
exit(1)
