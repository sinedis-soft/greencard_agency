This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Environment variables

Create `.env` based on `.env.example` and configure:

- `BITRIX_WEBHOOK_URL` - Bitrix webhook URL for both insurance applications and the contact feedback form.
- `SMTP_HOST` - SMTP host.
- `SMTP_PORT` - SMTP port (usually `465` for implicit TLS).
- `SMTP_SECURE` - `true` for implicit TLS; use this for production. Plain SMTP is supported for local testing.
- `SMTP_USER` - SMTP login.
- `SMTP_PASS` - SMTP password.
- `SMTP_FROM` - From email address.
- `DEAL_REPORT_EMAIL_TO` - Optional address for supplementary email reports after successful CRM creation.

Insurance applications are submitted to Bitrix24 via REST: existing contacts are located by email, contacts and companies are created or updated, and one deal is created per vehicle with its registration documents (up to 10 MB per file and 20 MB per application). The application is acknowledged only after the CRM confirms creation. A supplementary email report with documents and CRM IDs can be sent when `DEAL_REPORT_EMAIL_TO` is configured; SMTP failure does not invalidate CRM success. Do not manually import that report as new deals. Contact feedback is submitted as a CRM lead.

Run `node scripts/test-lead-email.mjs` with Node.js 24 to verify the application flow against simulated Bitrix responses and a local test SMTP server without sending real email.

## SEO landing pages and locale indexation

Localized SEO landing pages live under the language-prefixed App Router tree:

```text
app/[lang]/route/<source-country>/<destination-country>/page.tsx
```

Current route landing pages:

- `/[lang]/route/belarus/poland`
- `/[lang]/route/georgia/romania`

The public URL always starts with the locale, for example:

- `/be/route/belarus/poland`
- `/en/route/georgia/romania`

### Central route metadata

All indexable app routes are listed in `app/seo.ts` in `ROUTE_META`. This metadata drives:

- `sitemap.xml` URL generation.
- `hreflang` alternates.
- canonical metadata helpers.
- static params for SEO landing pages.
- locale availability checks used by the home page SEO carousel.

Example:

```ts
export const ROUTE_META = {
  "/route/belarus/poland": {
    lastModified: "2026-05-14",
    disabledLocales: ["pl"],
  },
  "/route/georgia/romania": { lastModified: "2026-05-14" },
} as const;
```

`lastModified` is the date used in the sitemap. Update it when the page content changes materially.

### Disabling or enabling a route for a locale

Use `disabledLocales` on the route entry in `app/seo.ts`.

To disable the Polish version of Belarus -> Poland while keeping the Belarusian version enabled:

```ts
"/route/belarus/poland": {
  lastModified: "2026-05-14",
  disabledLocales: ["pl"],
},
```

Result:

- `/be/route/belarus/poland` is generated, appears in the sitemap, appears in `hreflang`, and may be shown in the home SEO carousel.
- `/pl/route/belarus/poland` is not generated as a static SEO landing page, is excluded from the sitemap and `hreflang`, and is hidden from the home SEO carousel.

To re-enable a locale, remove it from `disabledLocales`. If no locales are disabled, remove `disabledLocales` entirely:

```ts
"/route/belarus/poland": { lastModified: "2026-05-14" },
```

### Required SEO landing page pattern

Each SEO landing page should define a route constant and use the SEO helpers from `app/seo.ts`:

```ts
const BELARUS_POLAND_ROUTE = "/route/belarus/poland";

export function generateStaticParams() {
  return routeStaticParams(BELARUS_POLAND_ROUTE);
}
```

In `generateMetadata`, guard disabled locale-route combinations:

```ts
if (!isRouteLocaleIndexable(lang, BELARUS_POLAND_ROUTE)) {
  return { robots: { index: false, follow: false } };
}
```

In the page component, also guard direct access:

```ts
if (!isRouteLocaleIndexable(lang, BELARUS_POLAND_ROUTE)) {
  notFound();
}
```

Use the same route constant for:

- `pageAlternates(lang, ROUTE)`
- `pageSocialMetadata(lang, ROUTE, title, description)`
- FAQ JSON-LD `@id`
- `BreadcrumbListJsonLd` `pagePath`

This keeps canonical URLs, structured data, sitemap and page rendering in sync.

### Adding a new route SEO page

Example: add Armenia -> Germany.

1. Create the route page:

