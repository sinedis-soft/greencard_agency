import type { MetadataRoute } from "next";
import { SITE_URL } from "@/app/seo";

export default function robots(): MetadataRoute.Robots {
  const partnerDisallow = ["/*/partner", "/api/partner"];

  return {
    rules: [
      {
        userAgent: "OAI-SearchBot",
        allow: "/",
        disallow: partnerDisallow,
      },
      {
        userAgent: "ChatGPT-User",
        allow: "/",
        disallow: partnerDisallow,
      },
      {
        userAgent: "GPTBot",
        allow: "/",
        disallow: partnerDisallow,
      },
      {
        userAgent: "Googlebot",
        allow: "/",
        disallow: partnerDisallow,
      },
      {
        userAgent: "Bingbot",
        allow: "/",
        disallow: partnerDisallow,
      },
      {
        userAgent: "*",
        allow: "/",
        disallow: partnerDisallow,
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}