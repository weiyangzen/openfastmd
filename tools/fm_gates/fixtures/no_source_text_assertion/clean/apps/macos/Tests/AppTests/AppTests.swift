import Testing
@testable import App
func load() throws -> String { try String(contentsOfFile: "Tests/Fixtures/Markdown/basic.md", encoding: .utf8) }
