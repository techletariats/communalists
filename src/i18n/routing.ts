import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
    locales: ['en', 'es', 'vi', 'zh'],
    defaultLocale: 'en',
    // `/` always goes to `/en` (decision #83), whatever the browser's language
    // or an earlier choice: one address for search engines and x-default.
    localeDetection: false,
});

export type Locale = (typeof routing.locales)[number];

/** Each locale's name in its own language, for the language switcher. */
export const localeNames: Record<Locale, string> = {
    en: 'English',
    es: 'Español',
    vi: 'Tiếng Việt',
    zh: '中文',
};
