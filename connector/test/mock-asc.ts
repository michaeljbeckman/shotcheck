// A stand-in for api.appstoreconnect.apple.com. It checks what a real one would: an ES256 token signed by the
// right key, and only query parameters and values Apple's OpenAPI spec allows (test/fixtures/asc-spec.json).

import { createServer } from "node:http";
import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";

const spec = JSON.parse(readFileSync(new URL("./fixtures/asc-spec.json", import.meta.url), "utf8")).paths as Record<string, Record<string, { enum?: string[]; max?: number; required?: boolean }>>;
const fixtures = new URL("../../Tests/Fixtures/", import.meta.url);

export interface Logged { method: string; path: string; query: Record<string, string>; problem?: string }

type R = { type: string; id: string; attributes: Record<string, unknown>; relationships?: Record<string, unknown> };

function world(base: string) {
  const shot = (id: string, file: string, fixture: string, state = "COMPLETE") => ({
    type: "appScreenshots", id,
    attributes: {
      fileName: file,
      imageAsset: { templateUrl: `${base}/img/${fixture}/{w}x{h}bb.{f}`, width: 2880, height: 1800 },
      assetDeliveryState: state === "FAILED" ? { state, errors: [{ code: "IMAGE_INCORRECT_DIMENSIONS", description: "The dimensions of one or more screenshots are wrong." }] } : { state },
    },
  });
  return {
    apps: [
      { type: "apps", id: "6740000001", attributes: { name: "Moonwalk - Walk Through It", bundleId: "com.lunarpebble.moonwalk", sku: "MOONWALK", primaryLocale: "en-US" } },
      { type: "apps", id: "6740000002", attributes: { name: "Pretzel", bundleId: "com.lunarpebble.pretzel", sku: "PRETZEL", primaryLocale: "en-US" } },
      { type: "apps", id: "6740000003", attributes: { name: "Pretzel Party", bundleId: "com.lunarpebble.pretzelparty", sku: "PARTY", primaryLocale: "en-US" } },
    ],
    versions: {
      "6740000001": [
        { type: "appStoreVersions", id: "v-mw-ios-11", attributes: { platform: "IOS", versionString: "1.1", appStoreState: "PENDING_DEVELOPER_RELEASE", appVersionState: "PENDING_DEVELOPER_RELEASE", releaseType: "MANUAL", createdDate: "2026-11-29T19:00:00Z", copyright: "2026 Lunar Pebble LLC" }, relationships: { build: { data: { type: "builds", id: "b44" } } } },
        { type: "appStoreVersions", id: "v-mw-ios-10", attributes: { platform: "IOS", versionString: "1.0", appStoreState: "READY_FOR_SALE", appVersionState: "READY_FOR_DISTRIBUTION", releaseType: "MANUAL", createdDate: "2026-10-01T19:00:00Z", copyright: "2026 Lunar Pebble LLC" }, relationships: { build: { data: { type: "builds", id: "b30" } } } },
        { type: "appStoreVersions", id: "v-mw-mac-12", attributes: { platform: "MAC_OS", versionString: "1.2", appStoreState: "PREPARE_FOR_SUBMISSION", appVersionState: "PREPARE_FOR_SUBMISSION", releaseType: "AFTER_APPROVAL", createdDate: "2026-12-09T19:00:00Z", copyright: "2026 Lunar Pebble LLC" }, relationships: { build: { data: { type: "builds", id: "b45" } } } },
        { type: "appStoreVersions", id: "v-mw-mac-11", attributes: { platform: "MAC_OS", versionString: "1.1", appStoreState: "READY_FOR_SALE", appVersionState: "READY_FOR_DISTRIBUTION", releaseType: "MANUAL", createdDate: "2026-11-29T19:00:00Z", copyright: "2026 Lunar Pebble LLC" }, relationships: { build: { data: { type: "builds", id: "b43" } } } },
      ],
      "6740000002": [
        { type: "appStoreVersions", id: "v-pz-16", attributes: { platform: "IOS", versionString: "1.6", appStoreState: "PREPARE_FOR_SUBMISSION", appVersionState: "PREPARE_FOR_SUBMISSION", releaseType: "AFTER_APPROVAL", createdDate: "2026-12-08T19:00:00Z", copyright: "2026 Lunar Pebble LLC" }, relationships: { build: { data: { type: "builds", id: "p25" } } } },
        { type: "appStoreVersions", id: "v-pz-15", attributes: { platform: "IOS", versionString: "1.5", appStoreState: "REJECTED", appVersionState: "REJECTED", releaseType: "AFTER_APPROVAL", createdDate: "2026-11-20T19:00:00Z", copyright: "2026 Lunar Pebble LLC" }, relationships: { build: { data: { type: "builds", id: "p23" } } } },
      ],
      "6740000003": [],
    } as Record<string, R[]>,
    builds: {
      b44: { version: "44", processingState: "VALID", uploadedDate: "2026-12-04T20:00:00Z", expired: false },
      b30: { version: "30", processingState: "VALID", expired: false },
      b45: { version: "45", processingState: "VALID", expired: false },
      b43: { version: "43", processingState: "VALID", expired: false },
      p25: { version: "25", processingState: "VALID", expired: false },
      p23: { version: "23", processingState: "VALID", expired: false },
    } as Record<string, Record<string, unknown>>,
    submissions: [
      { type: "reviewSubmissions", id: "s1", attributes: { platform: "IOS", state: "COMPLETE", submittedDate: "2026-12-04T21:04:00Z", app: "6740000001" }, items: [{ id: "i1", state: "APPROVED", version: "v-mw-ios-11" }] },
      { type: "reviewSubmissions", id: "s0", attributes: { platform: "IOS", state: "COMPLETE", submittedDate: "2026-11-29T19:15:00Z", app: "6740000001" }, items: [{ id: "i0", state: "REJECTED", version: "v-mw-ios-11" }] },
      { type: "reviewSubmissions", id: "s2", attributes: { platform: "IOS", state: "UNRESOLVED_ISSUES", submittedDate: "2026-11-25T10:00:00Z", app: "6740000002" }, items: [{ id: "i2", state: "REJECTED", version: "v-pz-15" }] },
    ],
    appInfos: {
      "6740000001": [
        { type: "appInfos", id: "ai-mw-live", attributes: { state: "READY_FOR_DISTRIBUTION", appStoreState: "READY_FOR_SALE" } },
        { type: "appInfos", id: "ai-mw-edit", attributes: { state: "PREPARE_FOR_SUBMISSION", appStoreState: "PREPARE_FOR_SUBMISSION" } },
      ],
      "6740000002": [{ type: "appInfos", id: "ai-pz", attributes: { state: "PREPARE_FOR_SUBMISSION", appStoreState: "PREPARE_FOR_SUBMISSION" } }],
    } as Record<string, R[]>,
    appInfoLocs: {
      "ai-mw-edit": [{ type: "appInfoLocalizations", id: "ail-mw", attributes: { locale: "en-US", name: "Moonwalk - Walk Through It", subtitle: "Walk through anything. Free", privacyPolicyUrl: `${base}/ok` } }],
      "ai-mw-live": [{ type: "appInfoLocalizations", id: "ail-mw-live", attributes: { locale: "en-US", name: "Moonwalk - Walk Through It", subtitle: "Walk through anything", privacyPolicyUrl: `${base}/ok` } }],
      "ai-pz": [{ type: "appInfoLocalizations", id: "ail-pz", attributes: { locale: "en-US", name: "Pretzel", subtitle: "Twist rows into place", privacyPolicyUrl: `${base}/ok` } }],
    } as Record<string, R[]>,
    versionLocs: {
      "v-mw-mac-12": [{ type: "appStoreVersionLocalizations", id: "vl-mw-mac", attributes: { locale: "en-US", description: "Press Record and Moonwalk writes the guide.\nAlso on Android soon.", keywords: "guide, tutorial, scribe, app, walk", promotionalText: "Walk through anything.", whatsNew: "Coming soon: teams.", supportUrl: `${base}/ok`, marketingUrl: `${base}/gone` } }],
      "v-pz-16": [{ type: "appStoreVersionLocalizations", id: "vl-pz", attributes: { locale: "en-US", description: "A puzzle about twisting rows until they line up.", keywords: "puzzle,brain,daily,logic,grid", promotionalText: "", whatsNew: "Smoother boards and a daily puzzle.", supportUrl: `${base}/ok`, marketingUrl: null } }],
    } as Record<string, R[]>,
    shotSets: {
      "vl-mw-mac": [{ type: "appScreenshotSets", id: "ss-mac", attributes: { screenshotDisplayType: "APP_DESKTOP" } }],
      "vl-pz": [
        { type: "appScreenshotSets", id: "ss-pz-67", attributes: { screenshotDisplayType: "APP_IPHONE_67" } },
        { type: "appScreenshotSets", id: "ss-pz-ipad", attributes: { screenshotDisplayType: "APP_IPAD_PRO_3GEN_129" } },
      ],
    } as Record<string, R[]>,
    shots: {
      "ss-mac": [shot("sh1", "05-pay-once.png", "rejected-price.png"), shot("sh2", "01-record.png", "clean.png"), shot("sh3", "06-broken.png", "clean.png", "FAILED")],
      "ss-pz-67": [shot("sh4", "01-board.png", "clean.png")],
      "ss-pz-ipad": [shot("sh5", "01-board-ipad.png", "clean.png")],
    } as Record<string, R[]>,
    reviewDetails: {
      "v-mw-mac-12": { type: "appStoreReviewDetails", id: "rd1", attributes: { contactFirstName: "Jane", contactLastName: "Appleseed", contactPhone: "+1 555 0100", contactEmail: "review@example.com", demoAccountRequired: true, demoAccountName: "demo@example.com", demoAccountPassword: null, notes: "" } },
      "v-pz-16": { type: "appStoreReviewDetails", id: "rd2", attributes: { contactFirstName: "Jane", contactLastName: "Appleseed", contactPhone: "+1 555 0100", contactEmail: "review@example.com", demoAccountRequired: false, demoAccountName: null, demoAccountPassword: null, notes: "" } },
    } as Record<string, R>,
  };
}

