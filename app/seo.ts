import { LOCALES, type Lang } from "@/app/dictionaries/header";
import { SUPPORTED_EXPERT_LOCALES, type ExpertId } from "@/app/experts/experts";
import { ROUTE_CATALOG_LOCALES, routeDefinitionByPath } from "@/app/routeRegistry";

export const SITE_URL = "https://greencard.agency";

export const SOCIAL_PREVIEW_IMAGE = {
  url: toAbsolute("/og_twitter_image.png"),
  width: 1200,
  height: 630,
  alt: "SINEDIS border insurance online for Poland and the EU",
} as const;

export type InsuranceContentReview = {
  authorId: ExpertId;
  reviewerId: ExpertId;
  reviewedAt: string;
};

type RouteMeta = {
  lastModified?: string;
  lastModifiedByLocale?: Partial<Record<Lang, string>>;
  review?: InsuranceContentReview;
  pageType?: "insurance-route" | "expert";
  hreflangOverrides?: Partial<Record<Lang, string>>;
};

export const ROUTE_LOCALES = {
  europolis: ["ru", "en", "ka", "uk", "uz", "kk", "hy", "ar"],
  "experts/sergey-anatska": SUPPORTED_EXPERT_LOCALES,
} as const satisfies Record<string, readonly Lang[]>;

const TARIFF_PAGES_LAST_MODIFIED = "2026-11-18";

export const ROUTE_META = {
  "": {
    // All home pages received the localized application CTA on 2026-11-24.
    lastModified: "2026-11-24",
    // EURO-POLIS was added to the relevant home pages in this change.
    lastModifiedByLocale: Object.fromEntries(
      ROUTE_LOCALES.europolis.map((lang) => [lang, "2026-12-29"]),
    ),
  },
  "/about": { lastModified: "2026-10-18" },
  "/contacts": { lastModified: "2026-06-12" },
  "/routes": {
    lastModified: "2026-08-23",
    lastModifiedByLocale: {
      ru: "2026-10-18",
    },
  },
  "/product-info": { lastModified: "2026-05-08" },
  "/rules": { lastModified: "2026-05-08" },
  "/privacy": { lastModified: "2026-05-08" },
  "/cookiepolicy": { lastModified: "2026-05-08" },
  "/experts/sergey-anatska": { lastModified: "2026-07-17" },
  "/europolis": {
    lastModified: TARIFF_PAGES_LAST_MODIFIED,
    review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-09-29",
    },
    pageType: "insurance-route",
  },
  "/route/belarus/poland": {
    lastModified: TARIFF_PAGES_LAST_MODIFIED,
    review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-07-17",
    },
    pageType: "insurance-route",
  },
  "/route/belarus/lithuania": { lastModified: TARIFF_PAGES_LAST_MODIFIED, review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-07-17",
    },
    pageType: "insurance-route", },
  "/route/georgia/romania": { lastModified: TARIFF_PAGES_LAST_MODIFIED, lastModifiedByLocale: { ka: "2026-11-20" }, review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-07-17",
    },
    pageType: "insurance-route", },
  "/route/georgia/bulgaria": { lastModified: TARIFF_PAGES_LAST_MODIFIED, lastModifiedByLocale: { ka: "2026-11-20" }, review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-07-17",
    },
    pageType: "insurance-route", },
  "/route/kazakhstan/poland": { lastModified: TARIFF_PAGES_LAST_MODIFIED, review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-07-17",
    },
    pageType: "insurance-route", },
  "/route/uae/bulgaria": {
    lastModified: TARIFF_PAGES_LAST_MODIFIED,
    review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-07-20",
    },
    pageType: "insurance-route",
    hreflangOverrides: {
      ar: "ar-AE",
    },
  },
  "/route/georgia/greece": {
    lastModified: TARIFF_PAGES_LAST_MODIFIED,
    lastModifiedByLocale: { ka: "2026-11-20" },
    review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-08-15",
    },
    pageType: "insurance-route",
  },
  "/route/uae/greece": {
    lastModified: TARIFF_PAGES_LAST_MODIFIED,
    review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-07-20",
    },
    pageType: "insurance-route",
    hreflangOverrides: {
      ar: "ar-AE",
    },
  },
  "/route/albania/bulgaria": {
    lastModified: TARIFF_PAGES_LAST_MODIFIED,
    review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-07-20",
    },
    pageType: "insurance-route",
  },

  "/route/algeria/france": {
    lastModified: TARIFF_PAGES_LAST_MODIFIED,
    review: {
      authorId: "sergey-anatska",
      reviewerId: "sergey-anatska",
      reviewedAt: "2026-08-06",
    },
    pageType: "insurance-route",
    hreflangOverrides: {
      ar: "ar-DZ",
    }
  },
  
} as const satisfies Record<string, RouteMeta>;

export const ROUTES = Object.keys(ROUTE_META) as Array<keyof typeof ROUTE_META>;

export type AppRoute = keyof typeof ROUTE_META;

