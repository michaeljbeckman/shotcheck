# shotcheck for App Store Connect

A connector for Claude. Ask where your app stands with App Review, and what in a listing is likely to get rejected, before you submit.

```
You:    Is Moonwalk ready to submit for Mac?

Claude: Not yet. Five things will block it or get it rejected:
        - The subtitle says "Free". Apple keeps price talk out of names and subtitles (2.3.7).
        - The description names Android (2.3.10).
        - 06-broken.png failed to upload.
        - Sign-in is marked required, but the demo account has no password.
        - The marketing URL answers 404.
        One screenshot shows "$14.99 once." That's the frame Apple rejected in December (2.3.7).
```

It reads with your own App Store Connect API key and never changes anything: the API client only sends `GET`. Besides Apple's API, `preflight` opens the listing's support, marketing and privacy URLs to see they answer, and `read_screenshots` downloads the screenshots from Apple's image CDN.

## Tools

| Tool | What it does |
|---|---|
| `list_apps` | Your apps, and where each platform's current version stands. |
| `review_status` | One app: each version's state in plain words, the build, the release type, and recent review submissions. For a rejection, it links the App Review messages (Apple's API doesn't expose them). |
| `preflight` | The version being prepared, checked for what App Review rejects: prices or "free" in the name or subtitle, other platforms, placeholder text, betas, Apple endorsement and "#1" claims, popular app names in keywords, field lengths, missing or failed screenshots, no build, no copyright, no privacy policy or support URL, dead links, incomplete review contact or demo account. |
| `read_screenshots` | The screenshots themselves, as images, so Claude can read the text on them. |
| `check_screenshot_text` | shotcheck's rules on that text. The same rules as the [command-line tool](../README.md), ported line for line. |

Screenshots are read by Claude rather than on the server: the CLI uses Apple's Vision framework, which only runs on Apple hardware.

## Connect

In Claude: Settings > Connectors > Add custom connector, and enter the server's `/mcp` URL. Claude opens a page that asks for:

- **Issuer ID** and **Key ID**, from App Store Connect > Users and Access > Integrations. Leave Issuer ID empty for an individual key.
- **The private key**, the `AuthKey_….p8` you downloaded when you made the key.

A key with the Developer or App Manager role works. A Sales key can see versions and their review state, but not submissions or listings; the tools say so rather than fail silently.

## How the key is kept

There's no database. The page checks the key against Apple once, then seals it (AES-256-GCM, with the server's `TOKEN_KEY`) into the OAuth tokens Claude holds. Each request opens the token, signs a 20-minute App Store Connect token, and forgets both.

- Access tokens last an hour; refresh tokens 180 days, and every refresh issues a new one.
- To cut access: remove the connector in Claude, or revoke the key in App Store Connect. Revoking works at once.
- Rotating `TOKEN_KEY` signs everyone out.
- Because tokens are stateless, an old refresh token stays valid until it expires even after a newer one is issued. Revoke the key if one may have leaked.

## Run it

Needs Node 22.18 or later.

```
npm install
npm test                 # rules, OAuth, and every tool against a mock App Store Connect
npm run test:workerd     # the same end-to-end tests on the Cloudflare Workers runtime
```

The mock checks what Apple would: an ES256 token signed by the right key, and only the query parameters and values Apple's [OpenAPI spec](https://developer.apple.com/sample-code/app-store-connect/app-store-connect-openapi-specification.zip) allows (`test/fixtures/asc-spec.json`, made by `scripts/spec-subset.ts`).

Try it on your own account, locally, without Claude:

```
ASC_ISSUER=… ASC_KEY_ID=… ASC_KEY_PATH=~/AuthKey_XXXXXXXXXX.p8 npm run try -- "My App" IOS
```

Serve it locally (Node), or on Cloudflare Workers:

```
TOKEN_KEY=$(node -e "console.log(crypto.randomBytes(32).toString('base64url'))") npm start
npx wrangler secret put TOKEN_KEY && npx wrangler deploy
```

## Protocol

MCP over Streamable HTTP, stateless, JSON responses (protocol versions 2025-03-26 to 2025-11-25). OAuth 2.1 with PKCE (S256), dynamic client registration, and Client ID Metadata Documents; loopback redirects match on any port, for Claude Code.

## Limits

- Apple's API doesn't return App Review's messages. For a rejection, the connector says so and links them.
- Passing these checks is not approval. They catch the rejections that are written down: price talk, other platforms, placeholder text, missing pieces. They can't judge whether the app works or whether a feature is allowed.
- Screenshot text is only as good as Claude's reading of it; small print can be missed.
