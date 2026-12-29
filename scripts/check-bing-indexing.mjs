import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import Module from "node:module";
import ts from "typescript";
import { parseSitemap, pageMetadata, fingerprint, SITE } from "./indexnow.mjs";

const root = process.cwd();
assert(existsSync(".next/BUILD_ID"), "Run npm run build first");
const buildId = readFileSync(".next/BUILD_ID", "utf8").trim();
const port = Number(process.env.BING_CHECK_PORT ?? 3197);
const base = "http://127.0.0.1:" + port;
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"],
});
server.stderr.on("data", (chunk) => process.stderr.write(chunk));
const checkFetch = (path) => fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "bingbot SEO regression check" } });
function linksIn(html) {
  return [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>/gi)].map(([, href]) => {
    try { return new URL(href.replaceAll("&amp;", "&"), SITE); } catch { return null; }
  }).filter((url) => url && url.origin === SITE);
}
async function waitReady() {
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error("Next server exited");
    try { if ((await checkFetch("/en")).status === 200) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Production preview did not start");
}

try {
  await waitReady();
  const probe = await checkFetch("/en?deploy_probe=local-check");
  assert.equal(probe.status, 200);
  assert((await probe.text()).includes(buildId), "Deployment health check must detect the current build ID from public HTML");
  const sitemap = await checkFetch("/sitemap.xml");
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get("cache-control") ?? "", /s-maxage=0/);
  const indexXml = await sitemap.text();
  assert(indexXml.includes(SITE + "/sitemap-main.xml") && indexXml.includes(SITE + "/sitemap-routes.xml"));
  const entries = [];
  const sitemapAlternates = new Map();
  for (const path of ["/sitemap-main.xml", "/sitemap-routes.xml"]) {
    const response = await checkFetch(path + "?_indexnow_probe=local-regression");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /s-maxage=0/);
    const xml = await response.text();
    assert(!/<(?:priority|changefreq)>/.test(xml));
    entries.push(...parseSitemap(xml));
    for (const [, block] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
      const loc = block.match(/<loc>([^<]+)<\/loc>/)[1];
      const alternates = [...block.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)" \/>/g)]
        .map(([, lang, href]) => [lang, href]).sort();
      sitemapAlternates.set(loc, alternates);
    }
  }
  const urls = new Set(entries.map(({ url }) => url));
  assert.equal(urls.size, entries.length);
  const locales = [...readFileSync("app/dictionaries/header.ts", "utf8").match(/export const LOCALES = \[([\s\S]*?)\] as const/)[1].matchAll(/"([a-z]+)"/g)].map(([, lang]) => lang);
  const expertLocales = ["ru", "pl", "en", "be"];
  const europolisLocales = ["ru", "en", "ka", "uk", "uz", "kk", "hy", "ar"];
  assert.equal(entries.filter((e) => e.url.endsWith("/experts/sergey-anatska")).length, expertLocales.length);
  const allLinks = new Map();
  for (let i = 0; i < entries.length; i += 6) {
    await Promise.all(entries.slice(i, i + 6).map(async (entry) => {
      const path = new URL(entry.url).pathname;
      const response = await checkFetch(path + "?_indexnow_probe=local-regression");
      assert.equal(response.status, 200, path);
      const html = await response.text();
      assert(html.includes(buildId), path + " must match the new production build");
      fingerprint(entry, html, response.headers);
      assert.equal(html.match(/<h1\b/gi)?.length, 1, path + " must have one H1");
      assert(!html.includes("language-first-choice"), path + " must not render forced language overlay");
      assert.equal(html.match(/<html[^>]+lang="([^"]+)"/i)?.[1], path.split("/")[1], path);
      const { alternates } = pageMetadata(html);
      assert(alternates.some(([lang]) => lang === "x-default"), path);
      assert(alternates.some(([lang, href]) => lang !== "x-default" && href === entry.url), path + " missing self hreflang");
      assert.deepEqual(alternates, sitemapAlternates.get(entry.url), path + " HTML/sitemap hreflang mismatch");
      for (const [, alternate] of alternates) {
        assert(urls.has(alternate), "Non-indexable hreflang: " + alternate);
        assert.deepEqual(sitemapAlternates.get(alternate), alternates, "Non-reciprocal hreflang: " + alternate);
      }
      allLinks.set(path, new Set(linksIn(html).map((link) => link.pathname.replace(/\/$/, "") || "/")));
    }));
  }
  for (const lang of expertLocales) assert(urls.has(SITE + "/" + lang + "/experts/sergey-anatska"));
  for (const lang of europolisLocales) {
    assert(allLinks.get("/" + lang).has("/" + lang + "/europolis"), "Missing localized EURO-POLIS home link: " + lang);
  }
  for (const lang of locales.filter((lang) => !europolisLocales.includes(lang))) {
    assert(!allLinks.get("/" + lang).has("/" + lang + "/europolis"));
  }
  for (const entry of entries) {
    const path = new URL(entry.url).pathname;
    for (const target of allLinks.get(path)) {
      if (/\/(?:routes|europolis|experts\/sergey-anatska|route\/[^/]+\/[^/]+)$/.test(target)) {
        assert(urls.has(SITE + target), "Broken indexable internal link: " + path + " → " + target);
      }
    }
  }
  for (const lang of ["uk", "uz"]) assert(!allLinks.get("/" + lang + "/europolis").has("/" + lang + "/routes"));
  for (const dest of ["greece", "romania", "bulgaria"]) {
    assert.equal(entries.find((e) => e.url === SITE + "/ka/route/georgia/" + dest)?.lastmod, "2026-11-20");
  }
  for (const lang of locales) assert.equal(entries.find((e) => e.url === SITE + "/" + lang)?.lastmod, europolisLocales.includes(lang) ? "2026-12-29" : "2026-11-24");
  const retired = JSON.parse(readFileSync("scripts/retired-route-urls.json", "utf8"));
  const notifyRetired = JSON.parse(readFileSync("scripts/indexnow-retired-routes.json", "utf8"));
  assert.equal(new Set(notifyRetired).size, notifyRetired.length);
  assert(notifyRetired.every((path) => retired.includes(path)), "IndexNow removals must be covered by retirement regression checks");
  assert.equal(notifyRetired.length, 46, "Only addresses retired by this indexing rollout should be explicitly notified");
  for (let i = 0; i < retired.length; i += 6) {
    await Promise.all(retired.slice(i, i + 6).map(async (path) => {
      assert(!urls.has(SITE + path), "Retired URL in sitemap: " + path);
      const response = await checkFetch(path);
      assert([404, 410].includes(response.status), "Retired URL returned " + response.status + ": " + path);
      await response.body?.cancel();
    }));
  }
  const redirect = await checkFetch("/");
  assert([301, 308].includes(redirect.status));
  assert.equal(new URL(redirect.headers.get("location"), base).pathname, "/en");
  for (const lang of locales) {
    for (const route of ["order", "partner"]) {
      const path = "/" + lang + "/" + route;
      const response = await checkFetch(path);
      assert.equal(response.status, 200, path);
      assert(pageMetadata(await response.text()).noindex, path);
      assert(!urls.has(SITE + path));
    }
  }
  const robots = await checkFetch("/robots.txt");
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /User-Agent: Bingbot\s+Allow: \/\s+Disallow: \/\*\/partner\s+Disallow: \/api\/partner/i);
  const compiled = ts.transpileModule(readFileSync("app/lib/languageNavigation.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = new Module("languageNavigation");
  mod._compile(compiled, "languageNavigation.js");
  const matrix = { "": locales, "/route/belarus/poland": ["ru", "en"], "/partner": locales, "/order": locales };
  assert.equal(mod.exports.languageMenuRoute("/ru/route/belarus/poland", "ru", matrix), "/route/belarus/poland");
  assert.equal(mod.exports.languageMenuRoute("/uk/route/belarus/poland", "uk", matrix), "");
  assert.equal(mod.exports.languageMenuRoute("/ru/partner", "ru", matrix), "/partner");
  assert.equal(mod.exports.languageMenuRoute("/en/order/", "en", matrix), "/order");
  assert.equal(mod.exports.languageMenuRoute("/en/unknown", "en", matrix), "");
  console.log(`ok Bing indexing regression: ${urls.size} public URLs, ${retired.length} retired URLs, ${locales.length * 2} noindex forms, language links and dates`);
} finally {
  server.kill("SIGTERM");
}
