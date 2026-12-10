// The shotcheck rules, ported from Sources/ShotCheckCore/Rules.swift. Keep the two in step:
// test/rules.test.ts mirrors Tests/ShotCheckCoreTests/RulesTests.swift case for case.

export type Severity = "error" | "warning" | "info";

export interface Finding {
  rule: string;
  severity: Severity;
  guideline: string;
  message: string;
  /** The words that matched. */
  match: string;
  /** The whole line they were found in. */
  line: string;
}

/** A pattern, case-insensitive unless marked. */
type Pattern = string | { source: string; caseSensitive: true };

export interface Rule {
  id: string;
  severity: Severity;
  guideline: string;
  message: string;
  patterns: RegExp[];
  exceptions: RegExp[];
}

const compile = (p: Pattern) =>
  typeof p === "string" ? new RegExp(p, "giu") : new RegExp(p.source, "gu");

function rule(def: { id: string; severity: Severity; guideline: string; message: string; patterns: Pattern[]; exceptions?: Pattern[] }): Rule {
  return { ...def, patterns: def.patterns.map(compile), exceptions: (def.exceptions ?? []).map(compile) };
}

const cs = (source: string) => ({ source, caseSensitive: true as const });

/** Every hit of `r` in `text`, skipping hits that fall wholly inside an exception and hits that overlap an earlier one. */
export function matches(r: Rule, text: string): string[] {
  const excused: [number, number][] = [];
  for (const e of r.exceptions) for (const m of text.matchAll(e)) excused.push([m.index!, m.index! + m[0].length]);
  const found: [number, number][] = [];
  for (const p of r.patterns) {
    for (const m of text.matchAll(p)) {
      if (m[0].length === 0) continue;
      const s = m.index!, e = s + m[0].length;
      if (excused.some(([a, b]) => a <= s && e <= b)) continue;
      if (found.some(([a, b]) => s < b && a < e)) continue;
      found.push([s, e]);
    }
  }
  return found.sort((x, y) => x[0] - y[0]).map(([s, e]) => text.slice(s, e));
}

// Currency signs Apple storefronts use, written before or after the amount.
const sign = String.raw`[$€£¥₹₩₽₺₪฿₫₱₦₴₸₡]`;
const amount = String.raw`\d{1,3}(?:[ ,. ]\d{3})*(?:[.,]\d{1,2})?`;
const codes = String.raw`(?:USD|EUR|GBP|JPY|CNY|RMB|CAD|AUD|NZD|INR|KRW|BRL|MXN|CHF|SEK|NOK|DKK|PLN|TRY|ZAR|SGD|HKD|TWD)`;

export const price = rule({
  id: "price", severity: "error", guideline: "2.3.7",
  message: "A price. Apple rejects prices in screenshots, previews, app names and subtitles; put the price in the description.",
  patterns: [
    sign + String.raw`\s?` + amount,
    amount + String.raw`\s?` + sign,
    String.raw`\b` + codes + String.raw`\s?` + amount,
    amount + String.raw`\s?` + codes + String.raw`\b`,
    String.raw`\b` + amount + String.raw`\s?(?:dollars?|euros?|pounds?|yen|rupees?)\b`,
    // Text recognition sometimes reads "$" as "S": an amount with cents followed by a billing word.
    String.raw`(?<![\d.,])\d{1,4}[.,]\d{2}\s?(?:once|one[- ]time|\/\s?(?:mo|month|yr|year|week|wk)|(?:per|a|an|each)\s(?:month|year|week)|monthly|yearly|annually|lifetime)\b`,
  ],
});

export const free = rule({
  id: "free", severity: "warning", guideline: "2.3.7",
  message: "\"Free\" is a price claim. Say it in the description instead.",
  patterns: [
    String.raw`(?<![\w-])free(?![\w-])`,
    String.raw`\b(?:gratis|gratuit|gratuite|gratuito|gratuita|kostenlos|umsonst)\b`,
    "無料", "免费", "免費", "무료",
  ],
  exceptions: [
    String.raw`\bfree\s+(?:up|of|from|form|space|time|hand|flow)\b`,
    String.raw`\b(?:feel|set|break|run|roam)s?\s+free\b`,
    String.raw`\b(?:hands|sugar|gluten|fat|stress|worry|clutter|distraction|risk|tax|duty|error|lag|ad|ads|cruelty|toll|scent)[- ]free\b`,
  ],
});

