import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const script = new URL("../deploy.sh", import.meta.url);
const fixtureBuildId = "test-build-84a";
const pm2Name = "greencard-test";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "gca-deploy-test-"));
  const repo = join(root, "production checkout");
  const bin = join(root, "bin");
  const log = join(root, "commands.log");
  mkdirSync(repo);
  mkdirSync(bin);
  copyFileSync(script, join(repo, "deploy.sh"));
  chmodSync(join(repo, "deploy.sh"), 0o755);
  writeFileSync(log, "");

  // All Git, npm, PM2 and HTTP actions are simulated; no server or search
  // engine is contacted. Use the actual Bash and flock implementations.
  const dispatcher = join(bin, "mock-command");
  writeFileSync(dispatcher, `#!/usr/bin/env bash
set -euo pipefail
cmd="\${0##*/}"
printf '%s %s\\n' "$cmd" "$*" >> "$MOCK_LOG"
if [[ "\${MOCK_FAIL:-}" == "$cmd $*" ]]; then exit 7; fi
case "$cmd" in
  git)
    case "$1" in
      branch) printf '%s\\n' "\${MOCK_BRANCH:-main}" ;;
      status) printf '%s' "\${MOCK_CHANGES:-}" ;;
      diff) printf '%s' "\${MOCK_STAGED:-}" ;;
      pull) ;;
      rev-parse)
        if [[ "$2" == "FETCH_HEAD" ]]; then printf '%s\\n' "remote-sha"
        else printf '%s\\n' "\${MOCK_HEAD:-remote-sha}"; fi ;;
      *) exit 92 ;;
    esac ;;
  npm)
    if [[ "$*" == "run build" ]]; then
      mkdir -p .next
      printf '%s' "$MOCK_BUILD_ID" > .next/BUILD_ID
    fi ;;
  pm2) ;;
  curl)
    if [[ "$*" == *"/en?deploy_probe="* ]]; then
      if [[ "\${MOCK_STALE:-}" == 1 ]]; then
        printf '%s' '<html>old build</html>'
      else
        printf '<html>current build %s</html>' "$MOCK_BUILD_ID"
      fi
    elif [[ "$*" == *"/sitemap.xml?deploy_probe="* ]]; then
      printf '%s' "\${MOCK_SITEMAP_STATUS:-200}"
    else
      exit 93
    fi ;;
  sleep) ;;
  *) exit 94 ;;
esac
`, { mode: 0o755 });
  for (const command of ["git", "npm", "pm2", "curl", "sleep"]) {
    symlinkSync(dispatcher, join(bin, command));
  }

  const env = {
    ...process.env,
    PATH: bin + ":" + process.env.PATH,
    MOCK_LOG: log,
    MOCK_BUILD_ID: fixtureBuildId,
  };
  t.after(() => rmSync(root, { recursive: true, force: true }));

  function run(overrides = {}, args = [pm2Name], lock = false) {
    const deploy = join(repo, "deploy.sh");
    if (lock) mkdirSync(join(repo, ".indexnow"), { recursive: true });
    const child = spawnSync(
      lock ? "flock" : "bash",
      lock ? ["-n", join(repo, ".indexnow", "deploy.lock"), "bash", deploy, ...args] : [deploy, ...args],
      { cwd: root, env: { ...env, ...overrides }, encoding: "utf8", timeout: 15_000 },
    );
    assert.ifError(child.error);
    return {
      status: child.status,
      output: child.stdout + child.stderr,
      commands: readFileSync(log, "utf8").trim().split("\n").filter(Boolean),
    };
  }
  return { run };
}

test("deploy from any working directory, submit only after successful restart and new-build proof", (t) => {
  const { run } = fixture(t);
  const r = run();
  assert.equal(r.status, 0, r.output);
  const order = [
    "git pull --ff-only origin main",
    "npm ci --include=dev",
    "npm run indexnow:setup",
    "npm run build",
    "pm2 restart " + pm2Name,
  ];
  let last = -1;
  for (const command of order) {
    const position = r.commands.indexOf(command);
    assert(position > last, command);
    last = position;
  }
  const home = r.commands.findIndex((c) => c.startsWith("curl ") && c.includes("/en?deploy_probe="));
  const sitemap = r.commands.findIndex((c) => c.startsWith("curl ") && c.includes("/sitemap.xml?deploy_probe="));
  assert(home > last && sitemap > home);
  assert(r.commands.indexOf("npm run indexnow:submit") > sitemap);
  assert.equal(r.commands.filter((c) => c === "npm run indexnow:submit").length, 1);
});

for (const failing of [
  "pm2 describe " + pm2Name,
  "git pull --ff-only origin main",
  "npm ci --include=dev",
  "npm run indexnow:setup",
  "npm run build",
  "pm2 restart " + pm2Name,
]) {
  test("does not submit after failed " + failing, (t) => {
    const r = fixture(t).run({ MOCK_FAIL: failing });
    assert.notEqual(r.status, 0);
    assert(!r.commands.includes("npm run indexnow:submit"));
    if (!failing.startsWith("pm2 restart")) assert(!r.commands.includes("pm2 restart " + pm2Name));
  });
}

test("old build or unavailable sitemap is not submitted", async (t) => {
  for (const [label, overrides] of [
    ["old build", { MOCK_STALE: "1" }],
    ["unavailable sitemap", { MOCK_SITEMAP_STATUS: "503" }],
  ]) {
    await t.test(label, (caseTest) => {
      const r = fixture(caseTest).run(overrides);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /New build is not confirmed/);
      assert(!r.commands.includes("npm run indexnow:submit"));
    });
  }
});

test("IndexNow failure explicitly reports that deployment succeeded, without retrying restart", (t) => {
  const r = fixture(t).run({ MOCK_FAIL: "npm run indexnow:submit" });
  assert.notEqual(r.status, 0);
  assert.match(r.output, /Website is deployed, but IndexNow submission failed/);
  assert.equal(r.commands.filter((c) => c === "pm2 restart " + pm2Name).length, 1);
});

test("reject non-main, local modifications, local commits, and invalid PM2 target", async (t) => {
  for (const [label, overrides, args] of [
    ["branch", { MOCK_BRANCH: "feature" }],
    ["tracked changes", { MOCK_CHANGES: " M app/page.tsx" }],
    ["staged changes", { MOCK_STAGED: "next-env.d.ts" }],
    ["local commits", { MOCK_HEAD: "local-sha" }],
    ["all", {}, ["all"]],
    ["numeric target", {}, ["0"]],
    ["option", {}, ["--update-env"]],
    ["missing target", {}, []],
  ]) {
    await t.test(label, (caseTest) => {
      const r = fixture(caseTest).run(overrides, args);
      assert.notEqual(r.status, 0);
      assert(!r.commands.includes("npm ci --include=dev"));
      assert(!r.commands.some((c) => c.startsWith("pm2 restart ")));
      assert(!r.commands.includes("npm run indexnow:submit"));
    });
  }
});

test("a concurrent deployment or retry is rejected", (t) => {
  const r = fixture(t).run({}, [pm2Name], true);
  assert.notEqual(r.status, 0);
  assert.match(r.output, /Another deployment or scheduled IndexNow retry/);
  assert(!r.commands.includes("npm ci --include=dev"));
});
