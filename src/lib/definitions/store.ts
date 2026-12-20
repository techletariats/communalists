import 'server-only';

import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { cacheLife, cacheTag } from 'next/cache';
import { cache } from 'react';

import { getAdminDb } from '@/lib/firebase/admin';
import { logRead } from '@/lib/firebase/read-log';

import {
    changedFields,
    cleanRelated,
    readDefinition,
    type Definition,
    type DefinitionInput,
} from './index';
import {
    SNAPSHOT_BYTE_LIMIT,
    buildSnapshot,
    readSnapshot,
    snapshotBytes,
    snapshotOversized,
    toDefinitionSummary,
    type DefinitionSummary,
    type SnapshotWords,
} from './snapshot';

// The dictionary in Firestore (design: documentation/features/19-dictionary.md).
//
//   definitions/{slug}   one word: its text in every language, related
//                        slugs, resources, created and updated info
//   meta/definitions     the snapshot: every word's summary (./snapshot.ts),
//                        { words: { [slug]: summary }, builtAt }
//
// Admin SDK only; rules deny clients. Only super users write, and every
// write goes in adminLog. Every write here also updates the snapshot
// (syncSnapshot), so lists read one document instead of every word
// (decision #87, documentation/technical/firebase.md).

const db = () => getAdminDb();
const definitions = () => db().collection('definitions');
const snapshotRef = () => db().collection('meta').doc('definitions');
const millis = (value: unknown) =>
    value && typeof (value as { toMillis?: unknown }).toMillis === 'function'
        ? (value as { toMillis: () => number }).toMillis()
        : undefined;

/** Every word (the index, the admin list, related words). */
export const DEFINITIONS_TAG = 'definitions';
/** One word's page. */
export const definitionTag = (slug: string) => `definition:${slug}`;

function toDefinition(
    snapshot: FirebaseFirestore.DocumentSnapshot
): Definition | null {
    if (!snapshot.exists) return null;
    const data = snapshot.data()!;
    return readDefinition(snapshot.id, data, {
        createdAt: millis(data.createdAt),
        updatedAt: millis(data.updatedAt),
    });
}

/**
 * Every word's summary (word and short definition in each language, when it
 * was saved), cached: the letter pages, related words, /api/definitions, the
 * sitemap and the admin list. One read of the snapshot on a cache miss, where
 * it used to be one read per word (207,616 reads in Query Insights,
 * 2026-12-20). A word's own page reads its document (getDefinition).
 */
export async function getDefinitions(): Promise<DefinitionSummary[]> {
    'use cache';
    cacheTag(DEFINITIONS_TAG);
    cacheLife('days');
    return readDefinitionsSnapshot();
}

/**
 * Every word's summary, from the snapshot (no cache: getDefinitions wraps
 * it). When the snapshot is missing or not built, reads the collection once,
 * logs it, and stores the snapshot so the next read is one document. If
 * storing fails, or it's too big, the words still come back.
 */
export async function readDefinitionsSnapshot(): Promise<DefinitionSummary[]> {
    logRead('meta');
    const stored = readSnapshot((await snapshotRef().get()).data());
    if (stored) return stored;
    console.warn(
        '[definitions] snapshot missing; reading every word once to build it'
    );
    try {
        return Object.values((await rebuildDefinitionsSnapshot()).words);
    } catch (error) {
        console.error(
            '[definitions] snapshot rebuild failed; reading every word',
            (error as Error).message
        );
        return (await readEveryWord()).map(toDefinitionSummary);
    }
}

async function readEveryWord(): Promise<Definition[]> {
    const snapshot = await definitions().get();
    logRead('definitions', Math.max(snapshot.size, 1));
    return snapshot.docs.flatMap((doc) => toDefinition(doc) ?? []);
}

