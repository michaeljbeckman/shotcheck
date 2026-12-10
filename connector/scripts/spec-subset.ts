// Pull the GET endpoints the connector uses out of Apple's App Store Connect OpenAPI spec,
// so the mock in test/mock-asc.ts rejects any query parameter or value Apple's API wouldn't take.
// node scripts/spec-subset.ts path/to/openapi.oas.json > test/fixtures/asc-spec.json
import { readFileSync } from "node:fs";

const used = [
  "/v1/apps", "/v1/apps/{id}/appStoreVersions", "/v1/reviewSubmissions", "/v1/apps/{id}/appInfos",
  "/v1/appInfos/{id}/appInfoLocalizations", "/v1/appStoreVersions/{id}/appStoreVersionLocalizations",
  "/v1/appStoreVersionLocalizations/{id}/appScreenshotSets", "/v1/appScreenshotSets/{id}/appScreenshots",
  "/v1/appStoreVersions/{id}/appStoreReviewDetail",
];
const spec = JSON.parse(readFileSync(process.argv[2], "utf8"));
const out: Record<string, Record<string, { enum?: string[]; max?: number; required?: boolean }>> = {};
for (const p of used) {
  const params: any[] = spec.paths[p].get.parameters ?? [];
  out[p] = {};
  for (const x of params) {
    if (!x?.name || x.in !== "query") continue;
    const s = x.schema?.items ?? x.schema ?? {};
    out[p][x.name] = { ...(s.enum ? { enum: s.enum } : {}), ...(s.maximum ? { max: s.maximum } : {}), ...(x.required ? { required: true } : {}) };
  }
}
console.log(JSON.stringify({ source: "App Store Connect API OpenAPI " + spec.info.version, paths: out }, null, 1));
