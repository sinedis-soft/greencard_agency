import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SITE = "https://greencard.agency";
const ENDPOINT = "https://api.indexnow.org/indexnow";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const STATE_DIR = join(ROOT, ".indexnow");
const KEY_PATH = join(STATE_DIR, "key");
const STATE_PATH = join(STATE_DIR, "submitted.json");
const LOCK_PATH = join(STATE_DIR, "lock");
const SITEMAP_PATHS = ["/sitemap-main.xml", "/sitemap-routes.xml"];
const RETIRED_PATHS = join(ROOT, "scripts", "retired-route-urls.json");
const KEY_PATTERN = /^indexnow-[0-9a-f]{48}$/;
const REMOVED = "removed";

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

// Only clean, language-prefixed public content URLs; never submit forms or API URLs.
export function publicUrl(raw) {
  const url = new URL(raw, SITE);
  if (url.origin !== SITE || url.username || url.password || url.search || url.hash ||
      !/^\/[a-z]{2,3}(?:\/(?:[a-z0-9-]+))*$/.test(url.pathname) ||
      /\/(?:partner|api|order|privacy|cookiepolicy|rules|product-info)(?:\/|$)/.test(url.pathname)) {
    throw new Error("Non-public or unexpected URL in the IndexNow input");
  }
  return url.href;
}

function xmlValue(block, tag) {
  return block.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] ?? "";
}

export function parseSitemap(xml) {
  if (!/<urlset\b/.test(xml) || !/<\/urlset>\s*$/.test(xml)) throw new Error("Invalid URL sitemap");
  const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, block]) => {
    const loc = xmlValue(block, "loc");
    if (!loc.startsWith(SITE + "/")) throw new Error("Invalid sitemap location");
    const lastmod = xmlValue(block, "lastmod");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lastmod) || Number.isNaN(Date.parse(lastmod)) ||
        new Date(lastmod).toISOString().slice(0, 10) !== lastmod) {
      throw new Error("Invalid or missing lastmod");
    }
    return { url: publicUrl(loc), lastmod };
  });
  if (!entries.length || entries.length !== (xml.match(/<url>/g) ?? []).length) {
    throw new Error("Empty or malformed URL sitemap");
  }
  return entries;
}

function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    .map(([, name, double, single]) => [name.toLowerCase(), double ?? single]));
}

export function pageMetadata(html) {
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => attrs(tag));
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => attrs(tag));
  return {
    canonical: links.filter((link) => link.rel === "canonical").map((link) => link.href),
    alternates: links.filter((link) => link.rel === "alternate" && link.hreflang)
      .map((link) => [link.hreflang, link.href]).sort(),
    noindex: metas.some((meta) => ["robots", "bingbot"].includes(meta.name?.toLowerCase()) &&
      /(?:^|[\s,])(?:noindex|none)(?:$|[\s,])/i.test(meta.content ?? "")),
    title: html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "",
    description: metas.find((meta) => meta.name === "description")?.content ?? "",
  };
}

// Hash only semantic public content: ignore Next.js hydration/build IDs, styling,
// analytics, and date-dependent application form input defaults.
export function fingerprint(entry, html, headers = new Headers()) {
  const meta = pageMetadata(html);
  if (meta.canonical.length !== 1 || meta.canonical[0] !== entry.url ||
      meta.noindex || /\b(?:noindex|none)\b/i.test(headers.get("x-robots-tag") ?? "")) {
    throw new Error(`URL is not a self-canonical indexable page: ${entry.url}`);
  }
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? "";
  const content = main.replace(/<(script|style|form)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const text = content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!meta.title || !meta.description || !text || !/<h1\b/i.test(content)) {
    throw new Error(`Missing page content: ${entry.url}`);
  }
  const links = [...content.matchAll(/<a\b[^>]*>/gi)].map(([tag]) => attrs(tag).href ?? "");
  const structuredData = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attributes]) => attrs(attributes).type === "application/ld+json")
    .map(([, , json]) => JSON.parse(json));
  return hash(JSON.stringify({ lastmod: entry.lastmod, meta, text, links, structuredData }));
}

export function changes(previous, current) {
  return Object.keys(current).filter((url) => previous[url] !== current[url]).sort();
}

async function request(url, options = {}) {
  return fetch(url, {
    redirect: "manual", signal: AbortSignal.timeout(20_000),
    ...options,
    headers: { "Cache-Control": "no-cache", ...options.headers },
  });
}

async function readKey() {
  const key = (await readFile(KEY_PATH, "utf8")).trim();
  if (!KEY_PATTERN.test(key)) throw new Error("Invalid local key; run indexnow:setup");
  return key;
}

async function setup() {
  let key;
  try {
    key = await readKey();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    key = "indexnow-" + randomBytes(24).toString("hex");
    await writeFile(KEY_PATH, key + "\n", { mode: 0o600, flag: "wx" });
  }
  await writeFile(join(ROOT, "public", key + ".txt"), key + "\n");
  console.log("IndexNow ownership file prepared. Keep .indexnow/ and public/indexnow-*.txt across deployments.");
}

