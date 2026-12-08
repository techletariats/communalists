import 'server-only';

import { FieldPath, FieldValue } from 'firebase-admin/firestore';

import { getAdminDb } from '@/lib/firebase/admin';
import { logRead } from '@/lib/firebase/read-log';

import {
    DIRECTORY_SHARDS,
    SHARD_BYTE_LIMIT,
    anyShardOversized,
    shardBytes,
    directoryShardOf,
    joinShards,
    splitIntoShards,
    toDirectoryOrganization,
    type DirectoryOrganization,
} from './directory';

// The directory snapshot (decision #84, documentation/technical/firebase.md):
// every listed, active organization as one small entry, spread over
// `meta/directory-0` … `meta/directory-{DIRECTORY_SHARDS - 1}`, each shaped
// { orgs: { [orgId]: entry }, builtAt }. Lists, the nearby groups and the
// sitemap read these few documents (DIRECTORY_SHARDS reads) instead of
// scanning `organizations` (hundreds of reads), then filter in memory.
//
// Every server-side write that changes how an organization is listed calls
// syncDirectoryEntry afterwards (create, edit, logo, join and leave, delete,
// restore, claim, unclaimed, CSV import). rebuildDirectory rebuilds it from
// scratch (`pnpm directory:rebuild`), and the first read builds it when it
// doesn't exist yet.

const db = () => getAdminDb();
const shardRef = (n: number) => db().collection('meta').doc(`directory-${n}`);

type Shard = Record<string, DirectoryOrganization>;

export interface RebuildResult {
    /** Organizations in the snapshot. */
    organizations: number;
    /** Organization documents read to build it. */
    read: number;
    /** Approximate size of each document in bytes (the limit is 1 MiB). */
    bytes: number[];
    /** Too big to store: nothing was written, and reads scan the collection instead. */
    oversized: boolean;
    /** Every entry, for the fallback. */
    entries: DirectoryOrganization[];
}

/**
 * Rebuilds the whole snapshot from `organizations`: one read per listed,
 * active organization. Safe to repeat. Replaces every shard, unless one
 * would pass SHARD_BYTE_LIMIT: then it logs an error and writes nothing.
 */
export async function rebuildDirectory(): Promise<RebuildResult> {
    const snapshot = await db()
        .collection('organizations')
        .where('status', '==', 'active')
        .where('visibility', '==', 'listed')
        .get();
    logRead('organizations', Math.max(snapshot.size, 1));
    const entries = snapshot.docs.flatMap(
        (doc) => toDirectoryOrganization(doc.id, doc.data()) ?? []
    );
    const shards = splitIntoShards(entries);
    const bytes = shards.map(shardBytes);
    const result = {
        organizations: entries.length,
        read: snapshot.size,
        bytes,
        entries,
    };
    if (anyShardOversized(shards)) {
        console.error(
            `[directory] snapshot too big (${bytes.join(', ')} bytes, limit ${SHARD_BYTE_LIMIT}); reading organizations directly. Raise DIRECTORY_SHARDS.`
        );
        return { ...result, oversized: true };
    }
    const builtAt = Date.now();
    const batch = db().batch();
    shards.forEach((orgs, n) => batch.set(shardRef(n), { orgs, builtAt }));
    await batch.commit();
    return { ...result, oversized: false };
}

/**
 * Every listed, active organization, fresh from the snapshot (no cache:
 * wrap it in 'use cache'). Builds the snapshot first if it's missing. If it
 * can't be stored (too big), falls back to scanning the collection.
 */
export async function readDirectory(): Promise<DirectoryOrganization[]> {
    const refs = Array.from({ length: DIRECTORY_SHARDS }, (_, n) =>
        shardRef(n)
    );
    logRead('meta', refs.length);
    const docs = await db().getAll(...refs);
    const built = docs.every((doc) => doc.exists && doc.data()?.builtAt);
    if (!built) {
        // Oversized: nothing was stored, so this read is the scan itself.
        return joinShards(splitIntoShards((await rebuildDirectory()).entries));
    }
    return joinShards(docs.map((doc) => (doc.data()?.orgs ?? {}) as Shard));
}

/**
 * Brings one organization's entry up to date from its document: added,
 * replaced or removed (archived, unlisted or gone). One read of the
 * organization and one write of one shard. Does nothing before the first
 * build, which will include it anyway.
 */
export async function syncDirectoryEntry(orgId: string): Promise<void> {
    const orgRef = db().collection('organizations').doc(orgId);
    const ref = shardRef(directoryShardOf(orgId));
    await db().runTransaction(async (tx) => {
        logRead('organizations');
        logRead('meta');
        const [orgSnap, shardSnap] = await Promise.all([
            tx.get(orgRef),
            tx.get(ref),
        ]);
        if (!shardSnap.exists || !shardSnap.data()?.builtAt) return;
        const entry = orgSnap.exists
            ? toDirectoryOrganization(orgId, orgSnap.data()!)
            : null;
        // Only this organization's field: a concurrent change to another
        // entry in the same shard isn't overwritten.
        if (entry) {
            const orgs = {
                ...((shardSnap.data()?.orgs ?? {}) as Shard),
                [orgId]: entry,
            };
            if (shardBytes(orgs) > SHARD_BYTE_LIMIT) {
                // Too big to store: mark the snapshot unbuilt, so reads
                // fall back to the collection until DIRECTORY_SHARDS is raised.
                console.error(
                    `[directory] shard ${directoryShardOf(orgId)} would pass ${SHARD_BYTE_LIMIT} bytes; falling back to reading organizations directly.`
                );
                tx.update(ref, { builtAt: FieldValue.delete() });
                return;
            }
        }
        tx.set(
            ref,
            { orgs: { [orgId]: entry ?? FieldValue.delete() } },
            { mergeFields: [new FieldPath('orgs', orgId)] }
        );
    });
}

/**
 * Runs a write, and when it succeeded updates the organization's directory
 * entry. A failed sync is logged and never fails the write: the next
 * rebuild repairs the entry.
 */
export async function syncAfter<T extends { ok: boolean }>(
    orgId: string,
    write: Promise<T>
): Promise<T> {
    const result = await write;
    if (result.ok) await syncDirectoryQuietly(orgId);
    return result;
}

export async function syncDirectoryQuietly(orgId: string): Promise<void> {
    try {
        await syncDirectoryEntry(orgId);
    } catch (error) {
        console.error(
            '[directory] could not update the snapshot for',
            orgId,
            (error as Error).message
        );
    }
}
