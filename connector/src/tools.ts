// The MCP tools. Every one is read-only: the API client only sends GET.

import { Asc, AscError } from "./asc.ts";
import { checkLines, ruleIds } from "./rules.ts";
import {
  current, findApp, listApps, platformName, preflightChecks, preflightTarget, readListing, stateWords, submissions, submissionWords, urlChecks, versions,
  type Check, type Shot, type Version,
} from "./appstore.ts";

export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface ToolResult { content: Content[]; isError?: boolean }

export interface Ctx { asc: Asc; imageHosts: string[] }

const platformArg = { type: "string", enum: ["IOS", "MAC_OS", "TV_OS", "VISION_OS"], description: "Only this platform. iPhone and iPad are IOS." };
const appArg = { type: "string", description: "The app's name, bundle ID or Apple ID." };

export const tools = [
  {
    name: "list_apps",
    title: "List apps",
    description: "List the apps on the connected App Store Connect account, with where each platform's current version stands in review.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "review_status",
    title: "Review status",
    description: "Where an app stands with App Review: each platform's current version, its state in plain words, the attached build, and recent review submissions. Apple's API doesn't expose reviewers' messages; for a rejection, it says where to read them.",
    inputSchema: { type: "object", properties: { app: appArg, platform: platformArg }, required: ["app"], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "preflight",
    title: "Check before submitting",
    description: "Check a version's listing for what App Review rejects, before you submit: prices or \"free\" in the name or subtitle (2.3.7), other platforms named (2.3.10), placeholder text, betas, Apple endorsement claims, unverifiable \"#1\" claims, popular app names in keywords, field lengths, missing screenshots or failed uploads, a missing build, copyright, privacy policy or support URL, dead links, and incomplete App Review contact or demo account. Checks the newest version that isn't live unless a version is named. Screenshots are checked separately: call read_screenshots next.",
    inputSchema: {
      type: "object",
      properties: {
        app: appArg, platform: platformArg,
        version: { type: "string", description: "A version string such as 1.2. Defaults to the version being prepared or in review." },
        locale: { type: "string", description: "Only this locale, such as en-US. Defaults to all." },
        check_links: { type: "boolean", description: "Open the support, marketing and privacy URLs to see they answer. Default true." },
      },
      required: ["app"], additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "read_screenshots",
    title: "Read screenshots",
    description: "Fetch a version's App Store screenshots as images so you can read the text on them. After reading, call check_screenshot_text with every line of text you see on each one, exactly as written, to run shotcheck's App Review rules.",
    inputSchema: {
      type: "object",
      properties: {
        app: appArg, platform: platformArg,
        version: { type: "string", description: "A version string. Defaults to the version being prepared or in review." },
        locale: { type: "string", description: "Defaults to the app's primary locale." },
        display_type: { type: "string", description: "Only this screenshot size, such as APP_IPHONE_67 or APP_DESKTOP. Defaults to the largest set per device." },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "At most this many screenshots. Default 10." },
      },
      required: ["app"], additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "check_screenshot_text",
    title: "Check screenshot text",
    description: "Run shotcheck's App Review rules on the text read from screenshots: prices and \"$\" (2.3.7, a common rejection), \"free\", sales, other platforms (2.3.10), placeholder text, betas, \"For Kids\" (2.3.8), Apple endorsement (5.2.4), \"#1\" claims, real-looking emails (2.3.9) and frames that are only a login page (2.3.3). Give each screenshot's text one line per entry, exactly as it appears, including small print.",
    inputSchema: {
      type: "object",
      properties: {
        screenshots: {
          type: "array", minItems: 1, maxItems: 60,
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "The screenshot's file name or label." },
              lines: { type: "array", items: { type: "string" }, description: "Every line of text on it, top to bottom." },
            },
            required: ["name", "lines"], additionalProperties: false,
          },
        },
        disable: { type: "array", items: { type: "string", enum: ruleIds }, description: "Rules to skip, such as kids for an app in the Kids Category." },
        allow: { type: "array", items: { type: "string" }, description: "Words that are fine for this app, such as a product named \"Free Fire\"." },
      },
      required: ["screenshots"], additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
] as const;

const text = (t: string): ToolResult => ({ content: [{ type: "text", text: t }] });

function when(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(+d) ? iso : d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

const plat = (p: string) => platformName[p] ?? p;
const words = (s: string) => stateWords[s] ?? s.toLowerCase().replace(/_/g, " ");

function versionLine(v: Version): string {
  const lines = [`${plat(v.platform)} ${v.versionString}: ${words(v.state)}`];
  const bits: string[] = [];
  if (v.build) bits.push(`build ${v.build.version}`);
  if (v.releaseType && !["READY_FOR_DISTRIBUTION", "READY_FOR_SALE"].includes(v.state)) {
    bits.push(v.releaseType === "MANUAL" ? "you release it" : v.releaseType === "SCHEDULED" ? `releases ${when(v.earliestReleaseDate)}` : "releases on approval");
  }
  if (bits.length) lines.push("  " + bits.join(", "));
  return lines.join("\n");
}

async function listAppsTool(ctx: Ctx): Promise<ToolResult> {
  const apps = await listApps(ctx.asc);
  if (!apps.length) return text("No apps on this App Store Connect account.");
  const shown = apps.slice(0, 25);
  const blocks = await Promise.all(shown.map(async (a) => {
    const vs = current(await versions(ctx.asc, a.id));
    const states = vs.map((v) => `  ${plat(v.platform)} ${v.versionString}: ${words(v.state)}`);
    return [`${a.name} (${a.bundleId}, ${a.id})`, ...(states.length ? states : ["  No versions yet."])].join("\n");
  }));
  if (apps.length > shown.length) blocks.push(`…and ${apps.length - shown.length} more: ${apps.slice(25).map((a) => a.name).join(", ")}.`);
  return text(blocks.join("\n\n"));
}

async function reviewStatus(ctx: Ctx, args: { app: string; platform?: string }): Promise<ToolResult> {
  const app = await findApp(ctx.asc, args.app);
  // A Sales-role key reads versions but not review submissions: show what it can.
  let subsHidden = false;
  const [vs, subs] = await Promise.all([
    versions(ctx.asc, app.id, args.platform),
    submissions(ctx.asc, app.id).catch((e) => {
      if (e instanceof AscError && e.status === 403) { subsHidden = true; return []; }
      throw e;
    }),
  ]);
  const cur = current(vs);
  const out = [`${app.name} (${app.bundleId})`, ""];
  if (!cur.length) out.push("No App Store versions yet.");
  out.push(...cur.map(versionLine));
  const relevant = subs.filter((s) => !args.platform || s.platform === args.platform);
  if (relevant.length) {
    out.push("", "Review submissions");
    for (const s of relevant) {
      const ver = vs.find((v) => s.items.some((i) => i.version === v.id));
      const rejected = s.items.some((i) => i.state === "REJECTED");
      out.push(`  ${plat(s.platform)}${ver ? " " + ver.versionString : ""}, ${s.submittedDate ? "submitted " + when(s.submittedDate) : "not submitted"}: ${submissionWords[s.state] ?? s.state}${rejected && s.state !== "UNRESOLVED_ISSUES" ? " An item was rejected." : ""}`);
    }
  }
  if (subsHidden) out.push("", "Review submissions aren't shown: this key's role can't read them. A Developer or App Manager key can.");
  const needsReading = cur.some((v) => ["REJECTED", "METADATA_REJECTED"].includes(v.state)) || relevant.some((s) => s.state === "UNRESOLVED_ISSUES");
  if (needsReading) out.push("", `Apple's message: App Store Connect > ${app.name} > App Review (https://appstoreconnect.apple.com/apps/${app.id}/distribution/reviewsubmissions). The API doesn't expose it.`);
  return text(out.join("\n"));
}

function formatChecks(title: string, checks: Check[], passed: string[], footer: string[]): string {
  const order = { error: 0, warning: 1, info: 2 } as const;
  checks.sort((a, b) => order[a.severity] - order[b.severity]);
  const n = (s: Check["severity"]) => checks.filter((c) => c.severity === s).length;
  const out = [title];
  const counts = [`${n("error")} error${n("error") === 1 ? "" : "s"}`, `${n("warning")} warning${n("warning") === 1 ? "" : "s"}`];
  if (n("info")) counts.push(`${n("info")} note${n("info") === 1 ? "" : "s"}`);
  out.push(counts.join(", ") + ".");
  const heads = { error: "Will likely block or get rejected", warning: "Worth fixing", info: "Notes" };
  for (const sev of ["error", "warning", "info"] as const) {
    const list = checks.filter((c) => c.severity === sev);
    if (!list.length) continue;
    out.push("", heads[sev]);
    for (const c of list) out.push(`- ${c.where}: ${c.match ? `"${c.match}". ` : ""}${c.message}${c.guideline ? ` (${c.guideline})` : ""}`);
  }
  if (passed.length) out.push("", "Fine: " + passed.join(", ") + ".");
  if (footer.length) out.push("", ...footer);
  return out.join("\n");
}

async function target(ctx: Ctx, args: { app: string; platform?: string; version?: string }) {
  const app = await findApp(ctx.asc, args.app);
  const vs = await versions(ctx.asc, app.id);
  const v = preflightTarget(vs, args.platform, args.version);
  if (!v) {
    const which = [args.platform && plat(args.platform), args.version].filter(Boolean).join(" ");
    const have = current(vs).map((x) => `${plat(x.platform)} ${x.versionString} (${words(x.state).split(".")[0].toLowerCase()})`).join(", ");
    throw new Error(`No ${which ? which + " " : ""}version being prepared for ${app.name}. ${have ? "Versions: " + have + ". Name one with version." : ""}`.trim());
  }
  return { app, vs, v };
}

async function preflight(ctx: Ctx, args: { app: string; platform?: string; version?: string; locale?: string; check_links?: boolean }): Promise<ToolResult> {
  const { app, vs, v } = await target(ctx, args);
  const listing = await readListing(ctx.asc, app, v, vs, { locale: args.locale });
  if (args.locale && !listing.versionLocs.length) throw new Error(`${app.name} ${v.versionString} has no ${args.locale} localization.`);
  const checks = preflightChecks(listing);
  if (args.check_links !== false) checks.push(...(await urlChecks(listing)));

  const passed: string[] = [];
  const has = (rule: string) => checks.some((c) => c.rule === rule);
  if (v.build && !has("no-build") && !has("build-state")) passed.push(`build ${v.build.version}`);
  if (!has("copyright")) passed.push("copyright");
  if (!has("review-contact") && !has("demo-account")) passed.push("App Review contact");
  const shots = listing.shots.filter((s) => s.id);
  if (shots.length && !has("screenshots-missing") && !has("screenshot-upload")) {
    passed.push(`${shots.length} screenshots in ${new Set(shots.map((s) => s.displayType)).size} sizes`);
  }
  const locales = listing.versionLocs.map((l) => l.locale);
  const title = `Preflight: ${app.name} ${v.versionString} for ${plat(v.platform)} (${words(v.state).split(".")[0].toLowerCase()}), ${locales.length} locale${locales.length === 1 ? "" : "s"}`;
  const footer = shots.length ? ["The text inside screenshots isn't checked yet. Call read_screenshots, then check_screenshot_text."] : [];
  return text(formatChecks(title, checks, passed, footer));
}

const sizeRank = ["APP_IPHONE_67", "APP_IPHONE_65", "APP_IPHONE_61", "APP_IPHONE_58", "APP_IPHONE_55", "APP_IPAD_PRO_3GEN_129", "APP_IPAD_PRO_129", "APP_IPAD_PRO_3GEN_11", "APP_DESKTOP", "APP_APPLE_TV", "APP_APPLE_VISION_PRO"];
const sizeLabel: Record<string, string> = {
  APP_IPHONE_67: "iPhone 6.9\"", APP_IPHONE_65: "iPhone 6.5\"", APP_IPHONE_61: "iPhone 6.3\"", APP_IPHONE_58: "iPhone 5.8\"", APP_IPHONE_55: "iPhone 5.5\"",
  APP_IPAD_PRO_3GEN_129: "iPad 13\"", APP_IPAD_PRO_129: "iPad 12.9\"", APP_IPAD_PRO_3GEN_11: "iPad 11\"", APP_DESKTOP: "Mac", APP_APPLE_TV: "Apple TV", APP_APPLE_VISION_PRO: "Vision Pro",
};
const device = (t: string) => (t.includes("IPAD") ? "ipad" : t.includes("IPHONE") ? "iphone" : t);

/** The image URL at a size Claude can read comfortably, from Apple's {w}x{h}bb.{f} template. */
export function imageUrl(s: Shot, maxEdge = 1600): string | null {
  if (!s.templateUrl || !s.width || !s.height) return null;
  const scale = Math.min(1, maxEdge / Math.max(s.width, s.height));
  return s.templateUrl.replace("{w}", String(Math.round(s.width * scale))).replace("{h}", String(Math.round(s.height * scale))).replace("{f}", "jpg");
}

/** Images come only from Apple's CDN (and, in tests, a named local origin). */
function allowedImageHost(url: string, hosts: string[]): boolean {
  const u = new URL(url);
  return hosts.some((h) => (h.startsWith(".") ? u.protocol === "https:" && u.hostname.endsWith(h) : u.origin === h));
}

async function readScreenshots(ctx: Ctx, args: { app: string; platform?: string; version?: string; locale?: string; display_type?: string; limit?: number }): Promise<ToolResult> {
  const { app, vs, v } = await target(ctx, args);
  const locale = args.locale ?? app.primaryLocale;
  let listing = await readListing(ctx.asc, app, v, vs, { locale });
  if (!listing.versionLocs.length && !args.locale) listing = await readListing(ctx.asc, app, v, vs);
  let shots = listing.shots.filter((s) => s.id && s.templateUrl && (!s.state || s.state === "COMPLETE"));
  if (!shots.length) return text(`${app.name} ${v.versionString} for ${plat(v.platform)} has no uploaded screenshots${locale ? ` in ${locale}` : ""}.`);
  const firstLocale = shots[0].locale;
  shots = shots.filter((s) => s.locale === firstLocale);
  if (args.display_type) {
    shots = shots.filter((s) => s.displayType === args.display_type);
    if (!shots.length) return text(`No ${args.display_type} screenshots. Sizes here: ${[...new Set(listing.shots.map((s) => s.displayType))].join(", ")}.`);
  } else {
    // The biggest set for each kind of device: those are what the store shows, and the others are usually the same frames.
    const best = new Map<string, string>();
    const rank = (t: string) => (sizeRank.includes(t) ? sizeRank.indexOf(t) : 99);
    for (const t of [...new Set(shots.map((s) => s.displayType))].sort((a, b) => rank(a) - rank(b))) {
      if (!best.has(device(t))) best.set(device(t), t);
    }
    shots = shots.filter((s) => [...best.values()].includes(s.displayType));
  }
  const limit = Math.min(args.limit ?? 10, 20);
  const total = shots.length;
  shots = shots.slice(0, limit);

  const content: Content[] = [{
    type: "text",
    text: `${shots.length}${total > shots.length ? ` of ${total}` : ""} screenshots, ${app.name} ${v.versionString}, ${firstLocale}. Read every line of text on each, exactly as written, then call check_screenshot_text with the names below.`,
  }];
  for (const [i, s] of shots.entries()) {
    const url = imageUrl(s);
    const label = `${i + 1}. ${s.fileName} (${sizeLabel[s.displayType] ?? s.displayType})`;
    if (!url || !allowedImageHost(url, ctx.imageHosts)) { content.push({ type: "text", text: label + ": image not available." }); continue; }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(String(res.status));
      const bytes = new Uint8Array(await res.arrayBuffer());
      const mimeType = res.headers.get("content-type")?.split(";")[0] || "image/jpeg";
      content.push({ type: "text", text: label }, { type: "image", data: toBase64(bytes), mimeType });
    } catch {
      content.push({ type: "text", text: label + ": couldn't download the image." });
    }
  }
  return { content };
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function checkScreenshotText(args: { screenshots: { name: string; lines: string[] }[]; disable?: string[]; allow?: string[] }): ToolResult {
  const out: string[] = [];
  let errors = 0, warnings = 0, clean = 0;
  for (const s of args.screenshots) {
    const findings = checkLines(s.lines, undefined, { disabled: args.disable, allowed: args.allow });
    if (!findings.length) { clean++; continue; }
    out.push(s.name);
    for (const f of findings) {
      if (f.severity === "error") errors++; else warnings++;
      out.push(`- ${f.severity}: "${f.match}". ${f.message} (${f.guideline})`);
    }
    out.push("");
  }
  const n = args.screenshots.length;
  const summary = `${n} screenshot${n === 1 ? "" : "s"}: ${clean} clean, ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}.`;
  if (!out.length) return text(summary + " Nothing App Review is known to reject in the text. Pictures, layout and meaning still need a human look.");
  return text([summary, "", ...out].join("\n").trimEnd());
}

export async function callTool(ctx: Ctx | null, name: string, args: any): Promise<ToolResult> {
  try {
    if (name === "check_screenshot_text") return checkScreenshotText(args);
    if (!ctx) throw new Error("Not connected to App Store Connect.");
    switch (name) {
      case "list_apps": return await listAppsTool(ctx);
      case "review_status": return await reviewStatus(ctx, args);
      case "preflight": return await preflight(ctx, args);
      case "read_screenshots": return await readScreenshots(ctx, args);
      default: return { content: [{ type: "text", text: `No tool named ${name}.` }], isError: true };
    }
  } catch (e) {
    return { content: [{ type: "text", text: (e as Error).message }], isError: true };
  }
}
