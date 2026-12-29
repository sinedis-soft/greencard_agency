import test from "node:test";
import assert from "node:assert/strict";
import { publicUrl, parseSitemap, fingerprint, changes, submitBatch, collectSnapshot, SITE } from "./indexnow.mjs";

const url = SITE + "/en";
const item = { url, lastmod: "2026-12-29" };
const xml = (body) => `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`;
const entry = (loc = url) => `<url><loc>${loc}</loc><lastmod>2026-12-29</lastmod></url>`;
const html = (content = "Insurance") => `<html><head><title>Insurance</title><link rel="canonical" href="${url}"><meta name="description" content="Information"></head><body><main><h1>${content}</h1><a href="/en/about">About</a><form><input value="2026-12-29"></form></main><script>window.build = "1"</script></body></html>`;

test("parse only canonical public sitemap addresses", () => {
  assert.deepEqual(parseSitemap(xml(entry())), [item]);
  for (const bad of [SITE + "/en/partner", SITE + "/en/order", SITE + "/en/privacy",
    SITE + "/en?test=1", SITE + "/en#buy", "https://example.com/en", SITE + "/api/lead",
    SITE + "/en/partner/other", SITE + "/en/../api/lead"]) {
    assert.throws(() => publicUrl(bad));
  }
  assert.throws(() => parseSitemap(xml("")));
  assert.throws(() => parseSitemap(xml(entry("https://example.com/en"))));
  assert.throws(() => parseSitemap(xml("<url><loc>" + url + "</loc></url>")));
});

test("fingerprint changes when significant content changes, not when build IDs or form defaults change", () => {
  const first = fingerprint(item, html());
  assert.equal(first, fingerprint(item, html().replace('window.build = "1"', 'window.build = "2"').replace('value="2026-12-29"', 'value="2026-12-30"')));
  assert.notEqual(first, fingerprint(item, html("New insurance")));
  assert.notEqual(first, fingerprint({ ...item, lastmod: "2026-12-30" }, html()));
  assert.notEqual(first, fingerprint(item, html().replace("/en/about", "/en/contacts")));
  assert.throws(() => fingerprint(item, html().replace(url, SITE + "/ru")));
  assert.throws(() => fingerprint(item, html().replace("</head>", '<meta name="robots" content="noindex, follow"></head>')));
  assert.throws(() => fingerprint(item, html().replace("</head>", '<meta name="bingbot" content="none"></head>')));
  assert.throws(() => fingerprint(item, html(), new Headers({ "x-robots-tag": "noindex" })));
  assert.throws(() => fingerprint(item, html().replace("<h1>Insurance</h1>", "")));
});

test("deduplicate submitted changes; include confirmed removed URLs once", () => {
  const old = { [url]: "a", [SITE + "/ru"]: "b", [SITE + "/pl"]: "c" };
  const now = { [url]: "a", [SITE + "/ru"]: "updated", [SITE + "/pl"]: "removed", [SITE + "/be"]: "new" };
  assert.deepEqual(changes(old, now), [SITE + "/be", SITE + "/pl", SITE + "/ru"]);
  assert.deepEqual(changes(now, now), []);
});

test("IndexNow sends same-host URLs; accept only HTTP 200 or 202", async () => {
  const key = "indexnow-" + "0".repeat(48);
  for (const code of [200, 202]) {
    const status = await submitBatch(key, [url], async (endpoint, options) => {
      assert.equal(endpoint, "https://api.indexnow.org/indexnow");
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(options.body), {
        host: "greencard.agency", key, keyLocation: SITE + "/" + key + ".txt", urlList: [url],
      });
      return new Response(null, { status: code });
    });
    assert.equal(status, code);
  }
  for (const code of [400, 403, 422, 429, 500]) {
    await assert.rejects(submitBatch(key, [url], async () => new Response(null, { status: code })), /state not advanced/);
  }
  await assert.rejects(submitBatch(key, [SITE + "/en/partner"], () => assert.fail("Must not send")));
  await assert.rejects(submitBatch("bad-key", [url], () => assert.fail("Must not send")));
});

test("snapshot validates deployment, deduplicates unchanged pages and rechecks removals only once", async () => {
  const other = SITE + "/ru";
  const removed = SITE + "/ru/route/saudi-arabia/greece";
  const index = `<sitemapindex><sitemap><loc>${SITE}/sitemap-main.xml</loc></sitemap><sitemap><loc>${SITE}/sitemap-routes.xml</loc></sitemap></sitemapindex>`;
  let removedCalls = 0;
  let removedStatus = 404;
  const send = async (target) => {
    if (target === SITE + "/sitemap.xml") return new Response(index);
    if (target === SITE + "/sitemap-main.xml") return new Response(xml(entry(url)));
    if (target === SITE + "/sitemap-routes.xml") return new Response(xml(entry(other)));
    if (target === removed) {
      removedCalls++;
      return new Response(null, { status: removedStatus });
    }
    assert([url, other].includes(target), "Never request an unapproved address");
    return new Response(html().replace(url, target), { headers: { "content-type": "text/html" } });
  };
  const initial = await collectSnapshot({}, [removed], send);
  assert.equal(removedCalls, 1);
  assert.equal(initial[removed], "removed");
  const next = await collectSnapshot(initial, [removed], send);
  assert.deepEqual(changes(initial, next), []);
  assert.equal(removedCalls, 1);
  removedStatus = 200;
  await assert.rejects(collectSnapshot({}, [removed], send), /Removed URL still available/);
  await assert.rejects(collectSnapshot({}, [url], send), /Retired URL returned to the sitemap/);
});

test("verification GETs use transient retries but POSTs and long rate limits do not", async () => {
  const { request, verificationRequest } = await import("./indexnow.mjs");
  const delays = [];
  let attempts = 0;
  const response = await request(url, {}, async () => {
    attempts++;
    if (attempts === 1) throw new TypeError("network disconnected");
    if (attempts === 2) return new Response(null, { status: 503, headers: { "retry-after": "2" } });
    return new Response("success");
  }, async (ms) => delays.push(ms));
  assert.equal(response.status, 200);
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [500, 2000]);
  for (const [options, code, headers] of [
    [{ method: "POST" }, 503, {}],
    [{}, 429, { "retry-after": "60" }],
    [{}, 404, {}],
  ]) {
    let calls = 0;
    const r = await request(url, options, async () => {
      calls++;
      return new Response(null, { status: code, headers });
    }, () => assert.fail("Must not retry"));
    assert.equal(r.status, code);
    assert.equal(calls, 1);
  }
  const probeUrls = [];
  for (let i = 0; i < 2; i++) await verificationRequest(url, async (probe) => {
    probeUrls.push(probe);
    const parsed = new URL(probe);
    assert.equal(parsed.origin + parsed.pathname, url);
    assert.match(parsed.searchParams.get("_indexnow_probe"), /^[0-9a-f]{24}$/);
  });
  assert.notEqual(probeUrls[0], probeUrls[1]);
  assert.throws(() => verificationRequest("https://example.com/en"));
  assert.throws(() => parseSitemap(xml(entry(SITE + "/en/../ru"))));
});
