#!/usr/bin/env bash
# Production deployment for greencard.agency. Run as the existing PM2 user.
set -euo pipefail

usage() {
  printf 'Usage: %s <PM2 application name>\n' "${0##*/}"
  printf 'Example: %s greencard-agency\n' "${0##*/}"
}

fail() {
  printf 'Deployment: %s\n' "$*" >&2
  exit 1
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  usage
  exit 0
fi

if [[ $# -ne 1 ]]; then
  usage >&2
  exit 1
fi

pm2_app="$1"
# Never pass PM2's global target, options, or numeric process IDs.
if [[ ! "$pm2_app" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$ || "$pm2_app" == "all" || "$pm2_app" =~ ^[0-9]+$ ]]; then
  fail "Specify the exact PM2 application name (not 'all', an option or a process ID)."
fi

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
repo_root="$(pwd -P)"
site_url="https://greencard.agency"

for command in git npm pm2 curl flock; do
  command -v "$command" >/dev/null 2>&1 || fail "Required command not found: $command"
done

# Serialize deployments and share this lock with any scheduled IndexNow retry.
mkdir -p -m 700 .indexnow
exec 9>.indexnow/deploy.lock
flock -n 9 || fail "Another deployment or scheduled IndexNow retry is running."

branch="$(git branch --show-current)"
[[ "$branch" == "main" ]] || fail "Run from the production checkout of main."

# Next.js itself rewrites the tracked next-env.d.ts during builds. Do not discard it.
# Reject other tracked/staged local edits rather than deploying unreviewed code.
changes="$(git status --porcelain --untracked-files=no -- . ':(exclude)next-env.d.ts')"
staged="$(git diff --cached --name-only)"
[[ -z "$changes" && -z "$staged" ]] || fail "Tracked changes exist. Commit or resolve them before deployment."

# Do not let a newly spawned PM2 daemon inherit the deployment lock descriptor.
pm2 describe "$pm2_app" >/dev/null 9>&- || fail "PM2 application not found: $pm2_app"

printf '\n=== Updating main in %s ===\n' "$repo_root"
git pull --ff-only origin main
[[ "$(git rev-parse HEAD)" == "$(git rev-parse FETCH_HEAD)" ]] || fail "Local main is ahead of the fetched origin/main; refusing to deploy local commits."

printf '\n=== Installing dependencies ===\n'
npm ci --include=dev

printf '\n=== Preparing IndexNow ownership file ===\n'
npm run indexnow:setup

printf '\n=== Building production website ===\n'
npm run build
[[ -s .next/BUILD_ID ]] || fail "Production build did not create .next/BUILD_ID."
build_id="$(< .next/BUILD_ID)"
[[ "$build_id" =~ ^[a-zA-Z0-9_-]+$ ]] || fail "Unexpected production build identifier."

printf '\n=== Restarting %s ===\n' "$pm2_app"
pm2 restart "$pm2_app" 9>&-

printf '\n=== Waiting for the new build on the public website ===\n'
ready=false
for ((attempt=1; attempt<=30; attempt++)); do
  # The App Router embeds the build ID in its rendered HTML. A sitemap HTTP
  # 200 alone could come from the old build or a reverse proxy cache.
  # Use an unrelated cache-busting value so the requested build ID is not
  # reflected through a query parameter in the response.
  probe="${RANDOM}-${RANDOM}-${attempt}"
  if html="$(curl --fail --silent --max-time 10 --header 'Cache-Control: no-cache' \
      "$site_url/en?deploy_probe=$probe")" &&
      [[ "$html" == *"$build_id"* ]] &&
      sitemap_status="$(curl --fail --silent --max-time 10 --header 'Cache-Control: no-cache' \
        --output /dev/null --write-out '%{http_code}' "$site_url/sitemap.xml?deploy_probe=$probe")" &&
      [[ "$sitemap_status" == "200" ]]; then
    ready=true
    break
  fi
  if ((attempt < 30)); then sleep 2; fi
done

[[ "$ready" == true ]] || fail "New build is not confirmed on the public website. IndexNow was not called; check PM2/Nginx and retry after the site is available."

printf '\n=== Submitting changed URLs to IndexNow ===\n'
if ! npm run indexnow:submit; then
  fail "Website is deployed, but IndexNow submission failed. Retry with flock -n .indexnow/deploy.lock npm run indexnow:submit; no rollback was attempted."
fi

printf '\n=== Deployment and IndexNow completed ===\n'
