import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SITE = "https://greencard.agency";
const ENDPOINT = "https://api.indexnow.org/indexnow";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const STATE_DIR = join(ROOT, ".indexnow");
const KEY_PATH = join(STATE_DIR, "key");
const STATE_PATH = join(STATE_DIR, "submitted.json");
const LOCK_PATH = join(STATE_DIR, "indexnow.lock");
const SITEMAP_PATHS = ["/sitemap-main.xml", "/sitemap-routes.xml"];
// Only newly retired addresses from this rollout; historical removals remain
// in the regression list, not in the notification queue. Future removals of
// submitted sitemap addresses are discovered from saved state.
const RETIRED_PATHS = join(ROOT, "scripts", "indexnow-retired-routes.json");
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
    const url = publicUrl(loc);
    if (url !== loc) throw new Error("Non-canonical sitemap location");
    return { url, lastmod };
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

function retryAfterSeconds(headers) {
  const value = headers.get("retry-after");
  if (value === null) return null;
  if (/^\d+$/.test(value)) return Number(value);
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, Math.ceil((timestamp - Date.now()) / 1000)) : null;
}

// Retry transient GET failures only. Never automatically repeat a POST whose
// response may have been lost: retain its pending state for the next run.
export async function request(url, options = {}, fetchImpl = fetch, delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  const isGet = !options.method || options.method === "GET";
  const attempts = isGet ? 3 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, {
        redirect: "manual", signal: AbortSignal.timeout(20_000),
        ...options,
        headers: { "Cache-Control": "no-cache", ...options.headers },
      });
    } catch (error) {
      if (attempt + 1 === attempts) throw error;
      await delay(500 * (attempt + 1));
      continue;
    }
    const retryAfter = retryAfterSeconds(response.headers);
    if (attempt + 1 === attempts || ![408, 429, 500, 502, 503, 504].includes(response.status) ||
        (retryAfter !== null && retryAfter > 10)) return response;
    await response.body?.cancel();
    await delay(Math.max(500 * (attempt + 1), (retryAfter ?? 0) * 1000));
  }
  throw new Error("Unreachable HTTP request state");
}

async function currentBuildId() {
  const id = (await readFile(join(ROOT, ".next", "BUILD_ID"), "utf8")).trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid local production build ID");
  return id;
}

// Add a fresh query value to verification GETs, never to submitted URLs.
// This avoids stale proxy/CDN responses even when no-cache is ignored.
export function verificationRequest(url, send = request) {
  const probe = new URL(url);
  if (probe.origin !== SITE || probe.search || probe.hash) throw new Error("Unexpected verification URL");
  probe.searchParams.set("_indexnow_probe", randomBytes(12).toString("hex"));
  return send(probe.href);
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
    // Commit a complete key atomically; an interrupted write must not leave
    // a truncated persistent key. The OS lock serializes setup.
    await writeFile(KEY_PATH + ".tmp", key + "\n", { mode: 0o600 });
    await rename(KEY_PATH + ".tmp", KEY_PATH);
  }
  const proofPath = join(ROOT, "public", key + ".txt");
  const temporary = join(ROOT, "public", key + ".pending.txt");
  await writeFile(temporary, key, { mode: 0o644 });
  await rename(temporary, proofPath);
  console.log("IndexNow ownership file prepared. Keep .indexnow/ and public/indexnow-*.txt across deployments.");
}

async function readState() {
  try {
    const state = JSON.parse(await readFile(STATE_PATH, "utf8"));
    if (!state || state.version !== 1 || !state.urls || typeof state.urls !== "object" || Array.isArray(state.urls)) {
      throw new Error("Invalid IndexNow state");
    }
    for (const [url, value] of Object.entries(state.urls)) {
      if (publicUrl(url) !== url || typeof value !== "string" || (value !== REMOVED && !/^[0-9a-f]{64}$/.test(value))) {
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

export async function collectSnapshot(previous, retiredPaths, send = request, expectedBuildId) {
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
    const html = await response.text();
    if (expectedBuildId && !html.includes(expectedBuildId)) {
      throw new Error(`Public page does not match the deployed build: ${entry.url}`);
    }
    current[entry.url] = fingerprint(entry, html, response.headers);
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
  if (!KEY_PATTERN.test(key) || !Array.isArray(urlList) || !urlList.length || urlList.length > 10_000 || new Set(urlList).size !== urlList.length ||
      urlList.some((url) => publicUrl(url) !== url)) throw new Error("Invalid IndexNow batch");
  const response = await send(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(SITE).host, key, keyLocation: SITE + "/" + key + ".txt", urlList }),
  });
  await response.body?.cancel();
  if (![200, 202].includes(response.status)) {
    const retryAfter = retryAfterSeconds(response.headers);
    const wait = retryAfter === null ? "" : ` Retry-After: ${retryAfter} seconds.`;
    throw new Error(`IndexNow HTTP ${response.status}; state not advanced.${wait} Retry later after resolving the error.`);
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
  // Linux flock locks the shared open-file description. The child obtains
  // the lock on fd 3; this process retains it until the file handle closes.
  // Unlike a mkdir lock, the kernel releases it even after SIGKILL.
  const lock = await open(LOCK_PATH, "a", 0o600);
  try {
    const locked = spawnSync("flock", ["-n", "-E", "75", "3"], {
      stdio: ["ignore", "ignore", "pipe", lock.fd],
    });
    if (locked.error) throw new Error("flock is required for IndexNow");
    if (locked.status === 75) throw new Error("Another IndexNow run holds the lock; retry later");
    if (locked.status !== 0) throw new Error("Could not acquire the IndexNow lock");
    if (mode === "--setup") return await setup();
    const key = await readKey();
    const proof = await request(SITE + "/" + key + ".txt");
    if (proof.status !== 200 || (await proof.text()).trim() !== key) {
      throw new Error("Ownership file is not published yet; deploy/restart before submission");
    }
    const buildId = await currentBuildId();
    const previous = await readState();
    const retiredPaths = JSON.parse(await readFile(RETIRED_PATHS, "utf8"));
    const current = await collectSnapshot(previous, retiredPaths, verificationRequest, buildId);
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
    await lock.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2];
  if (!["--setup", "--preview", "--submit"].includes(mode)) {
    console.error("Use --setup, --preview or --submit");
    process.exitCode = 1;
  } else {
    run(mode).catch((error) => {
      console.error("IndexNow:", error.message);
      process.exitCode = 1;
    });
  }
}
