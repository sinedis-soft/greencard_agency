import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn, spawnSync } from "node:child_process";

const script = new URL("./indexnow.mjs", import.meta.url);
const fixtureId = "test-current-build";
const site = "https://greencard.agency";
const live = [site + "/en", site + "/ru"];
const retired = "/ru/route/saudi-arabia/greece";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "gca-indexnow-cli-"));
  for (const folder of ["scripts", "public", ".next"]) mkdirSync(join(root, folder));
  const runFile = join(root, "scripts", "indexnow.mjs");
  copyFileSync(script, runFile);
  writeFileSync(join(root, "scripts", "indexnow-retired-routes.json"), JSON.stringify([retired]));
  const buildPath = join(root, ".next", "BUILD_ID");
  writeFileSync(buildPath, fixtureId);
  const configPath = join(root, "config.json");
  const logPath = join(root, "posts.jsonl");
  const marker = join(root, "fetch-started");
  const statePath = join(root, ".indexnow", "submitted.json");
  const keyPath = join(root, ".indexnow", "key");
  const lockPath = join(root, ".indexnow", "indexnow.lock");
  const mockPath = join(root, "mock-fetch.mjs");
  let config = { build: fixtureId, content: "Insurance", postStatus: 200 };
  const configure = (overrides = {}) => {
    config = { ...config, ...overrides };
    writeFileSync(configPath, JSON.stringify(config));
  };
  configure();
  writeFileSync(logPath, "");
  // Intercept every network call in the real CLI process. No production site,
  // real ownership key or actual IndexNow endpoint is accessed by these tests.
  writeFileSync(mockPath, `
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const root = process.env.INDEXNOW_FIXTURE;
const config = JSON.parse(readFileSync(join(root, "config.json"), "utf8"));
const SITE = "https://greencard.agency";
const key = (name) => readFileSync(join(root, name), "utf8").trim();
globalThis.fetch = async (target, options = {}) => {
  const url = new URL(target);
  if (url.origin === "https://api.indexnow.org") {
    assert.equal(url.pathname, "/indexnow");
    assert.equal(options.method, "POST");
    const payload = JSON.parse(options.body);
    assert.equal(payload.key, key(".indexnow/key"));
    assert.equal(payload.host, "greencard.agency");
    assert.equal(payload.keyLocation, SITE + "/" + payload.key + ".txt");
    assert(payload.urlList.every((address) => !new URL(address).search && !new URL(address).hash));
    appendFileSync(join(root, "posts.jsonl"), JSON.stringify(payload.urlList) + "\\n");
    return new Response(null, { status: config.postStatus });
  }
  assert.equal(url.origin, SITE, "No unexpected network requests");
  if (config.hang) {
    writeFileSync(join(root, "fetch-started"), "ready");
    await new Promise((resolve) => setTimeout(resolve, 60000));
  }
  if (url.pathname === "/" + key(".indexnow/key") + ".txt") {
    assert(!url.search);
    return new Response(config.badProof ? "wrong" : readFileSync(join(root, "public", url.pathname.slice(1)), "utf8"));
  }
  assert.match(url.searchParams.get("_indexnow_probe"), /^[0-9a-f]{24}$/, "Verification must bypass cached pages");
  const xmlEntry = (path) => "<url><loc>" + SITE + path + "</loc><lastmod>2026-12-29</lastmod></url>";
  if (url.pathname === "/sitemap.xml") return new Response(
    "<sitemapindex><sitemap><loc>" + SITE + "/sitemap-main.xml</loc></sitemap>" +
    "<sitemap><loc>" + SITE + "/sitemap-routes.xml</loc></sitemap></sitemapindex>");
  if (url.pathname === "/sitemap-main.xml") return new Response("<urlset>" + xmlEntry("/en") + "</urlset>");
  if (url.pathname === "/sitemap-routes.xml") return new Response("<urlset>" + xmlEntry("/ru") + "</urlset>");
  if (url.pathname === "${retired}") return new Response(null, { status: 404 });
  assert(["/en", "/ru"].includes(url.pathname), "Unexpected verification address");
  return new Response(
    '<html><head><title>Insurance</title><link rel="canonical" href="' + SITE + url.pathname +
    '"><meta name="description" content="Information"></head><body><main><h1>' +
    (url.pathname === "/en" ? config.content : "Russian insurance") +
    '</h1></main><script>window.build = "' + config.build + '"</script></body></html>',
    { headers: { "content-type": "text/html" } });
};
`);
  const env = { ...process.env, NODE_OPTIONS: "--import=" + pathToFileURL(mockPath).href, INDEXNOW_FIXTURE: root };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (mode, locked = false) => {
    const child = spawnSync(
      locked ? "flock" : process.execPath,
      locked ? ["-n", lockPath, process.execPath, runFile, mode] : [runFile, mode],
      { cwd: root, env, encoding: "utf8", timeout: 15_000 },
    );
    assert.ifError(child.error);
    return { status: child.status, output: child.stdout + child.stderr };
  };
  const ok = (mode) => {
    const result = run(mode);
    assert.equal(result.status, 0, result.output);
    return result;
  };
  const posts = () => readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
  return { root, runFile, env, ok, run, posts, configure, buildPath, statePath, keyPath, lockPath, marker };
}