function b64urlDecode(s: string) { return Buffer.from(s, "base64url"); }

/** Check an App Store Connect bearer token the way Apple documents it. Returns a problem, or null. */
function checkJwt(auth: string | undefined, key: KeyObject, keyId: string, issuer: string): string | null {
  const m = /^Bearer (.+)$/.exec(auth ?? "");
  if (!m) return "no bearer token";
  const [h, p, s] = m[1].split(".");
  const header = JSON.parse(b64urlDecode(h).toString());
  const payload = JSON.parse(b64urlDecode(p).toString());
  if (header.alg !== "ES256" || header.typ !== "JWT") return "header must be ES256 JWT";
  if (header.kid !== keyId) return "wrong kid";
  if (issuer ? payload.iss !== issuer : payload.sub !== "user") return "wrong iss/sub";
  if (payload.aud !== "appstoreconnect-v1") return "wrong aud";
  const now = Date.now() / 1000;
  if (payload.exp <= now || payload.exp - payload.iat > 1200 || payload.iat > now + 60) return "bad lifetime";
  const ok = verify("sha256", Buffer.from(h + "." + p), { key, dsaEncoding: "ieee-p1363" }, b64urlDecode(s));
  return ok ? null : "bad signature";
}

function matchSpec(path: string): string | null {
  for (const t of Object.keys(spec)) {
    const re = new RegExp("^" + t.replace(/\{id\}/g, "[^/]+") + "$");
    if (re.test(path)) return t;
  }
  return null;
}

