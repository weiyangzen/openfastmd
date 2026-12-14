import Foundation

struct MarkdownInlineRunParser {
    let linkPolicy: MobileLinkPolicy

    func parse(_ text: String) -> [NativeMarkdownInlineRun] {
        var runs: [NativeMarkdownInlineRun] = []
        parse(text, inheritedStyles: [], into: &runs)
        return coalesce(runs)
    }

    private func parse(_ text: String, inheritedStyles: NativeMarkdownInlineStyle, into runs: inout [NativeMarkdownInlineRun]) {
        var index = text.startIndex
        var literal = ""

        func flushLiteral() {
            guard !literal.isEmpty else { return }
            runs.append(NativeMarkdownInlineRun(text: literal, styles: inheritedStyles))
            literal = ""
        }

        while index < text.endIndex {
            if text[index] == "\\" {
                let next = text.index(after: index)
                if next < text.endIndex {
                    literal.append(text[next])
                    index = text.index(after: next)
                } else {
                    literal.append(text[index])
                    index = next
                }
                continue
            }

            if let token = matchedToken(in: text, at: index) {
                flushLiteral()
                switch token.kind {
                case .styled(let style):
                    parse(token.content, inheritedStyles: inheritedStyles.union(style), into: &runs)
                case .link(let destination):
                    parseLinkedText(token.content, destination: destination, inheritedStyles: inheritedStyles, into: &runs)
                case .autolink(let destination):
                    runs.append(NativeMarkdownInlineRun(text: token.content, styles: inheritedStyles, linkDecision: linkPolicy.decision(for: destination)))
                }
                index = token.endIndex
                continue
            }

            literal.append(text[index])
            index = text.index(after: index)
        }
        flushLiteral()
    }

    private func parseLinkedText(_ text: String, destination: String, inheritedStyles: NativeMarkdownInlineStyle, into runs: inout [NativeMarkdownInlineRun]) {
        let decision = classifyInlineLinkDestination(destination)
        let nested = MarkdownInlineRunParser(linkPolicy: linkPolicy).parse(text)
        if nested.isEmpty {
            runs.append(NativeMarkdownInlineRun(text: text, styles: inheritedStyles, linkDecision: decision))
            return
        }
        runs.append(contentsOf: nested.map {
            NativeMarkdownInlineRun(text: $0.text, styles: inheritedStyles.union($0.styles), linkDecision: decision)
        })
    }

    private func classifyInlineLinkDestination(_ destination: String) -> MobileLinkPolicyDecision {
        switch IOSReaderLinkClassifier.classify(destination) {
        case .anchor, .nestedMarkdown:
            return MobileLinkPolicyDecision(kind: .allowed, normalizedURLString: destination)
        case .external(let href):
            return MobileLinkPolicyDecision(kind: .confirm, normalizedURLString: href)
        case .blocked:
            if IOSReaderLinkClassifier.hasCredentialsInURL(destination) {
                return MobileLinkPolicyDecision(kind: .blocked, normalizedURLString: destination, reason: .dangerousScheme)
            }
            return linkPolicy.decision(for: destination)
        }
    }

    private func matchedToken(in text: String, at index: String.Index) -> InlineToken? {
        if let t = markdownLink(in: text, at: index) { return t }
        if let t = autolink(in: text, at: index) { return t }
        if let t = pairedToken(in: text, at: index, delimiter: "`", style: .inlineCode) { return t }
        if let t = htmlStyledToken(in: text, at: index, tag: "mark", style: .highlight) { return t }
        if let t = htmlStyledToken(in: text, at: index, tag: "sub", style: .subscriptText) { return t }
        if let t = htmlStyledToken(in: text, at: index, tag: "sup", style: .superscriptText) { return t }
        if let t = inlineMath(in: text, at: index) { return t }
        if let t = pairedToken(in: text, at: index, delimiter: "***", style: [.bold, .italic]) { return t }
        if let t = pairedToken(in: text, at: index, delimiter: "~~", style: .strikethrough) { return t }
        if let t = pairedToken(in: text, at: index, delimiter: "**", style: .bold) { return t }
        return pairedToken(in: text, at: index, delimiter: "*", style: .italic)
    }

    private func inlineMath(in text: String, at index: String.Index) -> InlineToken? {
        guard text[index] == "$" else { return nil }
        let start = text.index(after: index)
        guard start < text.endIndex, text[start] != "$", let close = text[start...].firstIndex(of: "$"), close > start else { return nil }
        return InlineToken(kind: .styled(.inlineMath), content: String(text[start..<close]), endIndex: text.index(after: close))
    }

    private func pairedToken(in text: String, at index: String.Index, delimiter: String, style: NativeMarkdownInlineStyle) -> InlineToken? {
        guard text[index...].hasPrefix(delimiter) else { return nil }
        let start = text.index(index, offsetBy: delimiter.count)
        guard let close = text[start...].range(of: delimiter) else { return nil }
        return InlineToken(kind: .styled(style), content: String(text[start..<close.lowerBound]), endIndex: close.upperBound)
    }

    private func htmlStyledToken(in text: String, at index: String.Index, tag: String, style: NativeMarkdownInlineStyle) -> InlineToken? {
        guard let open = text[index...].range(of: "<\(tag)>", options: [.caseInsensitive, .anchored]) else { return nil }
        let start = open.upperBound
        guard let close = text[start...].range(of: "</\(tag)>", options: .caseInsensitive) else { return nil }
        return InlineToken(kind: .styled(style), content: String(text[start..<close.lowerBound]), endIndex: close.upperBound)
    }

    private func markdownLink(in text: String, at index: String.Index) -> InlineToken? {
        guard text[index] == "[" else { return nil }
        let labelStart = text.index(after: index)
        guard let labelClose = text[labelStart...].firstIndex(of: "]") else { return nil }
        let destOpen = text.index(after: labelClose)
        guard destOpen < text.endIndex, text[destOpen] == "(" else { return nil }
        let destStart = text.index(after: destOpen)
        guard let destClose = text[destStart...].firstIndex(of: ")") else { return nil }
        let dest = String(text[destStart..<destClose]).trimmingCharacters(in: .whitespacesAndNewlines)
        return InlineToken(kind: .link(destination: dest), content: String(text[labelStart..<labelClose]), endIndex: text.index(after: destClose))
    }

    private func autolink(in text: String, at index: String.Index) -> InlineToken? {
        guard text[index] == "<" else { return nil }
        let start = text.index(after: index)
        guard let close = text[start...].firstIndex(of: ">") else { return nil }
        let content = String(text[start..<close])
        let destination: String
        if content.contains("://") {
            destination = content
        } else if content.contains("@"), !content.contains(" ") {
            destination = "mailto:\(content)"
        } else {
            return nil
        }
        return InlineToken(kind: .autolink(destination: destination), content: content, endIndex: text.index(after: close))
    }

    private func coalesce(_ runs: [NativeMarkdownInlineRun]) -> [NativeMarkdownInlineRun] {
        var out: [NativeMarkdownInlineRun] = []
        for run in runs where !run.text.isEmpty {
            if let last = out.last, last.styles == run.styles, last.linkDecision == run.linkDecision {
                out[out.count - 1] = NativeMarkdownInlineRun(text: last.text + run.text, styles: last.styles, linkDecision: last.linkDecision)
            } else {
                out.append(run)
            }
        }
        return out
    }
}

private struct InlineToken {
    let kind: Kind
    let content: String
    let endIndex: String.Index

    enum Kind {
        case styled(NativeMarkdownInlineStyle)
        case link(destination: String)
        case autolink(destination: String)
    }
}
