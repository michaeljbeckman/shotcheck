// Run the Worker under Node, for local use and tests: node src/node.ts
// Env: TOKEN_KEY (required), PORT (default 8787), ASC_BASE, IMAGE_HOSTS.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import worker from "./worker.ts";
import type { Env } from "./oauth.ts";

export function serve(env: Env, port = 0, host = "127.0.0.1"): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const proto = (req.headers["x-forwarded-proto"] as string) ?? "http";
    const request = new Request(`${proto}://${req.headers.host}${req.url}`, {
      method: req.method,
      headers: Object.entries(req.headers).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : v ? [[k, v]] : [])) as [string, string][],
      body: chunks.length && req.method !== "GET" && req.method !== "HEAD" ? Buffer.concat(chunks) : undefined,
    });
    const response = await worker.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const a = server.address() as { port: number };
      resolve({ url: `http://${host}:${a.port}`, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { TOKEN_KEY, ASC_BASE, IMAGE_HOSTS, PORT } = process.env;
  if (!TOKEN_KEY) {
    console.error("Set TOKEN_KEY to 32 random bytes, base64url. One way: node -e \"console.log(crypto.getRandomValues(Buffer.alloc(32)).toString('base64url'))\"");
    process.exit(1);
  }
  const { url } = await serve({ TOKEN_KEY, ASC_BASE, IMAGE_HOSTS }, Number(PORT ?? 8787));
  console.log(`shotcheck connector on ${url}/mcp`);
}
