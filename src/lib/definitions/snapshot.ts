// The dictionary snapshot: every word's short form (its word and short
// definition in each language, and when it was last saved) in one document,
// `meta/definitions`, so the dictionary's lists, /api/definitions and the
// sitemap read one document instead of every word (decision #87,
// documentation/technical/firebase.md → "The dictionary snapshot"). Pure: the
// Firestore side is ./store.ts.

import {
    DEFINITION_LOCALES,
    type Definition,
    type DefinitionLocale,
} from './index';

/** What lists need of a word: no "More about it", related words or resources (those stay on the word's own page). */
export interface DefinitionSummary {
    slug: string;
    text: Record<DefinitionLocale, { word: string; definition: string }>;
    updatedAt?: number;
}

/** The stored map, keyed by slug. */
export type SnapshotWords = Record<string, DefinitionSummary>;

/**
 * The most a snapshot may hold, in bytes. Firestore's limit is 1 MiB per
 * document; this leaves room for its own overhead. 256 words were about
 * 227 KB (2026-12-20), so roughly 1,000 words fit.
 */
export const SNAPSHOT_BYTE_LIMIT = 900_000;

export function toDefinitionSummary(definition: Definition): DefinitionSummary {
    const text = {} as DefinitionSummary['text'];
    for (const locale of DEFINITION_LOCALES)
        text[locale] = {
            word: definition.text[locale].word,
            definition: definition.text[locale].definition,
        };
    return {
        slug: definition.slug,
        text,
        ...(definition.updatedAt ? { updatedAt: definition.updatedAt } : {}),
    };
}

/** Every word's summary, keyed by slug, ready to store. */
export function buildSnapshot(
    definitions: readonly Definition[]
): SnapshotWords {
    const words: SnapshotWords = {};
    for (const definition of definitions)
        words[definition.slug] = toDefinitionSummary(definition);
    return words;
}

/** The snapshot's size in bytes (UTF-8 JSON, close to what Firestore counts). */
export const snapshotBytes = (words: SnapshotWords) =>
    new TextEncoder().encode(JSON.stringify(words)).length;

/** Too big to store in one document. */
export const snapshotOversized = (
    words: SnapshotWords,
    limit: number = SNAPSHOT_BYTE_LIMIT
) => snapshotBytes(words) > limit;

const str = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * A stored snapshot as a list sorted by slug, or null when it isn't built
 * (missing, or no `builtAt`: it was never finished or was marked too big).
 * Each entry is read defensively, like readDefinition.
 */
export function readSnapshot(
    data: Record<string, unknown> | undefined
): DefinitionSummary[] | null {
    if (!data?.builtAt || typeof data.words !== 'object' || !data.words)
        return null;
    return Object.entries(data.words as Record<string, unknown>)
        .map(([slug, raw]) => {
            const value = (raw ?? {}) as Record<string, unknown>;
            const stored = (value.text ?? {}) as Record<string, unknown>;
            const text = {} as DefinitionSummary['text'];
            for (const locale of DEFINITION_LOCALES) {
                const entry = (stored[locale] ?? {}) as Record<string, unknown>;
                text[locale] = {
                    word: str(entry.word),
                    definition: str(entry.definition),
                };
            }
            return {
                slug,
                text,
                ...(typeof value.updatedAt === 'number'
                    ? { updatedAt: value.updatedAt }
                    : {}),
            };
        })
        .sort((a, b) => a.slug.localeCompare(b.slug));
}