export interface RebuildSnapshotResult {
    /** Every word's summary (also when it was too big to store). */
    words: SnapshotWords;
    /** Word documents read to build it. */
    read: number;
    /** The snapshot's approximate size in bytes (the limit is 1 MiB). */
    bytes: number;
    /** Too big to store: the old snapshot was deleted, so reads use the collection. */
    oversized: boolean;
}

/**
 * Rebuilds the snapshot from `definitions`: one read per word. Safe to
 * repeat (`pnpm definitions:rebuild`). When it would pass
 * SNAPSHOT_BYTE_LIMIT, logs an error, deletes the old snapshot (so nothing
 * stale is shown) and stores nothing: reads then use the collection.
 */
export async function rebuildDefinitionsSnapshot(): Promise<RebuildSnapshotResult> {
    const all = await readEveryWord();
    const words = buildSnapshot(all);
    const bytes = snapshotBytes(words);
    const result = { words, read: all.length, bytes };
    if (snapshotOversized(words)) {
        console.error(
            `[definitions] snapshot too big (${bytes} bytes, limit ${SNAPSHOT_BYTE_LIMIT}); reading the collection instead. Split it into shards (see documentation/technical/firebase.md).`
        );
        await snapshotRef().delete();
        return { ...result, oversized: true };
    }
    await snapshotRef().set({ words, builtAt: Date.now() });
    return { ...result, oversized: false };
}

/**
 * Brings these words' entries up to date from their documents: added,
 * replaced, or removed when gone. One transaction: one read per word plus
 * the snapshot, one write. When the snapshot isn't built yet, builds it
 * instead (so the first save after a deploy seeds it). Never fails the
 * write that called it: a failure is logged, and the next rebuild repairs it.
 */
export async function syncSnapshot(slugs: readonly string[]): Promise<void> {
    if (!slugs.length) return;
    try {
        const built = await db().runTransaction(async (tx) => {
            const refs = slugs.map((slug) => definitions().doc(slug));
            const [current, ...docs] = await tx.getAll(snapshotRef(), ...refs);
            logRead('meta');
            logRead('definitions', docs.length);
            const data = current.data();
            if (!readSnapshot(data)) return false;
            const words = { ...((data!.words ?? {}) as SnapshotWords) };
            const changes: Record<string, unknown> = {};
            for (const doc of docs) {
                const definition = toDefinition(doc);
                if (definition) {
                    words[doc.id] = toDefinitionSummary(definition);
                    changes[doc.id] = words[doc.id];
                } else {
                    delete words[doc.id];
                    changes[doc.id] = FieldValue.delete();
                }
            }
            if (snapshotOversized(words)) {
                console.error(
                    `[definitions] snapshot would pass ${SNAPSHOT_BYTE_LIMIT} bytes; reading the collection instead. Split it into shards (see documentation/technical/firebase.md).`
                );
                tx.delete(snapshotRef());
                return true;
            }
            // Only these words' fields, so a concurrent change to another
            // word isn't overwritten.
            tx.set(
                snapshotRef(),
                { words: changes },
                {
                    mergeFields: Object.keys(changes).map(
                        (slug) => new FieldPath('words', slug)
                    ),
                }
            );
            return true;
        });
        if (!built) await rebuildDefinitionsSnapshot();
    } catch (error) {
        console.error(
            '[definitions] could not update the snapshot for',
            slugs.join(', '),
            (error as Error).message
        );
    }
}

async function readOne(slug: string): Promise<Definition | null> {
    logRead('definitions');
    return toDefinition(await definitions().doc(slug).get());
}

/** One word, cached. */
export async function getDefinition(slug: string): Promise<Definition | null> {
    'use cache';
    cacheTag(definitionTag(slug));
    cacheLife('days');
    return readOne(slug);
}

/** One word, straight from Firestore (to confirm a cached miss). */
export const getDefinitionFresh = cache(readOne);

export type SaveDefinitionResult =
    | { ok: true; fields: string[] }
    | { ok: false; error: 'slugTaken' | 'notFound' };

