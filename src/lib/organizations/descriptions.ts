// An organization's description in each UI language (decision #85). Pure: no
// React, Next or Firebase.
//
// `description` is the group's own text, in whatever language it writes in.
// `descriptions` holds optional versions the group writes for each UI
// language. A visitor reading the site in Spanish sees the Spanish version
// when there is one, and `description` otherwise. Nothing is translated
// automatically: organization content is written by the group (AGENTS.md →
// Languages). Design: documentation/features/16-organizations.md.

/** The UI languages a group can write a description for (the site's locales). */
export const DESCRIPTION_LOCALES = ['en', 'es', 'vi', 'zh'] as const;
export type DescriptionLocale = (typeof DESCRIPTION_LOCALES)[number];

/** Versions of the description by UI language. Only languages with text are present. */
export type LocalizedDescriptions = Partial<Record<DescriptionLocale, string>>;

const isDescriptionLocale = (value: string): value is DescriptionLocale =>
    (DESCRIPTION_LOCALES as readonly string[]).includes(value);

/**
 * Stored or submitted versions, cleaned: trimmed, empty ones dropped, unknown
 * languages ignored, always in DESCRIPTION_LOCALES order (so two equal sets
 * compare equal as JSON).
 */
export function localizedDescriptionsOf(value: unknown): LocalizedDescriptions {
    if (!value || typeof value !== 'object') return {};
    const out: LocalizedDescriptions = {};
    for (const locale of DESCRIPTION_LOCALES) {
        const text = (value as Record<string, unknown>)[locale];
        if (typeof text === 'string' && text.trim()) out[locale] = text.trim();
    }
    return out;
}

/**
 * The description to show a visitor reading the site in `locale`: the
 * group's version for that language, or its main description. `lang` is set
 * only when the text is known to be in that language.
 */
export function descriptionFor(
    org: { description: string; descriptions?: LocalizedDescriptions },
    locale: string
): { text: string; lang?: DescriptionLocale } {
    const localized = isDescriptionLocale(locale)
        ? org.descriptions?.[locale]
        : undefined;
    return localized
        ? { text: localized, lang: locale as DescriptionLocale }
        : { text: org.description };
}

/** The languages the group has written its own version for. */
export const describedLocales = (
    descriptions: LocalizedDescriptions | undefined
): DescriptionLocale[] =>
    DESCRIPTION_LOCALES.filter((locale) => !!descriptions?.[locale]);

/**
 * The languages of an organization's page that search engines should list
 * (decision #86): English, plus each language the group wrote a version for.
 * The others repeat the main description, which Google reads as duplicates.
 */
export const searchableLocales = (
    descriptions: Partial<Record<DescriptionLocale, unknown>> | undefined
): DescriptionLocale[] =>
    DESCRIPTION_LOCALES.filter(
        (locale) => locale === 'en' || !!descriptions?.[locale]
    );
