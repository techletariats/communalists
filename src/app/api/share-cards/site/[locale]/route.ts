import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';

import { routing } from '@/i18n/routing';
import { stripMarkup } from '@/lib/share-cards';

import { fallbackCard, siteCard, notFoundCard } from '../../card';

// GET /api/share-cards/site/{locale} → the site's link-preview image
// (decision #81): the homepage headline and subtitle in that language, next
// to the homepage photo. Nothing personal, so it has no version.

export async function GET(
    _request: Request,
    { params }: RouteContext<'/api/share-cards/site/[locale]'>
) {
    const { locale } = await params;
    if (!hasLocale(routing.locales, locale)) return notFoundCard();
    try {
        const t = await getTranslations({ locale, namespace: 'Home.banner' });
        return await siteCard({
            headline: t('title'),
            subtitle: stripMarkup(t.raw('subtitle') as string),
        });
    } catch (error) {
        return fallbackCard(error);
    }
}
