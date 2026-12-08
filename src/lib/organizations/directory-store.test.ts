import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

// A tiny in-memory Firestore: documents by path, getAll, and transactions.
type Doc = Record<string, unknown>;
const store = new Map<string, Doc>();
const sets: { path: string; data: Doc; options?: unknown }[] = [];
let reads = 0;

const ref = (path: string) => ({ path, id: path.split('/').pop()! });
const snap = (path: string) => {
    reads++;
    const data = store.get(path);
    return {
        exists: data !== undefined,
        id: path.split('/').pop(),
        data: () => data,
    };
};
const fakeDb = {
    collection: (name: string) => ({
        doc: (id: string) => ref(`${name}/${id}`),
        where: () => ({
            where: () => ({
                get: async () => {
                    const docs = [...store.entries()]
                        .filter(([path]) => path.startsWith('organizations/'))
                        .filter(
                            ([, d]) =>
                                d.status === 'active' &&
                                d.visibility === 'listed'
                        )
                        .map(([path, d]) => ({
                            id: path.split('/')[1],
                            data: () => d,
                        }));
                    reads += docs.length;
                    return { size: docs.length, docs };
                },
            }),
        }),
    }),
    getAll: async (...refs: { path: string }[]) =>
        refs.map((r) => snap(r.path)),
    batch: () => {
        const pending: (() => void)[] = [];
        return {
            set: (r: { path: string }, data: Doc) =>
                pending.push(() => {
                    store.set(r.path, data);
                }),
            commit: async () => pending.forEach((fn) => fn()),
        };
    },
    runTransaction: async (fn: (tx: unknown) => Promise<void>): Promise<void> =>
        fn({
            get: async (r: { path: string }) => snap(r.path),
            update: (r: { path: string }, data: Doc) => {
                const current = (store.get(r.path) ?? {}) as Doc;
                const next = { ...current };
                for (const [k, v] of Object.entries(data))
                    if (v && (v as { _delete?: boolean })._delete)
                        delete next[k];
                    else next[k] = v;
                store.set(r.path, next);
            },
            set: (
                r: { path: string; id: string },
                data: Doc,
                options: unknown
            ) => {
                sets.push({ path: r.path, data, options });
                const current = (store.get(r.path) ?? {}) as {
                    orgs?: Record<string, unknown>;
                };
                const orgs = { ...(current.orgs ?? {}) };
                for (const [id, value] of Object.entries(
                    (data as { orgs: Record<string, unknown> }).orgs
                )) {
                    if (value && (value as { _delete?: boolean })._delete)
                        delete orgs[id];
                    else orgs[id] = value;
                }
                store.set(r.path, { ...current, orgs });
            },
        }),
};

vi.mock('@/lib/firebase/admin', () => ({ getAdminDb: () => fakeDb }));
vi.mock('firebase-admin/firestore', () => ({
    FieldPath: class {
        constructor(...parts: string[]) {
            void parts;
        }
    },
    FieldValue: { delete: () => ({ _delete: true }) },
}));

import { DIRECTORY_SHARDS, directoryShardOf } from './directory';
import { readDirectory, syncDirectoryEntry } from './directory-store';

const organization = (id: string, overrides: Doc = {}): Doc => ({
    name: id,
    handle: id,
    status: 'active',
    visibility: 'listed',
    focusAreas: [],
    location: { label: 'Oakland, CA', country: 'US', lat: 37.8, lng: -122.27 },
    reach: { scope: 'local' },
    memberCount: 1,
    ...overrides,
});

beforeEach(() => {
    store.clear();
    sets.length = 0;
    reads = 0;
});

describe('readDirectory', () => {
    it('builds the snapshot when it is missing, then reads only its few documents', async () => {
        store.set('organizations/a', organization('a'));
        store.set('organizations/b', organization('b'));
        store.set(
            'organizations/c',
            organization('c', { visibility: 'unlisted' })
        );

        const first = await readDirectory();
        expect(first.map((o) => o.id)).toEqual(['a', 'b']);
        for (let n = 0; n < DIRECTORY_SHARDS; n++)
            expect(store.has(`meta/directory-${n}`)).toBe(true);

        reads = 0;
        const second = await readDirectory();
        expect(second.map((o) => o.id)).toEqual(['a', 'b']);
        expect(reads).toBe(DIRECTORY_SHARDS);
    });
});

describe('syncDirectoryEntry', () => {
    it('does nothing before the first build (the build will include it)', async () => {
        store.set('organizations/a', organization('a'));
        await syncDirectoryEntry('a');
        expect(sets).toHaveLength(0);
    });

    it('adds, updates and removes one entry, in its own shard', async () => {
        await readDirectory(); // builds an empty snapshot
        store.set('organizations/a', organization('a'));
        await syncDirectoryEntry('a');
        let all = await readDirectory();
        expect(all.map((o) => o.id)).toEqual(['a']);
        expect(sets[0].path).toBe(`meta/directory-${directoryShardOf('a')}`);

        store.set('organizations/a', organization('a', { name: 'Renamed' }));
        await syncDirectoryEntry('a');
        all = await readDirectory();
        expect(all[0].name).toBe('Renamed');

        store.set('organizations/a', organization('a', { status: 'archived' }));
        await syncDirectoryEntry('a');
        expect(await readDirectory()).toEqual([]);

        store.delete('organizations/a');
        await syncDirectoryEntry('a');
        expect(await readDirectory()).toEqual([]);
    });
});

describe('the size guard', () => {
    it('logs an error and reads the collection when a shard would pass the limit', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        // 100 groups with 40 KB names: about 1 MB per shard.
        for (let i = 0; i < 100; i++)
            store.set(
                `organizations/o${i}`,
                organization(`o${i}`, { name: 'x'.repeat(40_000) })
            );
        const all = await readDirectory();
        expect(all).toHaveLength(100); // still answered, from the collection
        expect(error).toHaveBeenCalled();
        for (let n = 0; n < DIRECTORY_SHARDS; n++)
            expect(store.has(`meta/directory-${n}`)).toBe(false);
        error.mockRestore();
    });

    it('marks the snapshot unbuilt when a sync would pass the limit', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        await readDirectory(); // builds an empty snapshot
        store.set(
            'organizations/big',
            organization('big', { name: 'x'.repeat(950_000) })
        );
        await syncDirectoryEntry('big');
        expect(error).toHaveBeenCalled();
        expect(
            store.get(`meta/directory-${directoryShardOf('big')}`)?.builtAt
        ).toBeUndefined();
        error.mockRestore();
    });
});