function checkQuery(template: string, q: URLSearchParams): string | null {
  const allowed = spec[template];
  for (const [k, v] of q) {
    if (k === "cursor") continue; // Apple's own links.next carry it.
    const rule = allowed[k];
    if (!rule) return `parameter ${k} not allowed on ${template}`;
    if (rule.enum) for (const part of v.split(",")) if (!rule.enum.includes(part)) return `${k}=${part} not allowed on ${template}`;
    if (rule.max && Number(v) > rule.max) return `${k}=${v} over ${rule.max}`;
  }
  for (const [k, rule] of Object.entries(allowed)) if (rule.required && !q.has(k)) return `${k} is required on ${template}`;
  return null;
}

/** What a Sales-role key can read, as checked against the real API on Dec 10, 2026. */
const salesReadable = new Set(["/v1/apps", "/v1/apps/{id}/appStoreVersions"]);

export async function startMockAsc(opts: { publicKeyPem: string; keyId: string; issuer: string }) {
  const state = { role: "DEVELOPER" as "DEVELOPER" | "SALES" };
  const key = createPublicKey(opts.publicKeyPem);
  const log: Logged[] = [];
  let base = "";
  let W: ReturnType<typeof world>;
  const server = createServer((req, res) => {
    const url = new URL(req.url!, base);
    const send = (status: number, body: unknown, type = "application/json") => {
      res.writeHead(status, { "content-type": type });
      res.end(type === "application/json" ? JSON.stringify(body) : (body as Buffer));
    };
    // Not the API: support pages and Apple's image CDN.
    if (url.pathname === "/ok") return send(200, "<p>ok</p>", "text/html");
    if (url.pathname === "/gone") return send(404, "gone", "text/plain");
    if (url.pathname.startsWith("/img/")) {
      const [, , file, size] = url.pathname.split("/");
      if (!/^\d+x\d+bb\.jpg$/.test(size)) return send(400, "bad size", "text/plain");
      return send(200, readFileSync(new URL(file, fixtures)), "image/png");
    }

    const entry: Logged = { method: req.method!, path: url.pathname, query: Object.fromEntries(url.searchParams) };
    log.push(entry);
    const fail = (status: number, problem: string) => { entry.problem = problem; send(status, { errors: [{ status: String(status), title: problem, detail: problem }] }); };
    if (req.method !== "GET") return fail(405, "only GET expected");
    const jwtProblem = checkJwt(req.headers.authorization, key, opts.keyId, opts.issuer);
    if (jwtProblem) return send(401, { errors: [{ status: "401", code: "NOT_AUTHORIZED", title: "Authentication credentials are missing or invalid.", detail: jwtProblem }] });
    const template = matchSpec(url.pathname);
    if (!template) return fail(404, "unknown path " + url.pathname);
    if (state.role === "SALES" && !salesReadable.has(template)) {
      return send(403, { errors: [{ status: "403", code: "FORBIDDEN_ERROR", title: "This request is forbidden for security reasons", detail: "The API key in use does not allow this request" }] });
    }
    const qp = checkQuery(template, url.searchParams);
    if (qp) return fail(400, qp);

    const id = url.pathname.split("/")[3];
    const list = (data: R[], extra: object = {}) => send(200, { data, links: { self: url.toString() }, ...extra });
    switch (template) {
      case "/v1/apps": {
        // Two per page, to exercise links.next.
        const start = Number(url.searchParams.get("cursor") ?? 0);
        const size = Math.min(Number(url.searchParams.get("limit") ?? 50), 2);
        const page = W.apps.slice(start, start + size);
        const next = start + size < W.apps.length ? `${base}/v1/apps?cursor=${start + size}&limit=${size}&fields%5Bapps%5D=${encodeURIComponent(url.searchParams.get("fields[apps]") ?? "")}` : undefined;
        return send(200, { data: page, links: { self: url.toString(), ...(next ? { next } : {}) } });
      }
      case "/v1/apps/{id}/appStoreVersions": {
        let vs = W.versions[id] ?? [];
        const pf = url.searchParams.get("filter[platform]");
        if (pf) vs = vs.filter((v) => v.attributes.platform === pf);
        const included = url.searchParams.get("include") === "build"
          ? vs.map((v) => (v.relationships as any).build.data.id).map((b: string) => ({ type: "builds", id: b, attributes: W.builds[b] }))
          : [];
        return list(vs, { included });
      }
      case "/v1/reviewSubmissions": {
        const subs = W.submissions.filter((s) => s.attributes.app === url.searchParams.get("filter[app]"));
        const data = subs.map((s) => ({ type: s.type, id: s.id, attributes: { platform: s.attributes.platform, state: s.attributes.state, submittedDate: s.attributes.submittedDate }, relationships: { items: { data: s.items.map((i) => ({ type: "reviewSubmissionItems", id: i.id })) } } }));
        const included = subs.flatMap((s) => s.items.map((i) => ({ type: "reviewSubmissionItems", id: i.id, attributes: { state: i.state }, relationships: { appStoreVersion: { data: { type: "appStoreVersions", id: i.version } } } })));
        return list(data, { included });
      }
      case "/v1/apps/{id}/appInfos": return list(W.appInfos[id] ?? []);
      case "/v1/appInfos/{id}/appInfoLocalizations": return list(W.appInfoLocs[id] ?? []);
      case "/v1/appStoreVersions/{id}/appStoreVersionLocalizations": return list(W.versionLocs[id] ?? []);
      case "/v1/appStoreVersionLocalizations/{id}/appScreenshotSets": return list(W.shotSets[id] ?? []);
      case "/v1/appScreenshotSets/{id}/appScreenshots": return list(W.shots[id] ?? []);
      case "/v1/appStoreVersions/{id}/appStoreReviewDetail": {
        const d = W.reviewDetails[id];
        return d ? send(200, { data: d }) : fail(404, "no review detail");
      }
    }
    return fail(404, "unhandled");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  W = world(base);
  return { url: base, log, state, close: () => new Promise<void>((r) => server.close(() => r())) };
}