```text
app/[lang]/route/armenia/germany/page.tsx
```

2. Add route metadata in `app/seo.ts`:

```ts
"/route/armenia/germany": {
  lastModified: "2026-06-11",
  disabledLocales: ["pl", "tr"], // optional
},
```

3. Add or reuse a localized SEO dictionary for the page content and carousel copy.

4. In the page file, use the required pattern above with:

```ts
const ARMENIA_GERMANY_ROUTE = "/route/armenia/germany";
```

5. Run the verification commands below.

### Adding a page to the home SEO carousel

The home page SEO carousel is built in `app/components/Home.tsx` from the `seoCards` array. Add a card only through `isRouteLocaleIndexable` so disabled locale-route combinations stay hidden.

Example:

```ts
isRouteLocaleIndexable(lang, "/route/armenia/germany")
  ? {
      href: `/${lang}/route/armenia/germany`,
      title: armeniaGermany.carousel.cardTitle,
      text: armeniaGermany.carousel.cardText,
      cta: armeniaGermany.carousel.cta,
    }
  : null,
```

The JSX renders `seoCards.map(...)`, so after adding an item to the array no extra markup is needed.

If every SEO card is disabled for the current locale, the whole carousel section is not rendered.

### Verification after SEO route changes

After changing SEO route metadata, route pages, sitemap behavior or the home SEO carousel, run:

```bash
npm run lint
npx tsc --noEmit
npm run build
```

If dictionaries covered by the relation checker are changed, also run:

```bash
npm run check:relations
```

## GA4 funnel and key events

The website emits the following GA4 funnel events without personal data in event parameters:

- `calculator_complete` — sent when a visitor applies the calculator estimate.
- `begin_checkout` — sent when a visitor moves from the calculator toward the order form.
- `lead_form_view` — sent once per form mount/language view.
- `lead_step_1_complete` — sent after the contact/policyholder step passes native validation.
- `lead_submit_attempt` — sent before the lead API request.
- `generate_lead` — sent only after the lead API returns `{ ok: true }`; partial file fallback responses still produce a single success event.
- `lead_submit_error` — sent for failed submissions with safe status/type parameters only, not the full API response text.

GA4 key events must be marked manually in the GA4 property for:

- `generate_lead`
- `payment_link_sent`
- `purchase`

`payment_link_sent` and `purchase` are prepared event names in code, but this site currently cannot reliably determine them because payment links and final purchase status are not created in the frontend. Send `payment_link_sent` from the Bitrix24 automation stage that creates/sends the payment link. Send `purchase` from the payment provider webhook or the Bitrix24/Stripe process that confirms paid policy completion; include only non-personal order metadata such as currency, value, and internal non-PII IDs.

### Bitrix24 attribution fields blocker

The lead API accepts and validates only these attribution fields from the multipart form: `landing_page`, `page_url`, `referrer`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `gclid`, `language`, and `route`. Values are length-limited, URL fields are normalized, and arbitrary client JSON attribution is ignored.

Separate Bitrix24 custom field IDs for this attribution set are not present in the repository. Until the real `UF_CRM_*` IDs are provided, the API appends a structured attribution block to the deal `COMMENTS` without replacing the client’s vehicle comment. To complete separate-field storage, provide the Bitrix24 deal custom field IDs for each attribution key above and replace the temporary comments fallback with explicit field mappings.

### PR 2 DebugView checklist

Verify in GA4 DebugView with test data only:

1. Price calculation emits `calculator_complete` without personal data.
2. Moving to the form emits `begin_checkout` without personal data.
3. Completing the first step emits `lead_step_1_complete` without names, email, phone, passport, address, VIN, plate, or uploaded-document data.
4. A successful API response `{ ok: true }` emits exactly one `generate_lead`, including when `partialSuccess` is `true`.
5. A failed submission emits `lead_submit_error` with only safe status/type fields and no full API response text.

## Bing indexing and IndexNow

The XML sitemap lists only public canonical pages, including only genuinely
published translations. Update the appropriate content date in `app/seo.ts`
when a page changes materially (use `lastModifiedByLocale` for translation-only
changes). Do not set dates to the time of every build.

### First deployment

