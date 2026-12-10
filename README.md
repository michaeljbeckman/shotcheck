# shotcheck

Read your App Store screenshots before App Review does.

`shotcheck` reads the text inside every screenshot with Apple's Vision framework, on your Mac, and flags what reviewers reject: a price, "free", a sale, another platform's name, placeholder text.

```
$ shotcheck Tests/Fixtures/rejected-price.png
Tests/Fixtures/rejected-price.png: error [price, 2.3.7] "$14.99" in "$14.99 once.". A price in a screenshot. Apple rejects prices in screenshots and previews; put the price in the description.
1 screenshot(s): 0 clean, 1 error(s), 0 warning(s).
```

That fixture copies a real frame. The original got our app rejected on December 4, 2026, under guideline 2.3.7, after sitting in the live listing for weeks. Text checkers read your description and keywords. Nothing we used read the pictures.

## What it checks

| Rule | Guideline | Level | Flags |
|---|---|---|---|
| `price` | 2.3.7 | error | `$14.99`, `9,99 €`, `USD 4.99`, `4.99/month`, and `S14.99 once` (when "$" is read as "S") |
| `free` | 2.3.7 | warning | "Free", "Try it free", "Kostenlos", "無料". Not "hands-free", "ad-free", "free up space". |
| `discount` | 2.3.7 | warning | "50% off", "limited time", "on sale" |
| `other-platforms` | 2.3.10 | error | Android, Google Play, Play Store, Galaxy Store, Windows Phone |
| `placeholder` | 2.1 | error | Lorem ipsum, TODO, FIXME, "[Insert …]", "placeholder" |
| `beta` | 2.2 | warning | "Beta", "demo version", "trial version" |

Errors fail the run. Warnings fail it with `--strict`.

## Install

Needs macOS 13 or later and Swift 5.9 (Xcode 15).

```
git clone https://github.com/lunarpebble/shotcheck && cd shotcheck
swift build -c release
cp .build/release/shotcheck /usr/local/bin/
```

## Use

```
shotcheck fastlane/screenshots              # a folder, read recursively
shotcheck --dump 05-pay-once.png            # also print the text it read
shotcheck --strict --format json shots/     # warnings fail too; JSON out
shotcheck --disable free --allow "Free Fire" shots/
shotcheck --text recognized.json            # check text you already have, on any OS
```

Settings can live in `.shotcheck.json`:

```json
{ "disable": ["beta"], "allow": ["Free Fire"], "strict": true, "languages": ["en-US", "de-DE"] }
```

## GitHub Action

```yaml
jobs:
  screenshots:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - uses: lunarpebble/shotcheck@v1
        with:
          path: fastlane/screenshots
```

Findings show up as annotations on the pull request.

## In Claude

[`connector/`](connector/) is a connector for Claude that runs these rules on your App Store Connect listing: review status, a preflight of the version you're about to submit, and the text in its screenshots.

## Limits

- It reads text, not meaning. A price drawn as an image of coins, or a "free" that is fine in context, needs a human.
- Text recognition can miss small, stylised or low-contrast type. Run `--dump` to see exactly what it read.
- The guidelines are Apple's and they change. The rules here follow the [App Store Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) as read on December 5, 2026. Passing this check is not approval.

## Why

We're [Lunar Pebble](https://lunarpebble.com), a small studio. We write up what we learn shipping apps at [lunarpebble.com/research](https://lunarpebble.com/research/). This tool came out of [A price in a screenshot](https://lunarpebble.com/research/app-review-field-notes/).

MIT licensed.