test("actual CLI setup, preview, first HTTP 202, unchanged rebuild, failed POST and retry", (t) => {
  const f = fixture(t);
  f.ok("--setup");
  const key = readFileSync(f.keyPath, "utf8").trim();
  assert.match(key, /^indexnow-[0-9a-f]{48}$/);
  assert.equal(readFileSync(join(f.root, "public", key + ".txt"), "utf8"), key);
  f.ok("--setup");
  assert.equal(readFileSync(f.keyPath, "utf8").trim(), key);
  assert.equal(f.posts().length, 0);
  assert(!existsSync(f.statePath));

  const preview = f.ok("--preview");
  assert.match(preview.output, /2 live, 3 pending URLs/);
  assert.equal(f.posts().length, 0);
  assert(!existsSync(f.statePath));

  f.configure({ postStatus: 202 });
  assert.match(f.ok("--submit").output, /HTTP 202/);
  assert.deepEqual(f.posts(), [[...live, site + retired].sort()]);
  const submitted = readFileSync(f.statePath, "utf8");
  assert.equal(JSON.parse(submitted).urls[site + retired], "removed");

  // A new release ID without content changes must not cause another POST.
  writeFileSync(f.buildPath, "another-build-id");
  f.configure({ build: "another-build-id" });
  assert.match(f.ok("--submit").output, /0 pending URLs/);
  assert.equal(f.posts().length, 1);
  assert.equal(readFileSync(f.statePath, "utf8"), submitted);

  f.configure({ content: "Updated insurance", postStatus: 429 });
  const rejected = f.run("--submit");
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.output, /HTTP 429; state not advanced/);
  assert.equal(readFileSync(f.statePath, "utf8"), submitted);
  assert.deepEqual(f.posts().at(-1), [site + "/en"]);

  f.configure({ postStatus: 200 });
  f.ok("--submit");
  assert.deepEqual(f.posts().at(-1), [site + "/en"]);
  assert.notEqual(readFileSync(f.statePath, "utf8"), submitted);
  f.ok("--submit");
  assert.equal(f.posts().length, 3);
});

test("wrong key, old public build and corrupt state cannot trigger submission", (t) => {
  const f = fixture(t);
  f.ok("--setup");
  f.configure({ badProof: true });
  assert.match(f.run("--submit").output, /Ownership file is not published/);
  f.configure({ badProof: false, build: "old-build" });
  assert.match(f.run("--submit").output, /does not match the deployed build/);
  f.configure({ build: fixtureId });
  writeFileSync(f.statePath, '{"version":1,"urls":42}');
  assert.match(f.run("--submit").output, /Invalid IndexNow state/);
  assert.equal(f.posts().length, 0);
});

test("actual CLI rejects an overlapping run and releases its lock after SIGKILL", async (t) => {
  const f = fixture(t);
  f.ok("--setup");
  const blocked = f.run("--preview", true);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.output, /Another IndexNow run holds the lock/);

  f.configure({ hang: true });
  const child = spawn(process.execPath, [f.runFile, "--preview"], { cwd: f.root, env: f.env, stdio: "ignore" });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  try {
    for (let i = 0; i < 80 && !existsSync(f.marker); i++) {
      if (child.exitCode !== null) throw new Error("Mock CLI exited before obtaining the lock");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert(existsSync(f.marker), "Mock CLI did not reach a request while holding the lock");
    assert.match(f.run("--preview").output, /Another IndexNow run holds the lock/);
  } finally {
    child.kill("SIGKILL");
    await exited;
  }
  f.configure({ hang: false });
  f.ok("--preview");
  assert.equal(f.posts().length, 0);
});
