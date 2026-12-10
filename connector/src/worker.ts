// The server: OAuth endpoints plus a stateless MCP endpoint (Streamable HTTP, JSON responses).
// Runs on Cloudflare Workers as is, and under Node through src/node.ts.

import { Asc } from "./asc.ts";
import { authServer, authorizeGet, authorizePost, bearer, protectedResource, register, token, unauthorized, type Env } from "./oauth.ts";
import { messagePage, page } from "./page.ts";
import { callTool, tools } from "./tools.ts";

const VERSION = "0.1.0";
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"];

const INSTRUCTIONS = `Reads App Store Connect with the user's own API key. It never changes anything.
- review_status: where an app stands with App Review.
- preflight: what in a version's listing App Review is likely to reject, before submitting.
- read_screenshots then check_screenshot_text: the text inside screenshots, where a price ("$4.99") or "free" gets apps rejected under 2.3.7.
Lead with what will block or get the app rejected. Don't call a listing approved: passing these checks is not approval.`;

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: any };

const rpcResult = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id",
  "access-control-expose-headers": "www-authenticate, mcp-session-id",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
};

function withCors(res: Response): Response {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
  return r;
}

async function handleRpc(msg: Rpc, env: Env, asc: Asc): Promise<object | null> {
  if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id, -32600, "Invalid request");
  const isNotification = msg.id === undefined;
  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "shotcheck", title: "shotcheck for App Store Connect", version: VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, { tools });
    case "tools/call": {
      const name = msg.params?.name;
      if (!tools.some((t) => t.name === name)) return rpcError(msg.id, -32602, `Unknown tool: ${name}`);
      const imageHosts = [".mzstatic.com", ...(env.IMAGE_HOSTS ?? "").split(",").map((s) => s.trim()).filter(Boolean)];
      return rpcResult(msg.id, await callTool({ asc, imageHosts }, name, msg.params?.arguments ?? {}));
    }
    default:
      return isNotification ? null : rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

async function mcp(req: Request, env: Env, origin: string): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  const creds = await bearer(req, env, origin);
  if (!creds) return unauthorized(origin, req.headers.has("authorization") ? "The token is invalid or expired." : undefined);
  // Stateless: no server-to-client stream, no sessions to end.
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });

  let body: unknown;
  try { body = await req.json(); } catch { return Response.json(rpcError(null, -32700, "Parse error"), { status: 400 }); }
  const asc = new Asc(creds, env.ASC_BASE);
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleRpc(m, env, asc)))).filter(Boolean);
    return out.length ? Response.json(out) : new Response(null, { status: 202 });
  }
  const out = await handleRpc(body as Rpc, env, asc);
  return out ? Response.json(out) : new Response(null, { status: 202 });
}

const home = (origin: string) => page("shotcheck for App Store Connect", `
<h1>shotcheck for App Store Connect</h1>
<p>See where your apps stand with App Review, and what in a listing is likely to get rejected, from Claude.</p>
<p>In Claude, open Settings &gt; Connectors &gt; Add custom connector and enter <code>${origin}/mcp</code>.</p>
<p><a href="https://github.com/michaeljbeckman/shotcheck/tree/main/connector">Source</a></p>`);

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (!env.TOKEN_KEY) return new Response("TOKEN_KEY isn't set.", { status: 500 });
    const url = new URL(req.url);
    const origin = url.origin;
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (path === "/mcp") return withCors(await mcp(req, env, origin));
      if (req.method === "OPTIONS") return withCors(new Response(null, { status: 204 }));
      if (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp") return withCors(protectedResource(origin));
      if (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/oauth-authorization-server/mcp" || path === "/.well-known/openid-configuration") return withCors(authServer(origin));
      if (path === "/register" && req.method === "POST") return withCors(await register(req, env));
      if (path === "/token" && req.method === "POST") return withCors(await token(req, env, origin));
      if (path === "/authorize" && req.method === "GET") return await authorizeGet(req, env, origin);
      if (path === "/authorize" && req.method === "POST") return await authorizePost(req, env, origin);
      if (path === "/" && req.method === "GET") return new Response(home(origin), { headers: { "content-type": "text/html; charset=utf-8" } });
      return new Response(messagePage("Not found", "Nothing here."), { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
    } catch (e) {
      console.error(e);
      return new Response("Something went wrong.", { status: 500 });
    }
  },
};