function normalizeRoute(route: string = ""): string {
  return route === "/" ? "" : route;
}

function routeLocaleKey(route: string): keyof typeof ROUTE_LOCALES | undefined {
  const normalizedRoute = normalizeRoute(route).replace(/^\/route\//, "").replace(/^\//, "");

  return Object.hasOwn(ROUTE_LOCALES, normalizedRoute)
    ? (normalizedRoute as keyof typeof ROUTE_LOCALES)
    : undefined;
}

export function routeLastModified(route: AppRoute, lang?: Lang): string {
  const metadata = ROUTE_META[route] as RouteMeta;

  return (lang ? metadata.lastModifiedByLocale?.[lang] : undefined) ?? metadata.lastModified ?? "";
}

export function routeContentReview(route: AppRoute): InsuranceContentReview | undefined {
  return (ROUTE_META[route] as RouteMeta).review;
}

export function requireRouteContentReview(route: AppRoute): InsuranceContentReview {
  const review = routeContentReview(route);

  if (!review) {
    throw new Error(`Missing content review metadata for ${route}`);
  }

  return review;
}

export function insurancePageRoutes(): AppRoute[] {
  return ROUTES.filter((route) => (ROUTE_META[route] as RouteMeta).pageType === "insurance-route");
}

export function routeLocales(route: string = ""): Lang[] {
  if (normalizeRoute(route) === "/routes") return [...ROUTE_CATALOG_LOCALES];

  const definition = routeDefinitionByPath(normalizeRoute(route));
  if (definition) return [...definition.locales];

  const key = routeLocaleKey(route);

  if (key) {
    return [...ROUTE_LOCALES[key]];
  }

  return [...LOCALES];
}

/** Used by the client language menu without bundling the server route dictionaries. */
export function languageNavigationRoutes(): Record<string, readonly Lang[]> {
  return Object.fromEntries(
    [...ROUTES, "/order", "/partner"].map((route) => [route, routeLocales(route)]),
  );
}

export function isRouteLocaleIndexable(lang: Lang, route: string = ""): boolean {
  return routeLocales(route).includes(lang);
}

export function routeStaticParams(route: string): Array<{ lang: Lang }> {
  return routeLocales(route).map((lang) => ({ lang }));
}

export const REGIONAL_HREFLANG_MAP: Record<Lang, string> = {
  ru: "ru",
  en: "en",
  pl: "pl-PL",

  be: "be-BY",
  uk: "uk-UA",

  kk: "kk-KZ",
  uz: "uz-UZ",
  az: "az-AZ",

  tr: "tr-TR",
  ka: "ka-GE",
  hy: "hy-AM",

  fa: "fa-IR",
  ckb: "ku-IQ",
  kmr: "ku-TR",
  ar: "ar",
  he: "he-IL",

  ro: "ro-RO",
  sr: "sr-RS",
  sq: "sq-AL",

  mn: "mn-MN",
};

export function localePath(lang: Lang, route: string = ""): string {
  const normalizedRoute = normalizeRoute(route);

  return `/${lang}${normalizedRoute}`;
}

export function toAbsolute(path: string): string {
  return new URL(path, SITE_URL).toString();
}

export function buildHreflangAlternates(
  route: string = "",
): Record<string, string> {
  const normalizedRoute = normalizeRoute(route);
  const locales = routeLocales(normalizedRoute);
  const defaultLocale = locales.includes("en") ? "en" : locales[0];

  const routeMeta = Object.hasOwn(ROUTE_META, normalizedRoute)
    ? (ROUTE_META[
        normalizedRoute as keyof typeof ROUTE_META
      ] as RouteMeta)
    : undefined;

  const alternates = Object.fromEntries(
    locales.map((locale) => {
      const hreflang =
        routeMeta?.hreflangOverrides?.[locale] ??
        REGIONAL_HREFLANG_MAP[locale];

      return [
        hreflang,
        toAbsolute(localePath(locale, normalizedRoute)),
      ];
    }),
  );

  return {
    ...alternates,
    ...(defaultLocale
      ? {
          "x-default": toAbsolute(
            localePath(defaultLocale, normalizedRoute),
          ),
        }
      : {}),
  };
}

export function pageAlternates(lang: Lang, route: string = "") {
  const normalizedRoute = normalizeRoute(route);

  return {
    canonical: localePath(lang, normalizedRoute),
    languages: buildHreflangAlternates(normalizedRoute),
  };
}


export function pageSocialMetadata(lang: Lang, route: string, title: string, description: string) {
  const normalizedRoute = normalizeRoute(route);
  const url = localePath(lang, normalizedRoute);

  return {
    openGraph: {
      type: "website" as const,

      locale: REGIONAL_HREFLANG_MAP[lang],

      url,
      siteName: "Green card agency",
      title,
      description,
      images: [SOCIAL_PREVIEW_IMAGE],
    },
    twitter: {
      card: "summary_large_image" as const,
      title,
      description,
      images: [SOCIAL_PREVIEW_IMAGE.url],
    },
  };
}