export const discount = rule({
  id: "discount", severity: "warning", guideline: "2.3.7",
  message: "A sale or discount. It counts as price, and it goes stale.",
  patterns: [String.raw`\b\d{1,2}\s?%\s?off\b`, String.raw`\bhalf[- ]price\b`, String.raw`\blimited[- ]time\b`, String.raw`\bon sale\b`, String.raw`\bdiscount(?:ed)?\b`],
});

export const otherPlatforms = rule({
  id: "other-platforms", severity: "error", guideline: "2.3.10",
  message: "Another mobile platform or app marketplace is named. Apple doesn't allow them in App Store metadata.",
  patterns: [
    String.raw`\bandroid\b`, String.raw`\bgoogle\s?play\b`, String.raw`\bplay\s?store\b`, String.raw`\bgalaxy\s?store\b`, String.raw`\bamazon\s?appstore\b`,
    String.raw`\bwindows\s?phone\b`, String.raw`\bhuawei\s?appgallery\b`, String.raw`\bwear\s?os\b`, String.raw`\bharmony\s?os\b`,
    String.raw`\baltstore\b`, String.raw`\bepic\s+games\s+store\b`, String.raw`\baptoide\b`, String.raw`\bf-droid\b`, cs(String.raw`\bAPKs?\b`),
  ],
});

export const placeholder = rule({
  id: "placeholder", severity: "error", guideline: "2.1",
  message: "Placeholder or unfinished text. Apple rejects metadata that looks unfinished.",
  patterns: [
    String.raw`\blorem\s+ipsum\b`, cs(String.raw`\bTODO\b`), cs(String.raw`\bFIXME\b`), String.raw`\bplaceholder\b`,
    String.raw`\[\s?insert\b`, String.raw`\bsample\s+text\b`, String.raw`\btest\s+test\b`, String.raw`\bxxx+\b`,
  ],
});

export const beta = rule({
  id: "beta", severity: "warning", guideline: "2.2",
  message: "\"Beta\", \"demo\" or \"trial version\" suggests an unfinished app. Betas go through TestFlight.",
  patterns: [String.raw`\bbeta\b`, String.raw`\bdemo\s+version\b`, String.raw`\btrial\s+version\b`, String.raw`\bpre-?release\b`],
});

export const kids = rule({
  id: "kids", severity: "warning", guideline: "2.3.8",
  message: "\"For Kids\" and \"For Children\" are reserved for apps in the Kids Category.",
  patterns: [String.raw`\bfor\s+(?:kids|children)\b`],
});

export const appleEndorsement = rule({
  id: "apple-endorsement", severity: "warning", guideline: "5.2.4",
  message: "This suggests Apple endorses the app. Apple applies its own badges; don't claim them.",
  patterns: [
    String.raw`\beditor[s'’]{0,2}\s+choice\b`, String.raw`\b(?:app|game)\s+of\s+the\s+(?:day|year)\b`,
    String.raw`\bfeatured\s+(?:by|on)\s+(?:apple|the\s+app\s+store)\b`, String.raw`\bapple\s+design\s+awards?\b`,
    String.raw`\b(?:approved|endorsed|recommended|certified)\s+by\s+apple\b`,
    String.raw`\bapple[- ](?:approved|endorsed|recommended|certified)\b`,
  ],
});

