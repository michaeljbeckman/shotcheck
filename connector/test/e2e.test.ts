// End to end: OAuth the way Claude does it, then every tool through the official MCP client,
// against a mock App Store Connect that checks signatures and Apple's own parameter spec.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { startMockAsc } from "./mock-asc.ts";
import { serve } from "../src/node.ts";
import { spawn } from "node:child_process";

const ISSUER = "69a6de7e-1111-47e3-e053-5b8c7c11a4d1";
const KEY_ID = "2X9R4HXF34";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const otherPem = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

let asc: Awaited<ReturnType<typeof startMockAsc>>;
let srv: Awaited<ReturnType<typeof serve>>;

before(async () => {
  asc = await startMockAsc({ publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(), keyId: KEY_ID, issuer: ISSUER });
  const env = { TOKEN_KEY: randomBytes(32).toString("base64url"), ASC_BASE: asc.url, IMAGE_HOSTS: asc.url };
  // TARGET=workerd runs the same tests against the Cloudflare Workers runtime (wrangler dev) instead of Node.
  srv = process.env.TARGET === "workerd" ? await workerd(env) : await serve(env);
});
after(async () => { await srv.close(); await asc.close(); });

async function workerd(env: Record<string, string>) {
  const port = 8790 + Math.floor(Math.random() * 100);
  const args = ["wrangler", "dev", "--port", String(port), "--ip", "127.0.0.1", ...Object.entries(env).flatMap(([k, v]) => ["--var", `${k}:${v}`])];
  const child = spawn("npx", args, { stdio: "ignore", detached: true });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(url + "/.well-known/oauth-authorization-server")).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return { url, close: async () => { try { process.kill(-child.pid!); } catch { /* gone */ } } };
}

const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

async function registerClient(redirect = CALLBACK) {
  const r = await fetch(srv.url + "/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: [redirect] }) });
  assert.equal(r.status, 201);
  return (await r.json()).client_id as string;
}

function authorizeUrl(clientId: string, challenge: string, redirect = CALLBACK) {
  const u = new URL(srv.url + "/authorize");
  u.search = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "st4te", resource: srv.url + "/mcp", scope: "appstoreconnect.read" }).toString();
  return u;
}

/** Fill in the authorize form the way a person would: the hidden fields from the page, plus the key. */
async function submitForm(pageUrl: URL, fields: Record<string, string>, file?: string): Promise<Response> {
  const page = await (await fetch(pageUrl)).text();
  const form = new FormData();
  for (const m of page.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) form.set(m[1], m[2].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  if (file) form.set("key_file", new Blob([file]), "AuthKey_" + KEY_ID + ".p8");
  return fetch(srv.url + "/authorize", { method: "POST", body: form, redirect: "manual" });
}

async function tokenRequest(body: Record<string, string>) {
  return fetch(srv.url + "/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
}

async function signIn(): Promise<{ access: string; refresh: string; clientId: string }> {
  const clientId = await registerClient();
  const { verifier, challenge } = pkce();
  const res = await submitForm(authorizeUrl(clientId, challenge), { issuer: ISSUER, key_id: KEY_ID }, pem);
  assert.equal(res.status, 302);
  const back = new URL(res.headers.get("location")!);
  const t = await tokenRequest({ grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: verifier, client_id: clientId, redirect_uri: CALLBACK });
  assert.equal(t.status, 200);
  const j = await t.json();
  return { access: j.access_token, refresh: j.refresh_token, clientId };
}

async function connect(access: string) {
  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(srv.url + "/mcp"), { requestInit: { headers: { authorization: "Bearer " + access } } }));
  return client;
}

const textOf = (r: any) => r.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");

test("discovery: 401 points at the metadata, and the metadata points at us", async () => {
  const r = await fetch(srv.url + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(r.status, 401);
  const wa = r.headers.get("www-authenticate")!;
  assert.match(wa, /resource_metadata="([^"]+)"/);
  const prm = await (await fetch(/resource_metadata="([^"]+)"/.exec(wa)![1])).json();
  assert.equal(prm.resource, srv.url + "/mcp");
  const as = await (await fetch(prm.authorization_servers[0] + "/.well-known/oauth-authorization-server")).json();
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.ok(as.registration_endpoint && as.token_endpoint_auth_methods_supported.includes("none") && as.client_id_metadata_document_supported);
});

test("authorize page names the app and where it returns", async () => {
  const id = await registerClient();
  const r = await fetch(authorizeUrl(id, pkce().challenge));
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Claude \(claude\.ai\)/);
  assert.match(r.headers.get("content-security-policy")!, /frame-ancestors 'none'/);
});

test("authorize refuses an unregistered return address without redirecting", async () => {
  const id = await registerClient();
  const r = await fetch(authorizeUrl(id, pkce().challenge, "https://evil.example/cb"), { redirect: "manual" });
  assert.equal(r.status, 400);
  const r2 = await fetch(authorizeUrl("client.forged.token", pkce().challenge), { redirect: "manual" });
  assert.equal(r2.status, 400);
});

