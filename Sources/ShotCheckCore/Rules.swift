import Foundation

/// One line of text read from a screenshot, with where it sits (0...1, origin top left) when known.
public struct TextLine: Codable, Equatable, Sendable {
    public var text: String
    public var box: Box?
    public init(_ text: String, box: Box? = nil) { self.text = text; self.box = box }

    public struct Box: Codable, Equatable, Sendable {
        public var x: Double, y: Double, width: Double, height: Double
        public init(x: Double, y: Double, width: Double, height: Double) { self.x = x; self.y = y; self.width = width; self.height = height }
    }
}

public enum Severity: String, Codable, Comparable, Sendable {
    case warning, error
    public static func < (a: Severity, b: Severity) -> Bool { a == .warning && b == .error }
}

public struct Finding: Codable, Equatable, Sendable {
    public var rule: String
    public var severity: Severity
    public var guideline: String
    public var message: String
    /// The words on the screenshot that matched.
    public var match: String
    /// The whole line they were found in.
    public var line: String
    public var box: TextLine.Box?
}

/// A check run on every line of text in a screenshot.
public struct Rule: Sendable {
    public let id: String
    public let severity: Severity
    public let guideline: String
    public let message: String
    let patterns: [NSRegularExpression]
    /// Matches that look like the rule but are fine ("hands-free").
    let exceptions: [NSRegularExpression]

    init(id: String, severity: Severity, guideline: String, message: String, patterns: [String], exceptions: [String] = []) {
        self.id = id
        self.severity = severity
        self.guideline = guideline
        self.message = message
        self.patterns = patterns.map { try! NSRegularExpression(pattern: $0, options: [.caseInsensitive]) }
        self.exceptions = exceptions.map { try! NSRegularExpression(pattern: $0, options: [.caseInsensitive]) }
    }

    /// The matched text of every hit in `text`, skipping hits that fall inside an exception.
    func matches(in text: String) -> [String] {
        let whole = NSRange(text.startIndex..., in: text)
        let excused = exceptions.flatMap { $0.matches(in: text, range: whole).map(\.range) }
        var found: [NSRange] = []
        for pattern in patterns {
            for hit in pattern.matches(in: text, range: whole) {
                let r = hit.range
                if excused.contains(where: { NSIntersectionRange($0, r).length == r.length }) { continue }
                if found.contains(where: { NSIntersectionRange($0, r).length > 0 }) { continue }
                found.append(r)
            }
        }
        return found.sorted { $0.location < $1.location }.compactMap { Range($0, in: text).map { String(text[$0]) } }
    }
}

public enum Rules {
    // Currency signs Apple storefronts use, written before or after the amount.
    static let sign = #"[$€£¥₹₩₽₺₪฿₫₱₦₴₸₡]"#
    static let amount = #"\d{1,3}(?:[ ,.\x{00A0}]\d{3})*(?:[.,]\d{1,2})?"#
    static let codes = #"(?:USD|EUR|GBP|JPY|CNY|RMB|CAD|AUD|NZD|INR|KRW|BRL|MXN|CHF|SEK|NOK|DKK|PLN|TRY|ZAR|SGD|HKD|TWD)"#

    /// Guideline 2.3.7: "Metadata such as app names, subtitles, screenshots, and previews should not include prices".
    public static let price = Rule(
        id: "price", severity: .error, guideline: "2.3.7",
        message: "A price in a screenshot. Apple rejects prices in screenshots and previews; put the price in the description.",
        patterns: [
            sign + #"\s?"# + amount,                       // $14.99, € 9,99
            amount + #"\s?"# + sign,                        // 14,99 €
            #"\b"# + codes + #"\s?"# + amount,              // USD 14.99
            amount + #"\s?"# + codes + #"\b"#,              // 14.99 USD
            #"\b"# + amount + #"\s?(?:dollars?|euros?|pounds?|yen|rupees?)\b"#,
            // Text recognition sometimes reads "$" as "S": an amount with cents followed by a billing word.
            #"(?<![\d.,])\d{1,4}[.,]\d{2}\s?(?:once|one[- ]time|/\s?(?:mo|month|yr|year|week|wk)|(?:per|a|an|each)\s(?:month|year|week)|monthly|yearly|annually|lifetime)\b"#,
        ])

