// OAuth 2.1 for Claude, without a database. Clients (DCR), codes and tokens are all sealed with TOKEN_KEY.
// Claude registers by DCR or presents a Client ID Metadata Document; it always sends S256 PKCE.

import { Asc, AscError, normalizeKey, type Credentials } from "./asc.ts";
import { open, same, seal, sha256b64url } from "./crypto.ts";
import { authorizePage, messagePage } from "./page.ts";

export interface Env {
  TOKEN_KEY: string;
  ASC_BASE?: string;
  /** Comma-separated image origins allowed besides Apple's CDN (tests only). */
  IMAGE_HOSTS?: string;
}

export const ACCESS_TTL = 3600;
export const REFRESH_TTL = 180 * 86400;
const CODE_TTL = 300;
export const SCOPE = "appstoreconnect.read";

type Creds = { i: string; k: string; p: string };
export const toCreds = (c: Creds): Credentials => ({ issuer: c.i, keyId: c.k, privateKey: c.p });

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const oauthError = (error: string, description: string, status = 400) => json({ error, error_description: description }, status);
const html = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    },
  });

export function protectedResource(origin: string) {
  return json({
    resource: origin + "/mcp",
    authorization_servers: [origin],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "shotcheck for App Store Connect",
  });
}

export function authServer(origin: string) {
  return json({
    issuer: origin,
    authorization_endpoint: origin + "/authorize",
    token_endpoint: origin + "/token",
    registration_endpoint: origin + "/register",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    scopes_supported: [SCOPE],
  });
}

function isLoopback(u: URL) {
  return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]");
}

function okRedirect(raw: string): boolean {
  try {
    const u = new URL(raw);
    return !u.hash && (u.protocol === "https:" || isLoopback(u));
  } catch {
    return false;
  }
}

/** Registered URIs match exactly, except loopback ones, which match on any port (RFC 8252 7.3; Claude Code needs it for localhost too). */
export function redirectMatches(registered: string[], given: string): boolean {
  if (registered.includes(given)) return true;
  let g: URL;
  try { g = new URL(given); } catch { return false; }
  if (!isLoopback(g)) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return isLoopback(u) && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search;
    } catch { return false; }
  });
}

export async function register(req: Request, env: Env): Promise<Response> {
  let body: { redirect_uris?: unknown; client_name?: unknown; token_endpoint_auth_method?: unknown };
  try { body = await req.json(); } catch { return oauthError("invalid_client_metadata", "Send client metadata as JSON."); }
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((u) => typeof u === "string" && okRedirect(u))) {
    return oauthError("invalid_redirect_uri", "redirect_uris must be https or loopback URLs.");
  }
  const name = typeof body.client_name === "string" ? body.client_name.slice(0, 80) : "An app";
  const now = Math.floor(Date.now() / 1000);
  const client_id = await seal(env.TOKEN_KEY, { typ: "client", ru: uris, n: name });
  return json({
    client_id, client_id_issued_at: now, client_name: name, redirect_uris: uris,
    token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
  }, 201);
}

interface Client { name: string; redirectUris: string[] }

/** A DCR client we sealed, or a Client ID Metadata Document at an https URL. */
async function resolveClient(env: Env, clientId: string): Promise<Client | null> {
  const sealed = await open<{ typ: string; ru: string[]; n: string }>(env.TOKEN_KEY, "client", clientId);
  if (sealed) return { name: sealed.n, redirectUris: sealed.ru };
  let u: URL;
  try { u = new URL(clientId); } catch { return null; }
  if (u.protocol !== "https:" || u.pathname === "/") return null;
  try {
    const res = await fetch(u, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > 20000) return null;
    const doc = JSON.parse(text) as { client_id?: string; redirect_uris?: string[]; client_name?: string };
    if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null;
    return { name: (doc.client_name ?? u.hostname).slice(0, 80), redirectUris: doc.redirect_uris.filter((r) => typeof r === "string") };
  } catch {
    return null;
  }
}

const authParams = ["client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "resource", "scope", "response_type"] as const;

/** Check an authorization request. Errors before the redirect URI is trusted are shown, not redirected. */
async function checkAuthRequest(env: Env, origin: string, p: Record<string, string>): Promise<{ client: Client } | { page: Response } | { redirect: Response }> {
  const client = p.client_id ? await resolveClient(env, p.client_id) : null;
  if (!client) return { page: html(messagePage("Can't connect", "This connection request came from an app this server doesn't recognize. Start again from Claude."), 400) };
  if (!p.redirect_uri || !redirectMatches(client.redirectUris, p.redirect_uri)) {
    return { page: html(messagePage("Can't connect", "This request's return address isn't one the app registered. Start again from Claude."), 400) };
  }
  const back = (error: string, description: string) => {
    const u = new URL(p.redirect_uri);
    u.searchParams.set("error", error);
    u.searchParams.set("error_description", description);
    if (p.state) u.searchParams.set("state", p.state);
    u.searchParams.set("iss", origin);
    return { redirect: Response.redirect(u.toString(), 302) };
  };
  if (p.response_type !== "code") return back("unsupported_response_type", "Only response_type=code.");
  if (!p.code_challenge || p.code_challenge_method !== "S256") return back("invalid_request", "PKCE with S256 is required.");
  if (p.resource && p.resource.replace(/\/$/, "") !== origin + "/mcp") return back("invalid_target", "Unknown resource.");
  return { client };
}

export async function authorizeGet(req: Request, env: Env, origin: string): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const p: Record<string, string> = {};
  for (const k of authParams) { const v = q.get(k); if (v !== null) p[k] = v; }
  const r = await checkAuthRequest(env, origin, p);
  if ("page" in r) return r.page;
  if ("redirect" in r) return r.redirect;
  return html(authorizePage({ client: r.client.name, redirectHost: new URL(p.redirect_uri).host, hidden: p }));
}