/**
 * A super user adds a word (`mode: 'create'`) or edits one. Checked on fresh
 * data in one transaction: a new slug must be free, an edited word must
 * exist. Related slugs that aren't words are dropped. Editing keeps the
 * resources and when it was created. Each save goes in adminLog.
 */
export async function saveDefinition(
    adminUid: string,
    mode: 'create' | 'edit',
    input: DefinitionInput
): Promise<SaveDefinitionResult> {
    const ref = definitions().doc(input.slug);
    const result = await db().runTransaction(async (tx) => {
        const [existing, all] = await Promise.all([
            tx.get(ref),
            tx.get(definitions().select()),
        ]);
        logRead('definitions', 1 + Math.max(all.size, 1));
        if (mode === 'create' && existing.exists)
            return { ok: false, error: 'slugTaken' } as const;
        if (mode === 'edit' && !existing.exists)
            return { ok: false, error: 'notFound' } as const;

        const related = cleanRelated(
            input.slug,
            input.related,
            new Set(all.docs.map((doc) => doc.id))
        );
        const now = FieldValue.serverTimestamp();
        const before = toDefinition(existing);
        const fields = before
            ? changedFields(before, { ...input, related })
            : [];
        if (mode === 'edit' && fields.length === 0)
            return { ok: true, fields } as const; // nothing to save or log

        const text = JSON.parse(JSON.stringify(input.text));
        if (mode === 'create') {
            tx.create(ref, {
                slug: input.slug,
                text,
                related,
                resources: [],
                createdBy: adminUid,
                createdAt: now,
                updatedBy: adminUid,
                updatedAt: now,
            });
        } else {
            tx.update(ref, {
                text,
                related,
                updatedBy: adminUid,
                updatedAt: now,
            });
        }
        tx.create(db().collection('adminLog').doc(), {
            action: mode === 'create' ? 'createDefinition' : 'editDefinition',
            definition: { slug: input.slug, word: input.text.en.word },
            actorUid: adminUid,
            ...(fields.length ? { fields } : {}),
            createdAt: now,
        });
        return { ok: true, fields } as const;
    });
    if (result.ok && (mode === 'create' || result.fields.length))
        await syncSnapshot([input.slug]);
    return result;
}

export type UpdateDefinitionTextResult =
    | { ok: true; fields: string[] }
    | { ok: false; error: 'notFound' | 'changed' };

/**
 * A super user replaces one word's text from an uploaded file
 * (/admin/definitions/upload). Related words and resources stay as they are.
 * `expectedUpdatedAt` is when the word was last saved as the super user
 * reviewed it: if it was saved since, nothing changes (`changed`), so an
 * upload never quietly undoes someone else's edit. Logged in adminLog as an
 * edit made by upload.
 */
export async function updateDefinitionText(
    adminUid: string,
    slug: string,
    text: DefinitionInput['text'],
    expectedUpdatedAt: number | null
): Promise<UpdateDefinitionTextResult> {
    const ref = definitions().doc(slug);
    const result = await db().runTransaction(async (tx) => {
        const before = toDefinition(await tx.get(ref));
        logRead('definitions');
        if (!before) return { ok: false, error: 'notFound' } as const;
        if ((before.updatedAt ?? null) !== expectedUpdatedAt)
            return { ok: false, error: 'changed' } as const;
        const fields = changedFields(before, {
            slug,
            text,
            related: before.related,
        });
        if (fields.length === 0) return { ok: true, fields } as const;

        const now = FieldValue.serverTimestamp();
        tx.update(ref, {
            text: JSON.parse(JSON.stringify(text)),
            updatedBy: adminUid,
            updatedAt: now,
        });
        tx.create(db().collection('adminLog').doc(), {
            action: 'editDefinition',
            definition: { slug, word: text.en.word },
            actorUid: adminUid,
            fields,
            via: 'upload',
            createdAt: now,
        });
        return { ok: true, fields } as const;
    });
    if (result.ok && result.fields.length) await syncSnapshot([slug]);
    return result;
}