IndexNow uses the official [IndexNow protocol](https://www.indexnow.org/documentation).
The ownership key is generated on the production server, not committed to Git.
For an existing PM2 deployment, prefer the automated script described below.
For manual deployment, run from the site's existing directory after merging this change:

```bash
npm ci
npm run indexnow:setup
npm run build
# Restart the existing production process (e.g. the configured PM2 application).
# Wait until https://greencard.agency serves the new build.
npm run indexnow:preview
npm run indexnow:submit
```

Setup is idempotent and creates a root-level ownership text file in `public/`
plus local state in `.indexnow/`. Preserve both across deployments; keep the
state directory outside any clean/recreated release directory (or use a persistent
symlink to it). Do not commit the generated key, text file or state. A preview
performs production GET requests only and does not send anything to a search engine.

### Automated PM2 deployment

After merging this change, update the existing production checkout to obtain
`deploy.sh`. Run the script as the same system user who owns the existing PM2
application. Git, npm, PM2, curl and flock must be available on PATH.

```bash
git pull --ff-only origin main
pm2 list
./deploy.sh greencard-agency
```

Replace the example `greencard-agency` with the exact name from `pm2 list`.
For subsequent updates, the single `./deploy.sh` command with that name is sufficient. The script runs from the directory in which it
is stored, requires a clean tracked `main` checkout (except the generated
`next-env.d.ts`), pulls only fast-forward changes, prepares the ownership file,
installs dependencies (including development dependencies required for the
build), builds the website and restarts the named PM2 application. It verifies
the new Next.js build ID in the HTML returned by
`https://greencard.agency/en` plus an HTTP 200 sitemap response before calling
IndexNow. Build-ID detection is tested against the current Next.js version;
recheck it on framework upgrades.

This is an in-place deployment for the existing PM2 setup, not an atomic
zero-downtime release or a rollback mechanism. A failed build never triggers
the restart or IndexNow, but installing/building in the active checkout can
temporarily affect the currently running site. If IndexNow fails after a
successful restart, the website remains deployed; retry the submission after
the issue is resolved. No PM2 or Nginx configuration is changed by the script.

Optionally schedule a daily retry as the same system user. Replace the example
path with the actual production checkout and ensure the scheduler's PATH can
find Node and npm (especially if installed with a version manager):

```cron
0 3 * * * cd /path/to/greencard_agency && flock -n .indexnow/deploy.lock npm run indexnow:submit >> "$HOME/indexnow.log" 2>&1
```

The scheduler uses the same deployment lock to avoid running during a rebuild.
Keep `.indexnow/` between deployments. Never submit from development/preview
environments or from a build hook before publication.

The command verifies the live ownership file, reads both live sitemap sections
with cache-busting GET requests, validates that all listed pages are HTTP 200,
self-canonical, indexable and belong to the local production build ID, and
compares hashes of meaningful rendered content, metadata, structured data and
lastmod. It excludes form-only pages, administrative/API paths, private or
noindex pages and URL parameters. It includes newly retired URLs and previously
submitted URLs that disappear from the sitemap only after confirming a permanent
removal or redirect. The first run of this site-wide indexing rollout submits
the 130 live pages and 46 addresses retired by this change; older historical
removals stay in the regression list, not the notification queue. Later runs
submit only added, changed or newly retired URLs. For a newly retired public
address that was never in the sitemap, add it to both the retirement regression
list and the IndexNow-specific list.

Only HTTP 200 and 202 responses from IndexNow advance the persisted submission
state. HTTP 202 is acceptance pending key validation, not confirmation of indexing.
Other responses stop the process without marking the rejected batch as sent.
Transient GET failures have bounded retries; POST requests are not repeated
automatically (a lost response may have been accepted). On rate limits, respect
Retry-After before retrying. Do not delete persisted state to force repeat
submissions. Concurrent runs use a Linux flock on `.indexnow/indexnow.lock`;
the operating system releases it even when a process is killed. Do not remove
the lock file during an active run.

### Verification

```bash
npm run lint
npx tsc --noEmit
npm run build
npm run test:indexnow
npm run test:deploy
npm run check:bing-indexing
```

The last command checks a local production build: sitemap addresses, canonicals,
reciprocal language links, visible content, actual HTTP removal responses,
localized EURO-POLIS links, and the exclusion of order and partner forms.
The IndexNow tests mock the notification endpoint; local tests never submit
URLs to Bing. After deploying, inspect IndexNow statistics and crawling/indexing
status in Bing Webmaster Tools. Receiving an IndexNow notification does not
guarantee indexing or ranking.
