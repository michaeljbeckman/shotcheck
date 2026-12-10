// Mirrors Tests/ShotCheckCoreTests/RulesTests.swift so the CLI and the connector agree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLines, ruleIds } from "../src/rules.ts";

const rules = (...lines: string[]) => checkLines(lines).map((f) => f.rule);
const matches = (...lines: string[]) => checkLines(lines).map((f) => f.match);

test("the frame Apple rejected", () => {
  const f = checkLines(["$14.99 once.", "iPhone, iPad and Mac.", "Unlock for $14.99"]);
  assert.deepEqual(f.map((x) => x.rule), ["price"]);
  assert.equal(f[0].severity, "error");
  assert.equal(f[0].guideline, "2.3.7");
});

test("prices in many forms", () => {
  for (const said of ["$14.99", "$ 2.99", "€9,99", "9,99 €", "£4.99", "¥1,200", "₹499", "USD 14.99", "14.99 USD",
    "Only 3 dollars", "R$ 29,90", "$1,299.99", "CHF 12.00", "₩5,500"]) assert.deepEqual(rules(said), ["price"], said);
});

test("price without the sign", () => {
  assert.deepEqual(rules("S14.99 once"), ["price"]);
  assert.deepEqual(rules("4.99/month"), ["price"]);
  assert.deepEqual(rules("2.99 per month"), ["price"]);
  assert.deepEqual(rules("29.99 a year"), ["price"]);
});

test("price across lines", () => assert.deepEqual(rules("Pay 14.99", "once"), ["price"]));

test("ordinary numbers are not prices", () => {
  for (const said of ["Version 2.3", "4.8 stars", "Step 1.5", "100% on device", "iOS 18.2", "12:30 PM", "3 of 4",
    "Save 2 hours a week", "5,000 guides made", "macOS 15"]) assert.deepEqual(rules(said), [], said);
});

test("free", () => {
  assert.deepEqual(rules("Free to start"), ["free"]);
  assert.deepEqual(rules("Try it free"), ["free"]);
  assert.deepEqual(rules("FREE"), ["free"]);
  assert.deepEqual(rules("Kostenlos testen"), ["free"]);
  assert.deepEqual(rules("無料で始める"), ["free"]);
  assert.equal(checkLines(["Free"])[0].severity, "warning");
});

test("free that is not a price", () => {
  for (const said of ["Hands-free", "Ad-free reading", "Distraction-free writing", "Free up space", "Freeform notes",
    "Freedom to roam", "Free of ads", "Stress free mornings", "Feel free to ask", "Freehand drawing"]) assert.deepEqual(rules(said), [], said);
});

test("discounts", () => {
  assert.deepEqual(rules("50% off this week"), ["discount"]);
  assert.deepEqual(rules("Limited time"), ["discount"]);
  assert.deepEqual(rules("Now on sale"), ["discount"]);
  assert.deepEqual(rules("Sale"), []);
});

test("other platforms", () => {
  assert.deepEqual(rules("Also on Android"), ["other-platforms"]);
  assert.deepEqual(rules("Get it on Google Play"), ["other-platforms"]);
  assert.deepEqual(rules("Play Store"), ["other-platforms"]);
  assert.deepEqual(rules("Open the window"), []);
  assert.deepEqual(rules("Windows and doors"), []);
});

test("placeholders", () => {
  assert.deepEqual(rules("Lorem ipsum dolor sit amet"), ["placeholder"]);
  assert.deepEqual(rules("TODO: real copy"), ["placeholder"]);
  assert.deepEqual(rules("[Insert headline]"), ["placeholder"]);
  assert.deepEqual(rules("Today"), []);
});

test("beta", () => {
  assert.deepEqual(rules("Beta"), ["beta"]);
  assert.deepEqual(rules("Demo version"), ["beta"]);
  assert.deepEqual(rules("Alphabet"), []);
  assert.deepEqual(rules("Betamax"), []);
});

test("clean frames", () => {
  assert.deepEqual(rules("Walk through anything.", "Press Record.", "Say \"circle this\".",
    "Screenshot now, say it later.", "You talk. It writes.", "No account. On your device."), []);
});

test("disable and allow", () => {
  assert.equal(checkLines(["Free"], undefined, { disabled: ["free"] }).length, 0);
  assert.equal(checkLines(["Free Fire"], undefined, { allowed: ["Free"] }).length, 0);
  assert.deepEqual(checkLines(["$1.99"], undefined, { allowed: ["Free"] }).map((f) => f.rule), ["price"]);
});

test("more marketplaces", () => {
  for (const said of ["Now on AltStore", "Epic Games Store", "Get the APK", "Wear OS watch faces", "On F-Droid"]) assert.deepEqual(rules(said), ["other-platforms"], said);
  assert.deepEqual(rules("Pocket apk"), []);
});

test("for kids", () => {
  assert.deepEqual(rules("Made for kids"), ["kids"]);
  assert.deepEqual(rules("Safe for children"), ["kids"]);
  assert.deepEqual(rules("Kids mode"), []);
  assert.equal(checkLines(["For Kids"], undefined, { disabled: ["kids"] }).length, 0);
});

test("apple endorsement", () => {
  for (const said of ["Editor's Choice", "Editors’ Choice", "App of the Day", "Featured by Apple", "Apple Design Award winner",
    "Approved by Apple", "Apple-recommended"]) assert.deepEqual(rules(said), ["apple-endorsement"], said);
  assert.deepEqual(rules("Apple Watch app"), []);
  assert.deepEqual(rules("Game of the week"), []);
});

test("claims", () => {
  for (const said of ["#1 habit tracker", "Rated #1.", "No. 1 in 40 countries", "The best budgeting app", "Best apps of 2026",
    "Top-rated game", "World's fastest notes", "Award-winning design"]) assert.deepEqual(rules(said), ["claims"], said);
  for (const said of ["Track #1", "Level #1", "Song #12", "Best score", "Beat your best game", "Your #1.5 pick"]) assert.deepEqual(rules(said), [], said);
});

test("real-looking email", () => {
  assert.deepEqual(rules("jane.doe@gmail.com"), ["real-data"]);
  assert.deepEqual(rules("jane@example.com"), []);
  assert.deepEqual(rules("ana@mail.example.org"), []);
});

test("login page", () => {
  const login = ["9:41", "Welcome back", "Email", "Password", "Forgot password?", "Sign In", "Continue with Apple", "Don't have an account? Sign up"];
  assert.deepEqual(checkLines(login).map((f) => f.rule), ["login-screen"]);
  assert.equal(checkLines(login, undefined, { disabled: ["login-screen"] }).length, 0);
  const settings = ["Settings", "Account", "Sign in", "Notifications", "Appearance", "Storage", "Privacy", "Help", "About"];
  assert.deepEqual(checkLines(settings).map((f) => f.rule), []);
  assert.deepEqual(rules("Sign in with Apple in one tap.", "Today", "3 guides", "Wi-Fi setup", "Printer", "Share"), []);
});

test("every rule has a unique id", () => assert.equal(new Set(ruleIds).size, ruleIds.length));

test("one finding per match", () => assert.deepEqual(matches("$14.99 once", "$14.99 once"), ["$14.99"]));
