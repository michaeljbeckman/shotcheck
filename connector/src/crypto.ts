// Sealed tokens: AES-256-GCM over JSON, keyed by the server's TOKEN_KEY secret.
// The App Store Connect key lives only inside the user's sealed token, never in server storage.

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

const keys = new Map<string, Promise<CryptoKey>>();

function aesKey(secret: string): Promise<CryptoKey> {
  let k = keys.get(secret);
  if (!k) {
    const raw = fromB64url(secret);
    if (raw.length !== 32) throw new Error("TOKEN_KEY must be 32 random bytes, base64url-encoded.");
    k = crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    keys.set(secret, k);
  }
  return k;
}

export type Sealed = { typ: string; exp?: number; [k: string]: unknown };

/** Encrypt and authenticate `payload`. `typ` is bound in as associated data, so a token of one kind can't pass as another. */
export async function seal(secret: string, payload: Sealed): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(payload.typ) },
    await aesKey(secret),
    enc.encode(JSON.stringify(payload)),
  );
  return payload.typ + "." + b64url(iv) + "." + b64url(new Uint8Array(ct));
}

/** Decrypt a sealed token of kind `typ`, or null if it's forged, of another kind, or expired. */
export async function open<T extends Sealed>(secret: string, typ: string, token: string | null | undefined): Promise<T | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== typ) return null;
  try {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64url(parts[1]), additionalData: enc.encode(typ) },
      await aesKey(secret),
      fromB64url(parts[2]),
    );
    const payload = JSON.parse(dec.decode(pt)) as T;
    if (payload.typ !== typ) return null;
    if (payload.exp !== undefined && payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function sha256b64url(s: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
}

/** Constant-time string compare, for PKCE. */
export function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