export const claims = rule({
  id: "claims", severity: "warning", guideline: "2.3.7",
  message: "A ranking or superlative claim. Apple rejects unverifiable product claims; cite the source or cut it.",
  patterns: [
    String.raw`#\s?1(?!\d|[.,]\d)`, String.raw`\bno\.\s?1\b`, String.raw`\bnumber\s+one\b`,
    String.raw`\b(?:the\s+)?best\s+(?:\w+\s+)?apps?\b`, String.raw`\b(?:top[- ]rated|top[- ]ranked|leading)\s+(?:\w+\s+)?(?:app|game)s?\b`,
    String.raw`\bworld['’]?s\s+(?:best|first|fastest|smartest|leading|most\s+\w+)\b`,
    String.raw`\baward[- ]winning\b`,
  ],
  exceptions: [
    String.raw`\b(?:track|level|step|episode|chapter|issue|item|round|part|page|room|table|game|player|team|lane|seat|day|week)\s*#\s?1\b`,
  ],
});

export const realData = rule({
  id: "real-data", severity: "warning", guideline: "2.3.9",
  message: "A real-looking email address. Apple asks for fictional account details in screenshots (name@example.com).",
  patterns: [String.raw`\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b`],
  exceptions: [String.raw`\b[\w.+-]+@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid|localhost)\b`],
});

/** Text checks only (not in the Swift CLI, which reads pictures): promises about features that don't exist yet. */
export const comingSoon = rule({
  id: "coming-soon", severity: "warning", guideline: "2.3.1",
  message: "A promise of future features. Apple asks metadata to describe what the app does today.",
  patterns: [String.raw`\bcoming\s+soon\b`, String.raw`\b(?:in\s+a|in\s+the\s+next|with\s+a)\s+future\s+(?:update|release|version)\b`, String.raw`\bstay\s+tuned\b`],
});

export const screenshotRules: Rule[] = [price, free, discount, otherPlatforms, placeholder, beta, kids, appleEndorsement, claims, realData];

const loginWords = /^(?:e-?mail(?:\s+address)?|password|username|user\s?name|phone(?:\s+number)?)[:.]?$|\b(?:sign\s?in|log\s?in|sign\s?up|create\s+(?:an\s+)?account|forgot\s+(?:your\s+)?password|continue\s+with\s+(?:apple|google|email))\b/iu;

/** Guideline 2.3.3: screenshots show the app in use, "not merely the title art, login page, or splash screen". */
export function loginScreen(lines: string[]): Finding | null {
  const texts = lines.map((t) => t.trim()).filter(Boolean);
  const login = texts.filter((t) => loginWords.test(t));
  if (login.length < 3 || texts.length - login.length > 4) return null;
  return {
    rule: "login-screen", severity: "warning", guideline: "2.3.3",
    message: "This frame looks like a login page. Apple wants screenshots of the app in use, not its login page.",
    match: login.join(" / "), line: lines.join(" / "),
  };
}

export const ruleIds = [...screenshotRules.map((r) => r.id), "login-screen"];

export interface CheckOptions { disabled?: string[]; allowed?: string[] }

/** Check the text read from one screenshot, line by line and neighbouring lines joined. */
export function checkLines(lines: string[], rules: Rule[] = screenshotRules, opts: CheckOptions = {}): Finding[] {
  const disabled = new Set(opts.disabled ?? []);
  const allowed = new Set((opts.allowed ?? []).map((a) => a.toLowerCase()));
  const texts = [...lines];
  // Text recognition splits "$14" from ".99" or "14.99" from "once".
  for (let i = 0; i + 1 < lines.length; i++) texts.push(lines[i] + " " + lines[i + 1]);
  const findings: Finding[] = [];
  for (const r of rules) {
    if (disabled.has(r.id)) continue;
    for (const text of texts) {
      for (const m of matches(r, text)) {
        const n = m.toLowerCase();
        if (allowed.has(n)) continue;
        if (findings.some((f) => f.rule === r.id && (f.match.toLowerCase().includes(n) || n.includes(f.match.toLowerCase())))) continue;
        findings.push({ rule: r.id, severity: r.severity, guideline: r.guideline, message: r.message, match: m, line: text });
      }
    }
  }
  if (!disabled.has("login-screen")) {
    const f = loginScreen(lines);
    if (f && !allowed.has(f.match.toLowerCase())) findings.push(f);
  }
  return findings;
}
