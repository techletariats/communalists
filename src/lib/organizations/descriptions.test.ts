import { describe, expect, it } from 'vitest';

import {
    describedLocales,
    descriptionFor,
    localizedDescriptionsOf,
    searchableLocales,
} from './descriptions';

describe('localizedDescriptionsOf', () => {
    it('keeps written versions, trimmed, in locale order', () => {
        expect(
            JSON.stringify(
                localizedDescriptionsOf({ zh: ' 你好 ', es: 'Hola', vi: '' })
            )
        ).toBe(JSON.stringify({ es: 'Hola', zh: '你好' }));
    });

    it('ignores unknown languages, non-strings and missing values', () => {
        expect(localizedDescriptionsOf({ fr: 'Bonjour', es: 3 })).toEqual({});
        expect(localizedDescriptionsOf(undefined)).toEqual({});
        expect(localizedDescriptionsOf('es')).toEqual({});
    });
});

describe('descriptionFor', () => {
    const org = {
        description: 'Free car repair on Saturdays.',
        descriptions: { es: 'Reparación de autos gratis los sábados.' },
    };

    it("shows the group's version for the visitor's language", () => {
        expect(descriptionFor(org, 'es')).toEqual({
            text: 'Reparación de autos gratis los sábados.',
            lang: 'es',
        });
    });

    it('falls back to the main description, with no language claimed', () => {
        expect(descriptionFor(org, 'vi')).toEqual({
            text: 'Free car repair on Saturdays.',
        });
        expect(descriptionFor({ description: 'x' }, 'es')).toEqual({
            text: 'x',
        });
        expect(descriptionFor(org, 'fr')).toEqual({
            text: 'Free car repair on Saturdays.',
        });
    });
});

describe('describedLocales', () => {
    it('lists the languages with a version', () => {
        expect(describedLocales({ zh: 'a', en: 'b' })).toEqual(['en', 'zh']);
        expect(describedLocales(undefined)).toEqual([]);
    });
});

describe('searchableLocales', () => {
    it.each([
        ['nothing written', undefined, ['en']],
        ['Spanish written', { es: 'Hola' }, ['en', 'es']],
        ['only Chinese written', { zh: '你好' }, ['en', 'zh']],
        ['an empty version', { vi: '' }, ['en']],
    ])('always keeps English: %s', (_, descriptions, expected) => {
        expect(searchableLocales(descriptions)).toEqual(expected);
    });
});