export type DeleteDefinitionResult =
    | {
          ok: true;
          /** English word, for the message afterward. */
          word: string;
          /** Words whose related list it was taken off. */
          unlinked: string[];
      }
    | { ok: false; error: 'notFound' };

/**
 * A super user removes a word for good, and takes it off every other word's
 * related list in the same transaction. The adminLog entry keeps a copy of
 * its text, related words and resources, so it could be put back by hand.
 */
export async function deleteDefinition(
    adminUid: string,
    slug: string
): Promise<DeleteDefinitionResult> {
    const ref = definitions().doc(slug);
    const result = await db().runTransaction(async (tx) => {
        const before = toDefinition(await tx.get(ref));
        logRead('definitions');
        if (!before) return { ok: false, error: 'notFound' } as const;
        const linking = await tx.get(
            definitions().where('related', 'array-contains', slug)
        );
        logRead('definitions', Math.max(linking.size, 1));

        const unlinked = linking.docs
            .map((doc) => doc.id)
            .filter((id) => id !== slug);
        for (const id of unlinked)
            tx.update(definitions().doc(id), {
                related: FieldValue.arrayRemove(slug),
            });
        tx.delete(ref);
        tx.create(db().collection('adminLog').doc(), {
            action: 'deleteDefinition',
            definition: { slug, word: before.text.en.word },
            actorUid: adminUid,
            removed: JSON.parse(
                JSON.stringify({
                    text: before.text,
                    related: before.related,
                    resources: before.resources,
                })
            ),
            unlinkedFrom: unlinked,
            createdAt: FieldValue.serverTimestamp(),
        });
        return { ok: true, word: before.text.en.word, unlinked } as const;
    });
    // Other words' related lists aren't in the snapshot; only this one changes.
    if (result.ok) await syncSnapshot([slug]);
    return result;
}

export interface ImportDefinitionsResult {
    added: string[];
    /** Already in the dictionary by the time they were added. */
    skipped: string[];
}

/**
 * A super user adds the ready rows of a reviewed CSV. Words that already
 * exist are skipped, never overwritten. Related slugs may point to other
 * words in the same file. One batch (at most 200 words, two writes each), so
 * either every word is added or none is; each gets its own adminLog entry.
 */
export async function importDefinitions(
    adminUid: string,
    inputs: readonly DefinitionInput[]
): Promise<ImportDefinitionsResult> {
    const existing = await getDefinitionSlugsFresh();
    const fresh = inputs.filter((input) => !existing.has(input.slug));
    const known = new Set([...existing, ...fresh.map((input) => input.slug)]);
    const now = FieldValue.serverTimestamp();
    const batch = db().batch();
    for (const input of fresh) {
        // create() fails the whole batch if someone added the word meanwhile.
        batch.create(definitions().doc(input.slug), {
            slug: input.slug,
            text: JSON.parse(JSON.stringify(input.text)),
            related: cleanRelated(input.slug, input.related, known),
            resources: [],
            createdBy: adminUid,
            createdAt: now,
            updatedBy: adminUid,
            updatedAt: now,
        });
        batch.create(db().collection('adminLog').doc(), {
            action: 'createDefinition',
            definition: { slug: input.slug, word: input.text.en.word },
            actorUid: adminUid,
            createdAt: now,
        });
    }
    if (fresh.length) {
        await batch.commit();
        await syncSnapshot(fresh.map((input) => input.slug));
    }
    return {
        added: fresh.map((input) => input.slug),
        skipped: inputs
            .filter((input) => existing.has(input.slug))
            .map((input) => input.slug),
    };
}

/** Every slug, straight from Firestore (the import's check). */
export async function getDefinitionSlugsFresh(): Promise<Set<string>> {
    const all = await definitions().select().get();
    logRead('definitions', Math.max(all.size, 1));
    return new Set(all.docs.map((doc) => doc.id));
}
