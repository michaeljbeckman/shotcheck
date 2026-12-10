// The one page a person sees: where they hand over an App Store Connect API key.

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const style = `
:root{color-scheme:light dark;--bg:#f5f5f3;--fg:#151515;--mute:#6b6b6b;--line:#d9d9d6;--card:#fff;--err:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--fg:#ededed;--mute:#9a9a9a;--line:#333;--card:#1b1b1b;--err:#ff8a80}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:440px;margin:8vh auto;padding:0 20px}
h1{font-size:22px;font-weight:600;letter-spacing:-.01em;margin:0 0 6px}
p{margin:0 0 14px;color:var(--mute)}
form{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px;margin-top:22px}
label{display:block;font-size:13px;font-weight:500;margin:0 0 6px}
input[type=text],textarea{width:100%;font:13px/1.4 ui-monospace,"SF Mono",Menlo,monospace;color:var(--fg);background:transparent;border:1px solid var(--line);border-radius:8px;padding:9px 10px;margin:0 0 16px}
textarea{height:96px;resize:vertical}
input:focus,textarea:focus{outline:2px solid var(--fg);outline-offset:-1px;border-color:transparent}
input[type=file]{font-size:13px;margin:0 0 8px;color:var(--mute)}
input[type=file]::file-selector-button{font:inherit;font-weight:500;color:var(--fg);background:transparent;border:1px solid var(--line);border-radius:8px;padding:6px 12px;margin-right:10px;cursor:pointer}
.or{font-size:12px;color:var(--mute);margin:0 0 6px}
button{width:100%;font:inherit;font-weight:600;color:var(--bg);background:var(--fg);border:0;border-radius:10px;padding:11px;cursor:pointer;margin-top:4px}
.err{color:var(--err);margin:0 0 16px;font-size:14px}
.fine{font-size:12px;margin-top:18px}
a{color:inherit}
`;

export function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${style}</style></head><body><main>${body}</main></body></html>`;
}

export interface AuthorizeView {
  client: string;
  redirectHost: string;
  hidden: Record<string, string>;
  issuer?: string;
  keyId?: string;
  error?: string;
}

export function authorizePage(v: AuthorizeView): string {
  const hidden = Object.entries(v.hidden).map(([k, val]) => `<input type="hidden" name="${esc(k)}" value="${esc(val)}">`).join("");
  return page("Connect App Store Connect", `
<h1>Connect App Store Connect</h1>
<p>${esc(v.client)} (${esc(v.redirectHost)}) wants to read your apps' review status and listings. It can't change anything.</p>
<form method="post" action="/authorize" enctype="multipart/form-data">
${v.error ? `<div class="err" role="alert">${esc(v.error)}</div>` : ""}
${hidden}
<label for="issuer">Issuer ID</label>
<input type="text" id="issuer" name="issuer" value="${esc(v.issuer ?? "")}" placeholder="69a6de7e-…" autocomplete="off" spellcheck="false">
<label for="key_id">Key ID</label>
<input type="text" id="key_id" name="key_id" value="${esc(v.keyId ?? "")}" placeholder="2X9R4HXF34" autocomplete="off" spellcheck="false" required>
<label for="key_file">Private key</label>
<input type="file" id="key_file" name="key_file" accept=".p8">
<div class="or">or paste it</div>
<textarea name="private_key" placeholder="-----BEGIN PRIVATE KEY-----" spellcheck="false" aria-label="Private key"></textarea>
<button type="submit">Connect</button>
</form>
<p class="fine">Make a key in App Store Connect under Users and Access &gt; Integrations. A Developer or App Manager key works; for an individual key, leave Issuer ID empty. Your key is encrypted into the connection Claude holds and isn't stored on this server. Remove the connector or revoke the key to cut access.</p>`);
}

export function messagePage(title: string, text: string): string {
  return page(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`);
}