    /// "Free" in a screenshot reads as a price claim to reviewers, and goes stale when the price changes.
    public static let free = Rule(
        id: "free", severity: .warning, guideline: "2.3.7",
        message: "\"Free\" in a screenshot is a price claim. Say it in the description instead.",
        patterns: [
            #"(?<![\w-])free(?![\w-])"#,
            #"\b(?:gratis|gratuit|gratuite|gratuito|gratuita|kostenlos|umsonst)\b"#,
            "無料", "免费", "免費", "무료",
        ],
        exceptions: [
            #"\bfree\s+(?:up|of|from|form|space|time|hand|flow)\b"#,   // "free up space", "free of ads"
            #"\b(?:feel|set|break|run|roam|break)s?\s+free\b"#,
            #"\b(?:hands|sugar|gluten|fat|stress|worry|clutter|distraction|risk|tax|duty|error|lag|ad|ads|cruelty|toll|scent)[- ]free\b"#,
        ])

    /// Sales and discounts in screenshots are price talk too, and date the frame.
    public static let discount = Rule(
        id: "discount", severity: .warning, guideline: "2.3.7",
        message: "A sale or discount in a screenshot. It counts as price, and it goes stale.",
        patterns: [
            #"\b\d{1,2}\s?%\s?off\b"#, #"\bhalf[- ]price\b"#, #"\blimited[- ]time\b"#, #"\bon sale\b"#, #"\bdiscount(?:ed)?\b"#,
        ])

    /// Guideline 2.3.10: don't name other mobile platforms in your metadata.
    public static let otherPlatforms = Rule(
        id: "other-platforms", severity: .error, guideline: "2.3.10",
        message: "Another mobile platform is named. Apple doesn't allow other platforms in App Store metadata.",
        patterns: [
            #"\bandroid\b"#, #"\bgoogle\s?play\b"#, #"\bplay\s?store\b"#, #"\bgalaxy\s?store\b"#, #"\bamazon\s?appstore\b"#,
            #"\bwindows\s?phone\b"#, #"\bhuawei\s?appgallery\b"#,
        ])

    /// Guideline 2.1 / 2.3.3: placeholder and unfinished content.
    public static let placeholder = Rule(
        id: "placeholder", severity: .error, guideline: "2.1",
        message: "Placeholder or unfinished text. Apple rejects screenshots that look unfinished.",
        patterns: [
            #"\blorem\s+ipsum\b"#, #"(?-i:\bTODO\b)"#, #"(?-i:\bFIXME\b)"#, #"\bplaceholder\b"#,
            #"\[\s?insert\b"#, #"\bsample\s+text\b"#, #"\btest\s+test\b"#, #"\bxxx+\b"#,
        ])

    /// Guideline 2.2: betas and demos go through TestFlight, not the store.
    public static let beta = Rule(
        id: "beta", severity: .warning, guideline: "2.2",
        message: "\"Beta\", \"demo\" or \"trial version\" suggests an unfinished app.",
        patterns: [#"\bbeta\b"#, #"\bdemo\s+version\b"#, #"\btrial\s+version\b"#, #"\bpre-?release\b"#])

    public static let all: [Rule] = [price, free, discount, otherPlatforms, placeholder, beta]
}

public struct Checker: Sendable {
    public var rules: [Rule]
    /// Words that are fine for this app (a product called "Free Fire", say). Case-insensitive, whole match.
    public var allowed: Set<String>

    public init(rules: [Rule] = Rules.all, disabled: Set<String> = [], allowed: [String] = []) {
        self.rules = rules.filter { !disabled.contains($0.id) }
        self.allowed = Set(allowed.map { $0.lowercased() })
    }

    public func check(_ lines: [TextLine]) -> [Finding] {
        var findings: [Finding] = []
        // Lines one by one, then neighbours joined: text recognition splits "$14" from ".99" or "14.99" from "once".
        var texts: [(String, TextLine.Box?)] = lines.map { ($0.text, $0.box) }
        if lines.count > 1 {
            for i in 0..<(lines.count - 1) { texts.append((lines[i].text + " " + lines[i + 1].text, lines[i].box)) }
        }
        for rule in rules {
            for (text, box) in texts {
                for match in rule.matches(in: text) where !allowed.contains(match.lowercased()) {
                    let normalized = match.lowercased()
                    // A hit already reported from a single line isn't reported again from the joined pair.
                    if findings.contains(where: { $0.rule == rule.id && ($0.match.lowercased() == normalized || $0.match.lowercased().contains(normalized) || normalized.contains($0.match.lowercased())) }) { continue }
                    findings.append(Finding(rule: rule.id, severity: rule.severity, guideline: rule.guideline,
                                            message: rule.message, match: match, line: text, box: box))
                }
            }
        }
        return findings
    }
}
