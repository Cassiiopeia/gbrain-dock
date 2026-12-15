import AppKit

// 감독 프로세스의 표준 입력이 닫히면 메뉴도 함께 종료한다.
final class MenuTarget: NSObject, NSMenuDelegate {
    @objc func choose(_ sender: NSMenuItem) {
        send(sender.representedObject as! String)
    }

    func menuWillOpen(_ menu: NSMenu) { send("menu_opening") }

    private func send(_ action: String) {
        let line = try! JSONSerialization.data(withJSONObject: ["action": action])
        FileHandle.standardOutput.write(line + Data([10]))
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let env = ProcessInfo.processInfo.environment
let labels = try JSONDecoder().decode([String: String].self, from: Data(env["GBRAIN_DOCK_TRAY_LABELS"]!.utf8))
let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
let image = NSImage(data: Data(base64Encoded: env["GBRAIN_DOCK_TEMPLATE"]!)!)!
image.size = NSSize(width: 16, height: 16)
image.isTemplate = true
item.button?.image = image
let target = MenuTarget()
let menu = NSMenu()
menu.delegate = target
for (key, action) in [("open", "open_ui"), ("restart", "restart"), ("autostart", "toggle_autostart"), ("feedback", "feedback"), ("quit", "quit")] {
    let entry = menu.addItem(withTitle: labels[key]!, action: #selector(MenuTarget.choose(_:)), keyEquivalent: "")
    entry.representedObject = action
    entry.target = target
}
item.menu = menu

DispatchQueue.global().async {
    while let line = readLine() {
        guard let state = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
        if state["type"] as? String == "quit" { break }
        DispatchQueue.main.async {
            if let tip = state["tooltip"] as? String { item.button?.toolTip = tip }
            if let enabled = state["autostart"] as? Bool {
                menu.items.first { $0.representedObject as? String == "toggle_autostart" }?.state = enabled ? .on : .off
            }
        }
    }
    DispatchQueue.main.async { app.terminate(nil) }
}
app.run()