async function readState() {
  try {
    const state = JSON.parse(await readFile(STATE_PATH, "utf8"));
    if (!state || state.version !== 1 || !state.urls || Array.isArray(state.urls)) {
      throw new Error("Invalid IndexNow state");
    }
    for (const [url, value] of Object.entries(state.urls)) {
      if (publicUrl(url) !== url || (value !== REMOVED && !/^[0-9a-f]{64}$/.test(value))) {
        throw new Error("Invalid IndexNow state entry");
      }
    }
    return state.urls;
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function mapLimited(items, fn, size = 6) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

export async function collectSnapshot(previous, retiredPaths, send = request) {
  const index = await send(SITE + "/sitemap.xml");
  if (index.status !== 200) throw new Error(`Sitemap index HTTP ${index.status}`);
  const rootXml = await index.text();
  if (!/<sitemapindex\b/.test(rootXml)) throw new Error("Invalid sitemap index");
  const sections = [...rootXml.matchAll(/<sitemap>\s*<loc>([^<]+)<\/loc>[\s\S]*?<\/sitemap>/g)].map(([, loc]) => loc);
  if (sections.length !== SITEMAP_PATHS.length ||
      !SITEMAP_PATHS.every((path) => sections.includes(SITE + path))) throw new Error("Unexpected sitemap sections");
  const entries = [];
  for (const path of SITEMAP_PATHS) {
    const response = await send(SITE + path);
    if (response.status !== 200) throw new Error(`${path}: HTTP ${response.status}`);
    entries.push(...parseSitemap(await response.text()));
  }
  const live = new Set(entries.map(({ url }) => url));
  if (live.size !== entries.length) throw new Error("Duplicate URLs in sitemap");
  const current = {};
  await mapLimited(entries, async (entry) => {
    const response = await send(entry.url);
    if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/html")) {
      throw new Error(`${entry.url}: expected HTML 200, got ${response.status}`);
    }
    current[entry.url] = fingerprint(entry, await response.text(), response.headers);
  });
  const retired = retiredPaths.map(publicUrl);
  const removed = new Set([...retired, ...Object.keys(previous).filter((url) => !live.has(url))]);
  if (retired.some((url) => live.has(url))) throw new Error("Retired URL returned to the sitemap; update retired-route-urls.json");
  await mapLimited([...removed], async (url) => {
    if (previous[url] === REMOVED) {
      current[url] = REMOVED;
      return;
    }
    const response = await send(url);
    if (![404, 410, 301, 308].includes(response.status)) {
      throw new Error(`Removed URL still available or temporarily unavailable: ${url} (HTTP ${response.status})`);
    }
    await response.body?.cancel();
    current[url] = REMOVED;
  });
  return current;
}

export async function submitBatch(key, urlList, send = request) {
  if (!KEY_PATTERN.test(key) || !urlList.length || urlList.length > 10_000 ||
      urlList.some((url) => publicUrl(url) !== url)) throw new Error("Invalid IndexNow batch");
  const response = await send(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(SITE).host, key, keyLocation: SITE + "/" + key + ".txt", urlList }),
  });
  await response.body?.cancel();
  if (![200, 202].includes(response.status)) {
    throw new Error(`IndexNow HTTP ${response.status}; state not advanced. Retry later after resolving the error.`);
  }
  return response.status;
}

async function saveState(urls) {
  const temporary = STATE_PATH + ".tmp";
  await writeFile(temporary, JSON.stringify({ version: 1, urls }, null, 2) + "\n", { mode: 0o600 });
  await rename(temporary, STATE_PATH);
}

async function run(mode) {
  await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  // Prevent overlapping cron/deployment runs. A killed process may need manual lock cleanup.
  await mkdir(LOCK_PATH);
  try {
    if (mode === "--setup") return await setup();
    const key = await readKey();
    const proof = await request(SITE + "/" + key + ".txt");
    if (proof.status !== 200 || (await proof.text()).trim() !== key) {
      throw new Error("Ownership file is not published yet; deploy/restart before submission");
    }
    const previous = await readState();
    const retiredPaths = JSON.parse(await readFile(RETIRED_PATHS, "utf8"));
    const current = await collectSnapshot(previous, retiredPaths);
    const pending = changes(previous, current);
    console.log(`IndexNow: ${Object.values(current).filter((v) => v !== REMOVED).length} live, ${pending.length} pending URLs`);
    if (mode === "--preview") {
      console.log(pending.join("\n") || "No changes");
      return;
    }
    for (let i = 0; i < pending.length; i += 10_000) {
      const batch = pending.slice(i, i + 10_000);
      const status = await submitBatch(key, batch);
      for (const url of batch) previous[url] = current[url];
      await saveState(previous);
      console.log(`IndexNow accepted ${batch.length} URLs (HTTP ${status})`);
    }
  } finally {
    await rm(LOCK_PATH, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2];
  if (!["--setup", "--preview", "--submit"].includes(mode)) {
    console.error("Use --setup, --preview or --submit");
    process.exitCode = 1;
  } else {
    run(mode).catch((error) => {
      console.error("IndexNow:", error.code === "EEXIST" ? "Another run holds .indexnow/lock (check before removing it)." : error.message);
      process.exitCode = 1;
    });
  }
}
