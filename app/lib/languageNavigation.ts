import type { Lang } from "@/app/dictionaries/header";

/** Return the current known route, or the home page for an unknown URL. */
export function languageMenuRoute(
  pathname: string | null,
  currentLang: Lang,
  routes: Record<string, readonly Lang[]>,
): string {
  const segments = (pathname ?? "").replace(/\/$/, "").split("/");
  if (segments[1] !== currentLang) return "";
  const route = segments.length > 2 ? "/" + segments.slice(2).join("/") : "";
  return Object.hasOwn(routes, route) && routes[route].includes(currentLang) ? route : "";
}