export async function authorizePost(req: Request, env: Env, origin: string): Promise<Response> {
  let form: FormData;
  try { form = await req.formData(); } catch { return html(messagePage("Can't connect", "That form didn't arrive whole. Go back and try again."), 400); }
  const p: Record<string, string> = {};
  for (const k of authParams) { const v = form.get(k); if (typeof v === "string") p[k] = v; }
  const r = await checkAuthRequest(env, origin, p);
  if ("page" in r) return r.page;
  if ("redirect" in r) return r.redirect;

  const issuer = String(form.get("issuer") ?? "").trim();
  const keyId = String(form.get("key_id") ?? "").trim();
  let pem = String(form.get("private_key") ?? "").trim();
  const file = form.get("key_file");
  if (!pem && file && typeof file !== "string" && file.size > 0 && file.size < 10000) pem = (await file.text()).trim();

  const again = (error: string) => html(authorizePage({ client: r.client.name, redirectHost: new URL(p.redirect_uri).host, hidden: p, issuer, keyId, error }), 400);
  if (issuer && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issuer)) return again("The Issuer ID is the long ID with dashes shown above the keys list.");
  if (!/^[A-Z0-9]{10}$/i.test(keyId)) return again("The Key ID is the 10-character ID next to the key.");
  if (!pem.includes("PRIVATE KEY")) return again("Add the private key: choose the AuthKey_….p8 file or paste its contents.");

  const creds: Credentials = { issuer, keyId: keyId.toUpperCase(), privateKey: normalizeKey(pem) };
  try {
    await new Asc(creds, env.ASC_BASE).get("/v1/apps", { limit: 1, "fields[apps]": "name" });
  } catch (e) {
    if (e instanceof AscError && e.status === 401) return again("Apple didn't accept this key. Check the Issuer ID, Key ID and that the key matches, and that it hasn't been revoked.");
    if (e instanceof AscError && e.status === 403) return again("This key's role can't read apps. Use a key with the Developer or App Manager role.");
    if (e instanceof AscError) return again(e.message);
    return again("Couldn't reach App Store Connect. Try again in a moment.");
  }

  const code = await seal(env.TOKEN_KEY, {
    typ: "code", exp: Math.floor(Date.now() / 1000) + CODE_TTL,
    cid: p.client_id, ru: p.redirect_uri, cc: p.code_challenge, c: { i: creds.issuer, k: creds.keyId, p: creds.privateKey },
  });
  const u = new URL(p.redirect_uri);
  u.searchParams.set("code", code);
  if (p.state) u.searchParams.set("state", p.state);
  u.searchParams.set("iss", origin);
  return new Response(null, { status: 302, headers: { location: u.toString(), "cache-control": "no-store" } });
}

async function issue(env: Env, origin: string, cid: string, c: Creds): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  const aud = origin + "/mcp";
  return json({
    access_token: await seal(env.TOKEN_KEY, { typ: "access", exp: now + ACCESS_TTL, aud, c }),
    token_type: "Bearer",
    expires_in: ACCESS_TTL,
    refresh_token: await seal(env.TOKEN_KEY, { typ: "refresh", exp: now + REFRESH_TTL, aud, cid, c }),
    scope: SCOPE,
  });
}

export async function token(req: Request, env: Env, origin: string): Promise<Response> {
  let form: URLSearchParams;
  try {
    const type = req.headers.get("content-type") ?? "";
    form = type.includes("application/json") ? new URLSearchParams(await req.json() as Record<string, string>) : new URLSearchParams(await req.text());
  } catch { return oauthError("invalid_request", "Send a form-encoded token request."); }
  const grant = form.get("grant_type");

  if (grant === "authorization_code") {
    const code = await open<{ typ: string; cid: string; ru: string; cc: string; c: Creds }>(env.TOKEN_KEY, "code", form.get("code"));
    if (!code) return oauthError("invalid_grant", "The code is invalid or expired.");
    const cid = form.get("client_id");
    if (cid && cid !== code.cid) return oauthError("invalid_grant", "The code was issued to another client.");
    if (form.get("redirect_uri") && form.get("redirect_uri") !== code.ru) return oauthError("invalid_grant", "redirect_uri doesn't match.");
    const verifier = form.get("code_verifier") ?? "";
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !same(await sha256b64url(verifier), code.cc)) return oauthError("invalid_grant", "PKCE verification failed.");
    return issue(env, origin, code.cid, code.c);
  }

  if (grant === "refresh_token") {
    const rt = await open<{ typ: string; aud: string; cid: string; c: Creds }>(env.TOKEN_KEY, "refresh", form.get("refresh_token"));
    if (!rt || rt.aud !== origin + "/mcp") return oauthError("invalid_grant", "The refresh token is invalid or expired.");
    const cid = form.get("client_id");
    if (cid && cid !== rt.cid) return oauthError("invalid_grant", "The refresh token was issued to another client.");
    return issue(env, origin, rt.cid, rt.c);
  }

  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

/** The App Store Connect credentials in a bearer token, or null. */
export async function bearer(req: Request, env: Env, origin: string): Promise<Credentials | null> {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  if (!m) return null;
  const t = await open<{ typ: string; aud: string; c: Creds }>(env.TOKEN_KEY, "access", m[1]);
  if (!t || t.aud !== origin + "/mcp") return null;
  return toCreds(t.c);
}

export function unauthorized(origin: string, description = "Connect App Store Connect first."): Response {
  return new Response(JSON.stringify({ error: "invalid_token", error_description: description }), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="${SCOPE}"`,
    },
  });
}
