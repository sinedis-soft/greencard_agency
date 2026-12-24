import type { Metadata } from "next";
import LeadForm from "@/app/components/LeadForm";
import { BusinessHoursBanner } from "@/app/components/BusinessHoursBanner";
import { LOCALES, type Lang } from "@/app/dictionaries/header";
import { getHomeDictionary } from "@/app/dictionaries/home";
import { getPartnerDictionary } from "@/app/dictionaries/partner";
import { localePath, pageSocialMetadata } from "@/app/seo";
import { keepTypography } from "@/app/utils/typography";

function normalizeLang(value: string): Lang {
  return (LOCALES as readonly string[]).includes(value) ? (value as Lang) : "en";
}

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const lang = normalizeLang((await params).lang);
  const { title, description } = getPartnerDictionary(lang);

  return {
    title,
    description,
    robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
    alternates: { canonical: localePath(lang, "/partner") },
    ...pageSocialMetadata(lang, "/partner", title, description),
  };
}

export default async function PartnerPage({ params }: { params: Promise<{ lang: string }> }) {
  const lang = normalizeLang((await params).lang);
  const t = getPartnerDictionary(lang);

  return (
    <main id="main">
      <section className="section section--order" id="buy">
        <div className="container">
          <div className="section__hd">
            <div>
              <h1 className="section__title">{keepTypography(t.title)}</h1>
              <p className="section__desc">{t.description}</p>
              <BusinessHoursBanner dict={getHomeDictionary(lang).businessHours} />
            </div>
          </div>
          <div className="lead-form-shell">
            <LeadForm lang={lang} variant="partner" />
          </div>
        </div>
      </section>
    </main>
  );
}