test("loopback redirects match on any port (Claude Code)", async () => {
  const id = await registerClient("http://localhost/callback");
  const { challenge } = pkce();
  const r = await fetch(authorizeUrl(id, challenge, "http://localhost:3118/callback"));
  assert.equal(r.status, 200);
});

test("a bad key is caught on the form, in plain words", async () => {
  const id = await registerClient();
  const u = authorizeUrl(id, pkce().challenge);
  let r = await submitForm(u, { issuer: ISSUER, key_id: "short", private_key: pem });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /10-character/);
  r = await submitForm(u, { issuer: ISSUER, key_id: KEY_ID, private_key: otherPem });
  assert.equal(r.status, 400);
  const html = await r.text();
  assert.match(html, /Apple didn(&#39;|')t accept this key/);
  assert.ok(!html.includes("PRIVATE KEY-----\nMI"), "the key isn't echoed back");
  r = await submitForm(u, { issuer: ISSUER, key_id: KEY_ID, private_key: "-----BEGIN PRIVATE KEY-----\nnot a key\n-----END PRIVATE KEY-----" });
  assert.equal(r.status, 400);
});

test("token endpoint: PKCE, client binding, refresh, and junk", async () => {
  const clientId = await registerClient();
  const { verifier, challenge } = pkce();
  const res = await submitForm(authorizeUrl(clientId, challenge), { issuer: ISSUER, key_id: KEY_ID, private_key: pem });
  assert.equal(res.status, 302);
  const back = new URL(res.headers.get("location")!);
  assert.equal(back.origin + back.pathname, CALLBACK);
  assert.equal(back.searchParams.get("state"), "st4te");
  const code = back.searchParams.get("code")!;
  assert.ok(!code.includes("PRIVATE"), "the code is sealed");

  let t = await tokenRequest({ grant_type: "authorization_code", code, code_verifier: pkce().verifier, client_id: clientId });
  assert.equal(t.status, 400);
  assert.equal((await t.json()).error, "invalid_grant");
  t = await tokenRequest({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: await registerClient() });
  assert.equal((await t.json()).error, "invalid_grant");
  t = await tokenRequest({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: CALLBACK });
  const tokens = await t.json();
  assert.equal(t.status, 200);
  assert.equal(tokens.token_type, "Bearer");

  // An access token is not a refresh token, and vice versa.
  t = await tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.access_token });
  assert.equal((await t.json()).error, "invalid_grant");
  t = await tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId });
  const again = await t.json();
  assert.ok(again.access_token && again.refresh_token);
  const client = await connect(again.access_token);
  assert.equal((await client.listTools()).tools.length, 5);
  await client.close();

  const bad = await fetch(srv.url + "/mcp", { method: "POST", headers: { authorization: "Bearer " + tokens.refresh_token, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  assert.equal(bad.status, 401);
  t = await tokenRequest({ grant_type: "password", username: "x" });
  assert.equal((await t.json()).error, "unsupported_grant_type");
});

test("every tool, through the MCP client", async () => {
  const { access } = await signIn();
  const client = await connect(access);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["check_screenshot_text", "list_apps", "preflight", "read_screenshots", "review_status"]);
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint));

  const apps = textOf(await client.callTool({ name: "list_apps", arguments: {} }));
  assert.match(apps, /Moonwalk - Walk Through It \(com\.lunarpebble\.moonwalk/);
  assert.match(apps, /Pretzel Party .*\n  No versions yet\./, "all three apps came back across two pages");

  const status = textOf(await client.callTool({ name: "review_status", arguments: { app: "moonwalk" } }));
  assert.match(status, /iOS 1\.1: Approved\. Waiting for you to release it\.\n  build 44, you release it/);
  assert.match(status, /iOS 1\.0: Live on the App Store\./);
  assert.match(status, /macOS 1\.2: Being prepared/);
  assert.match(status, /iOS 1\.1, submitted 2026-12-04 21:04 UTC: Review complete\./);

  const rejected = textOf(await client.callTool({ name: "review_status", arguments: { app: "com.lunarpebble.pretzel" } }));
  assert.match(rejected, /Apple found issues/);
  assert.match(rejected, /appstoreconnect\.apple\.com\/apps\/6740000002/);

  const ambiguous = await client.callTool({ name: "review_status", arguments: { app: "pretzel" } });
  assert.equal(ambiguous.isError, undefined, "an exact name wins over a partial one");
  const none = await client.callTool({ name: "review_status", arguments: { app: "nonexistent" } });
  assert.equal(none.isError, true);
  assert.match(textOf(none), /Apps on this account/);

  const pf = textOf(await client.callTool({ name: "preflight", arguments: { app: "Moonwalk", platform: "MAC_OS" } }));
  for (const expected of [
    /Preflight: Moonwalk - Walk Through It 1\.2 for macOS/,
    /en-US subtitle: "Free"\. .*\(2\.3\.7\)/,
    /en-US description: "Android"\. .*\(2\.3\.10\)/,
    /en-US what's new: "Coming soon"/,
    /en-US keywords: "scribe"\. Another app's name/,
    /Spaces after commas/,
    /"app" is a wasted keyword/,
    /Already in the name or subtitle.*walk/,
    /06-broken\.png: Upload failed: The dimensions/,
    /demo account is incomplete/,
    /marketing URL: .*\/gone answers 404/,
  ]) assert.match(pf, expected);
  assert.ok(pf.indexOf("Will likely block") < pf.indexOf("Worth fixing"));
  assert.match(pf, /Call read_screenshots/);
  assert.ok(!pf.includes("demoAccountPassword"), "never prints the demo password field");

  const clean = textOf(await client.callTool({ name: "preflight", arguments: { app: "com.lunarpebble.pretzel" } }));
  assert.match(clean, /^Preflight: Pretzel 1\.6 for iOS/);
  assert.match(clean, /\n0 errors, 0 warnings\./);
  assert.match(clean, /Fine: build 25, copyright, App Review contact, 2 screenshots in 2 sizes\./);

  const none2 = await client.callTool({ name: "preflight", arguments: { app: "Pretzel Party" } });
  assert.equal(none2.isError, true);

  const shots = await client.callTool({ name: "read_screenshots", arguments: { app: "Moonwalk", platform: "MAC_OS" } });
  const images = (shots.content as any[]).filter((c) => c.type === "image");
  assert.equal(images.length, 2, "the failed upload is skipped");
  assert.equal(images[0].mimeType, "image/png");
  assert.ok(Buffer.from(images[0].data, "base64").subarray(1, 4).toString() === "PNG");
  assert.match(textOf(shots), /1\. 05-pay-once\.png \(Mac\)/);

  // What Claude reads off the frame that got Moonwalk rejected, checked.
  const checked = textOf(await client.callTool({ name: "check_screenshot_text", arguments: { screenshots: [
    { name: "05-pay-once.png", lines: ["$14.99 once.", "iPhone, iPad and Mac.", "No subscription."] },
    { name: "01-record.png", lines: ["Press Record.", "Moonwalk writes the guide."] },
  ] } }));
  assert.match(checked, /^2 screenshots: 1 clean, 1 error, 0 warnings\./);
  assert.match(checked, /05-pay-once\.png\n- error: "\$14\.99"\. A price\..*\(2\.3\.7\)/);

  const allClean = textOf(await client.callTool({ name: "check_screenshot_text", arguments: { screenshots: [{ name: "a", lines: ["Walk through anything."] }] } }));
  assert.match(allClean, /Nothing App Review is known to reject/);
  await client.close();

  // Only GETs reached Apple, every one signed right and inside Apple's spec.
  assert.ok(asc.log.length > 20);
  assert.deepEqual(asc.log.filter((l) => l.method !== "GET" || l.problem), []);
});

