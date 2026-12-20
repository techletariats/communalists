import { describe, expect, it } from 'vitest';

import { localize, previewsFor, readDefinition } from './index';
import {
    SNAPSHOT_BYTE_LIMIT,
    buildSnapshot,
    readSnapshot,
    snapshotBytes,
    snapshotOversized,
    toDefinitionSummary,
} from './snapshot';

const text = (word: string, details = '') => ({
    word,
    definition: `${word} means something.`,
    details,
});
const word = (slug: string, updatedAt?: number) =>
    readDefinition(
        slug,
        {
            text: {
                en: text(slug, 'Long explanation.'),
                es: text(`${slug}-es`),
                vi: text(''),
                zh: text(`${slug}-zh`),
            },
            related: ['other'],
            resources: [
                { id: 'r1', type: 'link', title: 'A', url: 'https://a.org' },
            ],
        },
        { updatedAt }
    );

describe('the dictionary snapshot', () => {
    it('keeps only what lists need: words, short definitions and when they were saved', () => {
        const summary = toDefinitionSummary(word('mutual-aid', 1000));
        expect(summary).toEqual({
            slug: 'mutual-aid',
            text: {
                en: {
                    word: 'mutual-aid',
                    definition: 'mutual-aid means something.',
                },
                es: {
                    word: 'mutual-aid-es',
                    definition: 'mutual-aid-es means something.',
                },
                vi: { word: '', definition: ' means something.' },
                zh: {
                    word: 'mutual-aid-zh',
                    definition: 'mutual-aid-zh means something.',
                },
            },
            updatedAt: 1000,
        });
        expect(summary).not.toHaveProperty('related');
        expect(summary).not.toHaveProperty('resources');
    });

    it('leaves out updatedAt when the word has none', () => {
        expect(toDefinitionSummary(word('a'))).not.toHaveProperty('updatedAt');
    });

    it('builds a map by slug and reads it back sorted by slug', () => {
        const words = buildSnapshot([word('zine'), word('aid', 5)]);
        expect(Object.keys(words)).toEqual(['zine', 'aid']);
        const read = readSnapshot({ words, builtAt: 1 });
        expect(read?.map((w) => w.slug)).toEqual(['aid', 'zine']);
        expect(read?.[0]).toEqual(words.aid);
    });

    it('is not built when missing, empty of builtAt, or without words', () => {
        const words = buildSnapshot([word('aid')]);
        expect(readSnapshot(undefined)).toBeNull();
        expect(readSnapshot({ words })).toBeNull();
        expect(readSnapshot({ builtAt: 1 })).toBeNull();
        expect(readSnapshot({ words: {}, builtAt: 1 })).toEqual([]);
    });

    it('reads damaged entries without throwing', () => {
        const read = readSnapshot({
            builtAt: 1,
            words: { odd: { text: { en: { word: 3 } }, updatedAt: 'x' } },
        });
        expect(read).toEqual([
            {
                slug: 'odd',
                text: {
                    en: { word: '', definition: '' },
                    es: { word: '', definition: '' },
                    vi: { word: '', definition: '' },
                    zh: { word: '', definition: '' },
                },
            },
        ]);
    });

    it('localizes and previews a summary like the full word (no details)', () => {
        const full = word('aid', 5);
        const summary = toDefinitionSummary(full);
        for (const locale of ['en', 'es', 'vi', 'zh']) {
            const { details, ...rest } = localize(full, locale);
            void details;
            expect(localize(summary, locale)).toEqual({ ...rest, details: [] });
        }
        expect(previewsFor([summary], 'vi')).toEqual(previewsFor([full], 'vi'));
    });
});

describe('snapshot size', () => {
    it('measures UTF-8 bytes, so Chinese and Vietnamese count fully', () => {
        expect(snapshotBytes({})).toBe(2);
        const words = buildSnapshot([word('aid')]);
        expect(snapshotBytes(words)).toBe(
            new TextEncoder().encode(JSON.stringify(words)).length
        );
    });

    it('flags a snapshot over the limit', () => {
        const words = buildSnapshot([word('aid'), word('zine')]);
        expect(snapshotOversized(words)).toBe(false);
        expect(snapshotOversized(words, snapshotBytes(words) - 1)).toBe(true);
        expect(SNAPSHOT_BYTE_LIMIT).toBeLessThan(1_048_576);
    });

    it('fits today’s dictionary size with room to grow', () => {
        // 300 words with the longest short definitions allowed (300
        // characters) in all four languages, Chinese at 3 bytes a character.
        const long = (n: number, char: string) => char.repeat(n);
        const words = buildSnapshot(
            Array.from({ length: 300 }, (_, i) =>
                readDefinition(`word-${i}`, {
                    text: {
                        en: { word: `Word ${i}`, definition: long(300, 'a') },
                        es: {
                            word: `Palabra ${i}`,
                            definition: long(300, 'á'),
                        },
                        vi: { word: `Từ ${i}`, definition: long(300, 'ệ') },
                        zh: { word: `词${i}`, definition: long(300, '词') },
                    },
                })
            )
        );
        expect(snapshotOversized(words)).toBe(false);
    });
});
