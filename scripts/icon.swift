// Sync the approved Figma export (Draft Studio 06, Omni instance 61:7).
// Run from the repository root after exporting .claude-plugin/icon.png.
import Foundation

let source = URL(fileURLWithPath: ".claude-plugin/icon.png")
let copy = URL(fileURLWithPath: "directory/skills-only/.claude-plugin/icon.png")
let icon = try Data(contentsOf: source)
try icon.write(to: copy, options: .atomic)
