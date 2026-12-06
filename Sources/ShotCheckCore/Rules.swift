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
            #"\b(?:feel|set|break|run|roam)s?\s+free\b"#,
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
            #"\bwindows\s?phone\b"#, #"\bhuawei\s?appgallery\b"#, #"\bwear\s?os\b"#, #"\bharmony\s?os\b"#,
            // Alternative app marketplaces are named in 2.3.10 too.
            #"\baltstore\b"#, #"\bepic\s+games\s+store\b"#, #"\baptoide\b"#, #"\bf-droid\b"#, #"(?-i:\bAPKs?\b)"#,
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

    /// Guideline 2.3.8: "For Kids" and "For Children" are reserved for the Kids Category.
    public static let kids = Rule(
        id: "kids", severity: .warning, guideline: "2.3.8",
        message: "\"For Kids\" and \"For Children\" are reserved for apps in the Kids Category. Disable this rule if yours is one.",
        patterns: [#"\bfor\s+(?:kids|children)\b"#])

    /// Guideline 5.2.4: don't suggest Apple endorses the app. Apple adds the "Editors' Choice" badge itself.
    public static let appleEndorsement = Rule(
        id: "apple-endorsement", severity: .warning, guideline: "5.2.4",
        message: "This suggests Apple endorses the app. Apple applies its own badges; don't claim them in screenshots.",
        patterns: [
            #"\beditor[s'’]{0,2}\s+choice\b"#, #"\b(?:app|game)\s+of\s+the\s+(?:day|year)\b"#,
            #"\bfeatured\s+(?:by|on)\s+(?:apple|the\s+app\s+store)\b"#, #"\bapple\s+design\s+awards?\b"#,
            #"\b(?:approved|endorsed|recommended|certified)\s+by\s+apple\b"#,
            #"\bapple[- ](?:approved|endorsed|recommended|certified)\b"#,
        ])

    /// Guideline 2.3.7 asks for no unverifiable product claims; "#1" and "best app" draw rejections.
    public static let claims = Rule(
        id: "claims", severity: .warning, guideline: "2.3.7",
        message: "A ranking or superlative claim. Apple rejects unverifiable product claims; cite the source or cut it.",
        patterns: [
            #"#\s?1(?!\d|[.,]\d)"#, #"\bno\.\s?1\b"#, #"\bnumber\s+one\b"#,
            #"\b(?:the\s+)?best\s+(?:\w+\s+)?apps?\b"#, #"\b(?:top[- ]rated|top[- ]ranked|leading)\s+(?:\w+\s+)?(?:app|game)s?\b"#,
            #"\bworld['’]?s\s+(?:best|first|fastest|smartest|leading|most\s+\w+)\b"#,
            #"\baward[- ]winning\b"#,
        ],
        exceptions: [
            // A track, level or episode numbered 1 is UI, not a ranking.
            #"\b(?:track|level|step|episode|chapter|issue|item|round|part|page|room|table|game|player|team|lane|seat|day|week)\s*#\s?1\b"#,
        ])

    /// Guideline 2.3.9: show fictional account details, not a real person's.
    public static let realData = Rule(
        id: "real-data", severity: .warning, guideline: "2.3.9",
        message: "A real-looking email address. Apple asks for fictional account details in screenshots (name@example.com).",
        patterns: [#"\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b"#],
        exceptions: [#"\b[\w.+-]+@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid|localhost)\b"#])

    public static let all: [Rule] = [price, free, discount, otherPlatforms, placeholder, beta, kids, appleEndorsement, claims, realData]

    /// Every rule id, for --disable and --list-rules.
    public static var ids: [String] { all.map(\.id) + frames.map(\.id) }

    // MARK: Rules that look at a whole frame

    static let loginWords = try! NSRegularExpression(pattern: #"^(?:e-?mail(?:\s+address)?|password|username|user\s?name|phone(?:\s+number)?)[:.]?$|\b(?:sign\s?in|log\s?in|sign\s?up|create\s+(?:an\s+)?account|forgot\s+(?:your\s+)?password|continue\s+with\s+(?:apple|google|email))\b"#, options: [.caseInsensitive])

    /// Guideline 2.3.3: screenshots show the app in use, "not merely the title art, login page, or splash screen".
    public static let loginScreen = FrameRule(
        id: "login-screen", severity: .warning, guideline: "2.3.3",
        message: "This frame looks like a login page. Apple wants screenshots of the app in use, not its login page.") { lines in
        let texts = lines.map { $0.text.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        let login = texts.filter { Rules.loginWords.firstMatch(in: $0, range: NSRange($0.startIndex..., in: $0)) != nil }
        // Mostly login words, with room for a status bar and a "Welcome back".
        guard login.count >= 3, texts.count - login.count <= 4 else { return nil }
        return login.joined(separator: " / ")
    }

    public static let frames: [FrameRule] = [loginScreen]
}

/// A check run on all the text of one screenshot at once.
public struct FrameRule: Sendable {
    public let id: String
    public let severity: Severity
    public let guideline: String
    public let message: String
    /// The words that tripped the rule, or nil.
    let check: @Sendable ([TextLine]) -> String?

    init(id: String, severity: Severity, guideline: String, message: String, check: @escaping @Sendable ([TextLine]) -> String?) {
        self.id = id; self.severity = severity; self.guideline = guideline; self.message = message; self.check = check
    }
}

public struct Checker: Sendable {
    public var rules: [Rule]
    public var frameRules: [FrameRule]
    /// Words that are fine for this app (a product called "Free Fire", say). Case-insensitive, whole match.
    public var allowed: Set<String>

    public init(rules: [Rule] = Rules.all, disabled: Set<String> = [], allowed: [String] = []) {
        self.rules = rules.filter { !disabled.contains($0.id) }
        self.frameRules = Rules.frames.filter { !disabled.contains($0.id) }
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
        for rule in frameRules {
            if let match = rule.check(lines), !allowed.contains(match.lowercased()) {
                findings.append(Finding(rule: rule.id, severity: rule.severity, guideline: rule.guideline,
                                        message: rule.message, match: match, line: lines.map(\.text).joined(separator: " / "), box: nil))
            }
        }
        return findings
    }
}
