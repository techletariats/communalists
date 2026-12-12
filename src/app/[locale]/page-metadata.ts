import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';

import type { Locale } from '@/i18n/routing';
import { keywordList, localizedAlternates, OG_LOCALES } from '@/lib/seo';
import { SHARE_CARD_SIZE } from '@/lib/share-cards';
import { routing } from '@/i18n/routing';

// Every public page's metadata goes through here, so titles, descriptions,
// language links and the share image stay consistent
// (documentation/technical/seo.md). Next.js replaces a parent's `openGraph`
// and `twitter` objects instead of merging them, so each page sets them in
// full, image included.

export const SITE_NAME = 'Communalists';

/**
 * The site's link preview (decision #81): a card with the homepage headline
 * and subtitle in the page's language beside the homepage photo, with alt
 * text in that language. If drawing fails, the route sends the photo alone.
 */
export async function shareImages(locale: Locale) {
    const t = await getTranslations({ locale, namespace: 'Home.banner' });
    return [
        {
            url: `/api/share-cards/site/${locale}`,
            ...SHARE_CARD_SIZE,
            alt: `${t('title')}. ${t('imageAlt')}`,
        },
    ];
}

/** Open Graph and Twitter fields every page shares. */
export async function socialDefaults(locale: Locale) {
    const images = await shareImages(locale);
    return {
        openGraph: {
            siteName: SITE_NAME,
            locale: OG_LOCALES[locale],
            alternateLocale: routing.locales
                .filter((l) => l !== locale)
                .map((l) => OG_LOCALES[l]),
            images,
        },
        twitter: { card: 'summary_large_image' as const, images },
    };
}

interface PageMetadataInput {
    /** The page's address without a locale, from src/lib/paths.ts ('/' for home). */
    path: string;
    title: string;
    description: string;
    /** Page-specific keywords; the site's own are added after them. */
    keywords?: readonly string[];
    /** Skip the "| Communalists" suffix (the home page already names it). */
    absoluteTitle?: boolean;
    type?: 'website' | 'article' | 'profile';
    /**
     * This page's own preview image instead of the site's (a share card,
     * decision #72), 1200×630, with alt text in the page's language.
     */
    image?: { url: string; alt: string };
    /** Languages search engines should list, when not all four (decision #86). */
    searchLocales?: readonly Locale[];
}

export async function pageMetadata({
    path,
    title,
    description,
    keywords,
    absoluteTitle,
    type = 'website',
    image,
    searchLocales,
}: PageMetadataInput): Promise<Metadata> {
    const locale = (await getLocale()) as Locale;
    const t = await getTranslations('Metadata');
    const social = await socialDefaults(locale);
    const images = image
        ? [{ ...image, ...SHARE_CARD_SIZE }]
        : social.openGraph.images;
    const alternates = localizedAlternates(path, locale, searchLocales);
    return {
        title: absoluteTitle ? { absolute: title } : title,
        description,
        keywords: keywordList(keywords, t('keywords')),
        alternates,
        openGraph: {
            ...social.openGraph,
            type,
            title,
            description,
            url: alternates.canonical,
            images,
        },
        twitter: { ...social.twitter, title, description, images },
    };
}
