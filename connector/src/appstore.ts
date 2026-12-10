// What the tools know about App Store Connect: finding apps, reading review state, and checking a version before submission.

import { Asc, type Resource } from "./asc.ts";
import { checkLines, comingSoon, type Finding, type Rule, price, free, discount, otherPlatforms, placeholder, beta, kids, appleEndorsement, claims } from "./rules.ts";

export interface App { id: string; name: string; bundleId: string; sku?: string; primaryLocale?: string }

export async function listApps(asc: Asc): Promise<App[]> {
  const { data } = await asc.all("/v1/apps", { "fields[apps]": "name,bundleId,sku,primaryLocale" });
  return data.map((r) => ({ id: r.id, ...(r.attributes as Omit<App, "id">) })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Find an app by Apple ID, bundle ID or name. Throws a readable error listing the choices when it can't. */
export async function findApp(asc: Asc, query: string): Promise<App> {
  const apps = await listApps(asc);
  const q = query.trim().toLowerCase();
  const exact = apps.filter((a) => a.id === q || a.bundleId.toLowerCase() === q || a.name.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  const near = apps.filter((a) => a.name.toLowerCase().includes(q) || a.bundleId.toLowerCase().includes(q));
  if (near.length === 1) return near[0];
  const names = apps.map((a) => `${a.name} (${a.bundleId})`).join(", ");
  if (!apps.length) throw new Error("This App Store Connect account has no apps.");
  if (near.length > 1) throw new Error(`"${query}" matches more than one app: ${near.map((a) => `${a.name} (${a.bundleId})`).join(", ")}. Use the bundle ID.`);
  throw new Error(`No app matches "${query}". Apps on this account: ${names}.`);
}

export type Platform = "IOS" | "MAC_OS" | "TV_OS" | "VISION_OS";
export const platformName: Record<string, string> = { IOS: "iOS", MAC_OS: "macOS", TV_OS: "tvOS", VISION_OS: "visionOS" };

export interface Version {
  id: string;
  platform: Platform;
  versionString: string;
  state: string;
  releaseType?: string;
  earliestReleaseDate?: string;
  createdDate?: string;
  copyright?: string;
  build?: { version: string; processingState?: string; uploadedDate?: string; expired?: boolean } | null;
}

export async function versions(asc: Asc, appId: string, platform?: string): Promise<Version[]> {
  const params: Record<string, string | number> = {
    "fields[appStoreVersions]": "platform,versionString,appStoreState,appVersionState,releaseType,earliestReleaseDate,createdDate,copyright,build",
    include: "build",
    "fields[builds]": "version,processingState,uploadedDate,expired",
  };
  if (platform) params["filter[platform]"] = platform;
  const { data, included } = await asc.all(`/v1/apps/${appId}/appStoreVersions`, params, 60);
  const builds = new Map(included.filter((r) => r.type === "builds").map((r) => [r.id, r.attributes]));
  return data
    .map((r) => {
      const a = r.attributes;
      const rel = r.relationships?.build?.data as { id: string } | null | undefined;
      return {
        id: r.id, platform: a.platform, versionString: a.versionString,
        state: a.appVersionState ?? a.appStoreState ?? "UNKNOWN",
        releaseType: a.releaseType, earliestReleaseDate: a.earliestReleaseDate, createdDate: a.createdDate, copyright: a.copyright,
        build: rel ? ((builds.get(rel.id) as Version["build"]) ?? null) : null,
      } as Version;
    })
    .sort((x, y) => (y.createdDate ?? "").localeCompare(x.createdDate ?? ""));
}

/** One line per state, in plain words, with what the developer can do. */
export const stateWords: Record<string, string> = {
  PREPARE_FOR_SUBMISSION: "Being prepared. Not submitted yet.",
  READY_FOR_REVIEW: "Ready, but not submitted. Add it to a submission to send it to App Review.",
  WAITING_FOR_REVIEW: "Waiting for review. In Apple's queue.",
  IN_REVIEW: "In review. A reviewer has it now.",
  WAITING_FOR_EXPORT_COMPLIANCE: "Waiting for export compliance. Answer the encryption questions in App Store Connect.",
  PENDING_DEVELOPER_RELEASE: "Approved. Waiting for you to release it.",
  PENDING_APPLE_RELEASE: "Approved. Apple is releasing it.",
  PROCESSING_FOR_DISTRIBUTION: "Approved. Apple is processing it for the store.",
  PROCESSING_FOR_APP_STORE: "Approved. Apple is processing it for the store.",
  READY_FOR_DISTRIBUTION: "Live on the App Store.",
  READY_FOR_SALE: "Live on the App Store.",
  ACCEPTED: "Accepted.",
  REJECTED: "Rejected. The reason is in App Review messages in App Store Connect.",
  METADATA_REJECTED: "Metadata rejected. The build is fine; fix the listing and resubmit. The reason is in App Review messages.",
  INVALID_BINARY: "Invalid binary. Upload a new build.",
  DEVELOPER_REJECTED: "Pulled from review by the developer. Edit and resubmit when ready.",
  DEVELOPER_REMOVED_FROM_SALE: "Removed from sale by the developer.",
  REMOVED_FROM_SALE: "Removed from sale.",
  REPLACED_WITH_NEW_VERSION: "Replaced by a newer version.",
  PENDING_CONTRACT: "Waiting on an agreement. Check Agreements, Tax, and Banking.",
  PREORDER_READY_FOR_SALE: "Up for pre-order.",
};

const editable = new Set(["PREPARE_FOR_SUBMISSION", "READY_FOR_REVIEW", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED", "INVALID_BINARY", "WAITING_FOR_REVIEW", "IN_REVIEW", "WAITING_FOR_EXPORT_COMPLIANCE"]);
const live = new Set(["READY_FOR_DISTRIBUTION", "READY_FOR_SALE"]);

export interface Submission { id: string; platform: string; state: string; submittedDate?: string; items: { state: string; version?: string }[] }

export const submissionWords: Record<string, string> = {
  READY_FOR_REVIEW: "Drafted, not submitted.",
  WAITING_FOR_REVIEW: "Submitted, waiting for review.",
  IN_REVIEW: "In review.",
  UNRESOLVED_ISSUES: "Apple found issues. Read App Review messages in App Store Connect, then reply or resubmit.",
  CANCELING: "Being withdrawn.",
  COMPLETING: "Finishing review.",
  COMPLETE: "Review complete.",
};

export async function submissions(asc: Asc, appId: string, limit = 6): Promise<Submission[]> {
  const doc = await asc.get("/v1/reviewSubmissions", {
    "filter[app]": appId,
    "fields[reviewSubmissions]": "platform,submittedDate,state,items",
    include: "items",
    "fields[reviewSubmissionItems]": "state,appStoreVersion",
    "limit[items]": 10,
    limit: 50,
  });
  const data = (Array.isArray(doc.data) ? doc.data : []) as Resource[];
  const items = new Map((doc.included ?? []).filter((r) => r.type === "reviewSubmissionItems").map((r) => [r.id, r]));
  return data
    .map((r) => {
      const rels = (r.relationships?.items?.data as { id: string }[] | undefined) ?? [];
      return {
        id: r.id, platform: r.attributes.platform, state: r.attributes.state, submittedDate: r.attributes.submittedDate,
        items: rels.map((x) => items.get(x.id)).filter(Boolean).map((i) => ({
          state: i!.attributes.state,
          version: (i!.relationships?.appStoreVersion?.data as { id: string } | undefined)?.id,
        })),
      };
    })
    // Drafts never sent sort last; the rest newest first.
    .sort((a, b) => (b.submittedDate ?? "").localeCompare(a.submittedDate ?? ""))
    .slice(0, limit);
}

/** The version that matters per platform: the one in flight if there is one, else the live one. */
export function current(vs: Version[]): Version[] {
  const byPlatform = new Map<string, Version[]>();
  for (const v of vs) byPlatform.set(v.platform, [...(byPlatform.get(v.platform) ?? []), v]);
  const out: Version[] = [];
  for (const list of byPlatform.values()) {
    const open = list.find((v) => !live.has(v.state) && v.state !== "REPLACED_WITH_NEW_VERSION" && !v.state.includes("REMOVED"));
    const onSale = list.find((v) => live.has(v.state));
    if (open) out.push(open);
    if (onSale && onSale !== open) out.push(onSale);
    if (!open && !onSale && list[0]) out.push(list[0]);
  }
  return out;
}

/** The version a preflight should look at: the newest one still editable or in review. */
export function preflightTarget(vs: Version[], platform?: string, versionString?: string): Version | null {
  return vs.find((v) => (!platform || v.platform === platform) && (versionString ? v.versionString === versionString : editable.has(v.state))) ?? null;
}

// ---------------------------------------------------------------------------
// Preflight

export interface Check { severity: Finding["severity"]; rule: string; guideline?: string; where: string; message: string; match?: string }

const limits = { name: 30, subtitle: 30, keywords: 100, promotionalText: 170, description: 4000, whatsNew: 4000 };

/** Name and subtitle: the strictest. Apple's 2.3.7 bans prices there, and "free" drew our own rejection risk. */
const titleRules: Rule[] = [price, { ...free, severity: "error", message: "Apple's 2.3.7 keeps price talk, \"free\" included, out of app names and subtitles." }, discount, otherPlatforms, placeholder, beta, kids, appleEndorsement, claims];
/** Prose fields: a price is fine in the description, the rest isn't. */
const proseRules: Rule[] = [otherPlatforms, placeholder, beta, kids, appleEndorsement, claims, comingSoon];
const keywordRules: Rule[] = [price, { ...free, message: "\"Free\" in keywords. 2.3.7 says keywords shouldn't carry pricing." }, otherPlatforms, placeholder];

/** Popular app names people stuff into keywords. 2.3.7: no trademarked terms or popular app names. */
const famousApps = ["instagram", "tiktok", "facebook", "whatsapp", "snapchat", "youtube", "netflix", "spotify", "uber", "amazon", "google", "gmail", "chatgpt", "openai", "notion", "canva", "duolingo", "zoom", "slack", "discord", "pinterest", "telegram", "twitter", "x.com", "threads", "reddit", "candy crush", "minecraft", "roblox", "fortnite", "pokemon", "wordle", "tinder", "airbnb", "paypal", "venmo", "cash app", "shopify", "microsoft", "excel", "photoshop", "lightroom", "loom", "scribe", "claude"];

function ruleChecks(rules: Rule[], text: string | undefined, where: string): Check[] {
  if (!text) return [];
  return checkLines(text.split(/\r?\n/), rules).filter((f) => f.rule !== "login-screen").map((f) => ({ severity: f.severity, rule: f.rule, guideline: f.guideline, where, message: f.message, match: f.match }));
}

function lengthCheck(field: keyof typeof limits, text: string | undefined, where: string): Check[] {
  if (!text) return [];
  const n = [...text].length;
  return n > limits[field] ? [{ severity: "error", rule: "length", where, message: `${n} characters; the limit is ${limits[field]}.` }] : [];
}

export function keywordChecks(keywords: string | undefined, name: string | undefined, subtitle: string | undefined, where: string, ownWords: string[] = []): Check[] {
  if (!keywords) return [{ severity: "warning", rule: "keywords-empty", where, message: "No keywords. Search can only find the name and subtitle." }];
  const out: Check[] = [...lengthCheck("keywords", keywords, where), ...ruleChecks(keywordRules, keywords, where)];
  const terms = keywords.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  const own = new Set(ownWords.map((w) => w.toLowerCase()));
  for (const app of famousApps) {
    if (own.has(app)) continue;
    const hit = terms.find((t) => t === app || t.split(/\s+/).includes(app));
    if (hit) out.push({ severity: "warning", rule: "trademark", guideline: "2.3.7", where, message: "Another app's name in keywords. Apple rejects trademarked terms and popular app names.", match: hit });
  }
  if (/,\s/.test(keywords)) out.push({ severity: "info", rule: "keyword-spaces", where, message: "Spaces after commas count toward the 100. Drop them for more room." });
  const titleWords = new Set(`${name ?? ""} ${subtitle ?? ""}`.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
  const repeats = terms.filter((t) => titleWords.has(t));
  if (repeats.length) out.push({ severity: "info", rule: "keyword-repeats", where, message: "Already in the name or subtitle, which search indexes anyway: " + repeats.join(", ") + "." });
  const dupes = terms.filter((t, i) => terms.indexOf(t) !== i);
  if (dupes.length) out.push({ severity: "info", rule: "keyword-repeats", where, message: "Listed twice: " + [...new Set(dupes)].join(", ") + "." });
  if (terms.includes("app") || terms.includes("apps")) out.push({ severity: "info", rule: "keyword-app", where, message: "\"app\" is a wasted keyword; every result is an app." });
  return out;
}

/** Display types App Store Connect requires at least one of, per platform. */
const requiredShots: Record<string, { label: string; any: string[] }[]> = {
  IOS: [{ label: "iPhone 6.9\" or 6.5\"", any: ["APP_IPHONE_67", "APP_IPHONE_65"] }],
  MAC_OS: [{ label: "Mac", any: ["APP_DESKTOP"] }],
  TV_OS: [{ label: "Apple TV", any: ["APP_APPLE_TV"] }],
  VISION_OS: [{ label: "Apple Vision Pro", any: ["APP_APPLE_VISION_PRO"] }],
};
const ipadShots = ["APP_IPAD_PRO_3GEN_129", "APP_IPAD_PRO_129"];

export interface Shot { id: string; fileName: string; displayType: string; locale: string; templateUrl?: string; width?: number; height?: number; state?: string; errors?: string[] }

export interface Listing {
  app: App;
  version: Version;
  appInfoLocs: { locale: string; name?: string; subtitle?: string; privacyPolicyUrl?: string }[];
  versionLocs: { id: string; locale: string; description?: string; keywords?: string; promotionalText?: string; whatsNew?: string; supportUrl?: string; marketingUrl?: string }[];
  shots: Shot[];
  review: { contactFirstName?: string; contactLastName?: string; contactPhone?: string; contactEmail?: string; demoAccountRequired?: boolean; demoAccountName?: string; hasDemoPassword: boolean; notes?: string } | null;
  hasLiveVersion: boolean;
}

export async function readListing(asc: Asc, app: App, version: Version, allVersions: Version[], opts: { locale?: string; shots?: boolean } = {}): Promise<Listing> {
  const infos = await asc.all(`/v1/apps/${app.id}/appInfos`, { "fields[appInfos]": "state,appStoreState" }, 10);
  // The app info being edited goes with an unreleased version; the live one otherwise.
  const info = infos.data.find((i) => !["READY_FOR_DISTRIBUTION", "READY_FOR_SALE", "REPLACED_WITH_NEW_INFO"].includes(i.attributes.state ?? i.attributes.appStoreState)) ?? infos.data[0];
  const appInfoLocs = info
    ? (await asc.all(`/v1/appInfos/${info.id}/appInfoLocalizations`, { "fields[appInfoLocalizations]": "locale,name,subtitle,privacyPolicyUrl" })).data.map((r) => r.attributes as Listing["appInfoLocs"][number])
    : [];
  const vl = await asc.all(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`, {
    "fields[appStoreVersionLocalizations]": "locale,description,keywords,promotionalText,whatsNew,supportUrl,marketingUrl",
  });
  let versionLocs = vl.data.map((r) => ({ id: r.id, ...(r.attributes as Omit<Listing["versionLocs"][number], "id">) }));
  if (opts.locale) versionLocs = versionLocs.filter((l) => l.locale.toLowerCase() === opts.locale!.toLowerCase());

  const shots: Shot[] = [];
  if (opts.shots !== false) {
    for (const loc of versionLocs) {
      const sets = await asc.all(`/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets`, { "fields[appScreenshotSets]": "screenshotDisplayType" }, 40);
      for (const set of sets.data) {
        const list = await asc.all(`/v1/appScreenshotSets/${set.id}/appScreenshots`, { "fields[appScreenshots]": "fileName,imageAsset,assetDeliveryState" }, 10);
        for (const s of list.data) {
          const a = s.attributes;
          shots.push({
            id: s.id, fileName: a.fileName, displayType: set.attributes.screenshotDisplayType, locale: loc.locale,
            templateUrl: a.imageAsset?.templateUrl, width: a.imageAsset?.width, height: a.imageAsset?.height,
            state: a.assetDeliveryState?.state, errors: a.assetDeliveryState?.errors?.map((e: { description?: string; code?: string }) => e.description ?? e.code),
          });
        }
        // Record an empty set so "no screenshots" is told apart from "no set".
        if (!list.data.length) shots.push({ id: "", fileName: "", displayType: set.attributes.screenshotDisplayType, locale: loc.locale });
      }
    }
  }

  const rd = await asc.one(`/v1/appStoreVersions/${version.id}/appStoreReviewDetail`, {
    "fields[appStoreReviewDetails]": "contactFirstName,contactLastName,contactPhone,contactEmail,demoAccountName,demoAccountPassword,demoAccountRequired,notes",
  });
  const review = rd
    ? (({ demoAccountPassword, ...rest }) => ({ ...rest, hasDemoPassword: !!demoAccountPassword }))(rd.attributes as Record<string, any>)
    : null;

  return { app, version, appInfoLocs, versionLocs, shots, review: review as Listing["review"], hasLiveVersion: allVersions.some((v) => v.platform === version.platform && live.has(v.state)) };
}

/** Everything about a listing that can be checked without looking at pictures. */
export function preflightChecks(l: Listing): Check[] {
  const out: Check[] = [];
  const v = l.version;
  const ownWords = `${l.app.name} ${l.app.bundleId}`.toLowerCase().split(/[^a-z0-9]+/);

  if (!v.build) out.push({ severity: "error", rule: "no-build", where: "Build", message: "No build attached to this version." });
  else {
    if (v.build.processingState && v.build.processingState !== "VALID") out.push({ severity: "error", rule: "build-state", where: "Build", message: `Build ${v.build.version} is ${v.build.processingState.toLowerCase()}.` });
    if (v.build.expired) out.push({ severity: "error", rule: "build-state", where: "Build", message: `Build ${v.build.version} has expired. Upload a new one.` });
  }
  if (!v.copyright?.trim()) out.push({ severity: "error", rule: "copyright", where: "Version", message: "No copyright line. App Store Connect won't submit without one." });

  for (const loc of l.appInfoLocs) {
    const w = `${loc.locale} name`;
    if (!loc.name?.trim()) out.push({ severity: "error", rule: "missing", where: w, message: "No app name." });
    out.push(...lengthCheck("name", loc.name, w), ...ruleChecks(titleRules, loc.name, w));
    out.push(...lengthCheck("subtitle", loc.subtitle, `${loc.locale} subtitle`), ...ruleChecks(titleRules, loc.subtitle, `${loc.locale} subtitle`));
    if (!loc.privacyPolicyUrl?.trim()) out.push({ severity: "error", rule: "privacy-url", guideline: "5.1.1", where: `${loc.locale} privacy policy`, message: "No privacy policy URL. Every app needs one." });
  }

  for (const loc of l.versionLocs) {
    const name = l.appInfoLocs.find((a) => a.locale === loc.locale) ?? l.appInfoLocs[0];
    if (!loc.description?.trim()) out.push({ severity: "error", rule: "missing", where: `${loc.locale} description`, message: "No description." });
    out.push(...lengthCheck("description", loc.description, `${loc.locale} description`), ...ruleChecks(proseRules, loc.description, `${loc.locale} description`));
    out.push(...lengthCheck("promotionalText", loc.promotionalText, `${loc.locale} promotional text`), ...ruleChecks(proseRules, loc.promotionalText, `${loc.locale} promotional text`));
    if (l.hasLiveVersion && !loc.whatsNew?.trim()) out.push({ severity: "error", rule: "missing", where: `${loc.locale} what's new`, message: "No \"What's New\" text. Updates need it." });
    out.push(...lengthCheck("whatsNew", loc.whatsNew, `${loc.locale} what's new`), ...ruleChecks(proseRules, loc.whatsNew, `${loc.locale} what's new`));
    out.push(...keywordChecks(loc.keywords, name?.name, name?.subtitle, `${loc.locale} keywords`, ownWords));
    if (!loc.supportUrl?.trim()) out.push({ severity: "error", rule: "support-url", guideline: "1.5", where: `${loc.locale} support URL`, message: "No support URL." });

    const shots = l.shots.filter((s) => s.locale === loc.locale);
    const types = new Set(shots.filter((s) => s.id).map((s) => s.displayType));
    for (const req of requiredShots[v.platform] ?? []) {
      if (!req.any.some((t) => types.has(t))) out.push({ severity: "error", rule: "screenshots-missing", guideline: "2.3.3", where: `${loc.locale} screenshots`, message: `No ${req.label} screenshots.` });
    }
    if (v.platform === "IOS" && [...types].some((t) => t.startsWith("APP_IPAD")) && !ipadShots.some((t) => types.has(t))) {
      out.push({ severity: "error", rule: "screenshots-missing", guideline: "2.3.3", where: `${loc.locale} screenshots`, message: "iPad screenshots, but none at 13\". App Store Connect needs the 13\" set." });
    }
    for (const s of shots.filter((s) => s.id && s.state && s.state !== "COMPLETE")) {
      out.push({ severity: "error", rule: "screenshot-upload", where: `${loc.locale} ${s.fileName}`, message: s.state === "FAILED" ? "Upload failed" + (s.errors?.length ? `: ${s.errors.join("; ")}` : ".") : "Upload not finished." });
    }
  }

  if (!l.review) out.push({ severity: "error", rule: "review-contact", where: "App Review information", message: "No App Review contact details." });
  else {
    const r = l.review;
    const missing = [["first name", r.contactFirstName], ["last name", r.contactLastName], ["phone", r.contactPhone], ["email", r.contactEmail]].filter(([, x]) => !x?.toString().trim()).map(([k]) => k);
    if (missing.length) out.push({ severity: "error", rule: "review-contact", where: "App Review information", message: "Contact is missing: " + missing.join(", ") + "." });
    if (r.demoAccountRequired && (!r.demoAccountName?.trim() || !r.hasDemoPassword)) {
      out.push({ severity: "error", rule: "demo-account", guideline: "2.1", where: "App Review information", message: "Sign-in is marked required but the demo account is incomplete. Reviewers reject what they can't get into." });
    }
  }
  return out;
}

/** Check that support, marketing and privacy URLs answer. A dead support link is a 1.5 rejection. */
export async function urlChecks(l: Listing, timeoutMs = 5000): Promise<Check[]> {
  const urls = new Map<string, string>();
  for (const loc of l.versionLocs) {
    if (loc.supportUrl) urls.set(loc.supportUrl, "support URL");
    if (loc.marketingUrl) urls.set(loc.marketingUrl, "marketing URL");
  }
  for (const loc of l.appInfoLocs) if (loc.privacyPolicyUrl) urls.set(loc.privacyPolicyUrl, "privacy policy");
  const out: Check[] = [];
  await Promise.all([...urls].map(async ([url, label]) => {
    let u: URL;
    try { u = new URL(url); } catch { out.push({ severity: "error", rule: "url", where: label, message: `Not a valid URL: ${url}` }); return; }
    if (u.protocol !== "https:" && u.protocol !== "http:") { out.push({ severity: "error", rule: "url", where: label, message: `Not a web address: ${url}` }); return; }
    try {
      const res = await fetch(u, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": "shotcheck-connector (+https://github.com/michaeljbeckman/shotcheck)" } });
      await res.body?.cancel();
      if (res.status >= 400) out.push({ severity: "error", rule: "url", guideline: label === "support URL" ? "1.5" : undefined, where: label, message: `${url} answers ${res.status}. Reviewers open it.` });
    } catch {
      out.push({ severity: "warning", rule: "url", where: label, message: `${url} didn't answer within ${timeoutMs / 1000} seconds.` });
    }
  }));
  return out;
}