test("a Sales-role key still gets versions, and plain words for the rest", async () => {
  const { access } = await signIn();
  const client = await connect(access);
  asc.state.role = "SALES";
  try {
    const status = await client.callTool({ name: "review_status", arguments: { app: "moonwalk" } });
    assert.equal(status.isError, undefined);
    assert.match(textOf(status), /iOS 1\.1: Approved\. Waiting for you to release it\./);
    assert.match(textOf(status), /Review submissions aren't shown: this key's role can't read them/);
    const pf = await client.callTool({ name: "preflight", arguments: { app: "com.lunarpebble.pretzel" } });
    assert.equal(pf.isError, true);
    assert.match(textOf(pf), /Developer or App Manager role/);
  } finally {
    asc.state.role = "DEVELOPER";
    await client.close();
  }
});

test("the official SDK's OAuth client connects on its own", async () => {
  let codeVerifier = "";
  let tokens: any;
  let clientInfo: any;
  let authCode = "";
  const provider: OAuthClientProvider = {
    get redirectUrl() { return CALLBACK; },
    get clientMetadata() { return { client_name: "Claude", redirect_uris: [CALLBACK], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }; },
    clientInformation: () => clientInfo,
    saveClientInformation: (i) => { clientInfo = i; },
    tokens: () => tokens,
    saveTokens: (t) => { tokens = t; },
    saveCodeVerifier: (v) => { codeVerifier = v; },
    codeVerifier: () => codeVerifier,
    redirectToAuthorization: async (url) => {
      const r = await submitForm(url, { issuer: ISSUER, key_id: KEY_ID, private_key: pem });
      authCode = new URL(r.headers.get("location")!).searchParams.get("code")!;
    },
  };
  const url = new URL(srv.url + "/mcp");
  const transport = new StreamableHTTPClientTransport(url, { authProvider: provider });
  const client = new Client({ name: "sdk-oauth", version: "1" });
  await assert.rejects(client.connect(transport), /Unauthorized/);
  assert.ok(authCode);
  await transport.finishAuth(authCode);
  const client2 = new Client({ name: "sdk-oauth", version: "1" });
  await client2.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }));
  const r = await client2.callTool({ name: "review_status", arguments: { app: "moonwalk", platform: "IOS" } });
  assert.match(textOf(r), /Approved\. Waiting for you to release it\./);
  assert.doesNotMatch(textOf(r), /macOS/);
  await client2.close();
});
