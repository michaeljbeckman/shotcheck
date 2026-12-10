// Try the connector against your real App Store Connect account, locally, without Claude.
// It signs in through the same OAuth flow Claude uses, then calls the tools and prints what Claude would see.
//
//   ASC_ISSUER=… ASC_KEY_ID=… ASC_KEY_PATH=~/AuthKey_….p8 node scripts/try.ts [app] [platform]
//
// Nothing is sent anywhere but Apple. The key stays in memory.
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { serve } from "../src/node.ts";

const { ASC_ISSUER = "", ASC_KEY_ID, ASC_KEY_PATH } = process.env;
if (!ASC_KEY_ID || !ASC_KEY_PATH) {
  console.error("Set ASC_KEY_ID and ASC_KEY_PATH (and ASC_ISSUER for a team key).");
  process.exit(1);
}
const [appArg, platform] = process.argv.slice(2);
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const srv = await serve({ TOKEN_KEY: randomBytes(32).toString("base64url"), ASC_BASE: process.env.ASC_BASE, IMAGE_HOSTS: process.env.IMAGE_HOSTS });

try {
  const reg = await (await fetch(srv.url + "/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "try", redirect_uris: [CALLBACK] }) })).json();
  const verifier = randomBytes(32).toString("base64url");
  const form = new FormData();
  const params = { response_type: "code", client_id: reg.client_id, redirect_uri: CALLBACK, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s" };
  for (const [k, v] of Object.entries(params)) form.set(k, v);
  form.set("issuer", ASC_ISSUER);
  form.set("key_id", ASC_KEY_ID);
  form.set("private_key", readFileSync(ASC_KEY_PATH, "utf8"));
  const auth = await fetch(srv.url + "/authorize", { method: "POST", body: form, redirect: "manual" });
  if (auth.status !== 302) {
    const msg = /role="alert">([^<]+)</.exec(await auth.text())?.[1];
    throw new Error("Sign-in failed: " + (msg ?? auth.status));
  }
  const code = new URL(auth.headers.get("location")!).searchParams.get("code")!;
  const tok = await (await fetch(srv.url + "/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: reg.client_id }) })).json();

  const client = new Client({ name: "try", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(srv.url + "/mcp"), { requestInit: { headers: { authorization: "Bearer " + tok.access_token } } }));
  const show = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    const content = r.content as { type: string; text?: string; data?: string; mimeType?: string }[];
    console.log(`\n=== ${name} ${JSON.stringify(args)}${r.isError ? " (error)" : ""}`);
    for (const c of content) console.log(c.type === "text" ? c.text : `[${c.mimeType} image, ${Math.round((c.data!.length * 3) / 4 / 1024)} KB]`);
  };
  await show("list_apps", {});
  if (appArg) {
    const args = { app: appArg, ...(platform ? { platform } : {}) };
    await show("review_status", args);
    await show("preflight", args);
    await show("read_screenshots", { ...args, limit: 3 });
  }
  await client.close();
} finally {
  await srv.close();
}
