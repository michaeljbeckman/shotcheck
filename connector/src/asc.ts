// A read-only App Store Connect API client. It only ever sends GET.

import { b64url } from "./crypto.ts";

export interface Credentials {
  /** Issuer ID for a team key; empty for an individual key. */
  issuer: string;
  keyId: string;
  /** The .p8 file's contents (PKCS#8 PEM). */
  privateKey: string;
}

export class AscError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const enc = new TextEncoder();

export function normalizeKey(pem: string): string {
  const body = pem.replace(/-----(BEGIN|END) [A-Z ]+-----/g, "").replace(/\s+/g, "");
  return "-----BEGIN PRIVATE KEY-----\n" + body.match(/.{1,64}/g)!.join("\n") + "\n-----END PRIVATE KEY-----";
}

async function importKey(pem: string): Promise<CryptoKey> {
  const body = pem.replace(/-----(BEGIN|END) [A-Z ]+-----/g, "").replace(/\s+/g, "");
  let der: Uint8Array<ArrayBuffer>;
  try {
    der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  } catch {
    throw new AscError(400, "That private key isn't a .p8 file. Open the AuthKey_….p8 you downloaded from App Store Connect and paste all of it.");
  }
  try {
    return await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  } catch {
    throw new AscError(400, "That private key couldn't be read. Use the AuthKey_….p8 file App Store Connect gave you, unchanged.");
  }
}

/** A 20-minute ES256 token for the App Store Connect API. */
export async function signToken(c: Credentials, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const header = { alg: "ES256", kid: c.keyId, typ: "JWT" };
  const payload: Record<string, unknown> = { iat: now, exp: now + 1200, aud: "appstoreconnect-v1" };
  if (c.issuer) payload.iss = c.issuer;
  else payload.sub = "user";
  const input = b64url(enc.encode(JSON.stringify(header))) + "." + b64url(enc.encode(JSON.stringify(payload)));
  const key = await importKey(c.privateKey);
  // WebCrypto returns the raw r||s signature JWS wants.
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(input));
  return input + "." + b64url(new Uint8Array(sig));
}

export interface Resource<A = Record<string, any>> {
  type: string;
  id: string;
  attributes: A;
  relationships?: Record<string, { data?: { type: string; id: string } | { type: string; id: string }[] | null }>;
}

export interface Doc<A = Record<string, any>> {
  data: Resource<A>[] | Resource<A> | null;
  included?: Resource[];
  links?: { next?: string };
}

export class Asc {
  base: string;
  creds: Credentials;
  private token?: { value: string; exp: number };

  constructor(creds: Credentials, base = "https://api.appstoreconnect.apple.com") {
    this.creds = creds;
    this.base = base.replace(/\/$/, "");
  }

  private async bearer(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (!this.token || this.token.exp - now < 60) this.token = { value: await signToken(this.creds, now), exp: now + 1200 };
    return this.token.value;
  }

  /** GET a path (or a full `links.next` URL on the same host). */
  async get<A = Record<string, any>>(path: string, params: Record<string, string | number> = {}): Promise<Doc<A>> {
    const url = new URL(path.startsWith("http") ? path : this.base + path);
    if (url.origin !== new URL(this.base).origin) throw new AscError(400, "Refusing to follow a link off the App Store Connect API.");
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const res = await fetch(url, { method: "GET", headers: { authorization: "Bearer " + (await this.bearer()), accept: "application/json" } });
    if (res.ok) return (await res.json()) as Doc<A>;
    let detail = "";
    try {
      const body = (await res.json()) as { errors?: { detail?: string; title?: string }[] };
      detail = body.errors?.map((e) => e.detail || e.title).filter(Boolean).join(" ") ?? "";
    } catch { /* not JSON */ }
    throw new AscError(res.status, explain(res.status, detail));
  }

  /** GET every page of a list, up to `max` items. */
  async all<A = Record<string, any>>(path: string, params: Record<string, string | number> = {}, max = 400): Promise<{ data: Resource<A>[]; included: Resource[] }> {
    const data: Resource<A>[] = [];
    const included: Resource[] = [];
    let doc = await this.get<A>(path, { limit: 200, ...params });
    for (;;) {
      data.push(...(Array.isArray(doc.data) ? doc.data : doc.data ? [doc.data] : []));
      included.push(...(doc.included ?? []));
      if (!doc.links?.next || data.length >= max) break;
      doc = await this.get<A>(doc.links.next);
    }
    return { data, included };
  }

  /** GET a single related resource, or null when there is none. */
  async one<A = Record<string, any>>(path: string, params: Record<string, string | number> = {}): Promise<Resource<A> | null> {
    try {
      const doc = await this.get<A>(path, params);
      return Array.isArray(doc.data) ? doc.data[0] ?? null : doc.data;
    } catch (e) {
      if (e instanceof AscError && e.status === 404) return null;
      throw e;
    }
  }
}

function explain(status: number, detail: string): string {
  switch (status) {
    case 401:
      return "App Store Connect didn't accept the API key. It may have been revoked; reconnect with a current key.";
    case 403:
      return "This API key's role can't read that. Give the key the Developer or App Manager role in Users and Access > Integrations." + (detail ? ` (${detail})` : "");
    case 404:
      return "App Store Connect couldn't find that." + (detail ? ` (${detail})` : "");
    case 429:
      return "App Store Connect is rate-limiting this key. Try again in a minute.";
    default:
      return `App Store Connect returned ${status}.` + (detail ? ` ${detail}` : "");
  }
}
