import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ cacheLife: () => {}, cacheTag: () => {} }));

// A tiny in-memory Firestore: documents by path, the definitions collection,
// meta/definitions, and transactions with getAll, set (mergeFields) and delete.
type Doc = Record<string, unknown>;
const store = new Map<string, Doc>();
let reads = 0;
let failSnapshotWrites = false;

const isDelete = (value: unknown) =>
    Boolean(value && (value as { _delete?: boolean })._delete);
const snap = (path: string) => {
    reads++;
    const data = store.get(path);
    return {
        exists: data !== undefined,
        id: path.split('/').pop()!,
        data: () => data,
    };
};
const write = (path: string, data: Doc) => {
    if (failSnapshotWrites && path === 'meta/definitions')
        throw new Error('PERMISSION_DENIED');
    store.set(path, data);
};
const mergeWords = (path: string, data: Doc) => {
    const current = (store.get(path) ?? {}) as { words?: Doc };
    const words = { ...(current.words ?? {}) };
    for (const [slug, value] of Object.entries(data.words as Doc))
        if (isDelete(value)) delete words[slug];
        else words[slug] = value;
    write(path, { ...current, words });
};
const ref = (path: string) => ({
    path,
    id: path.split('/').pop()!,
    get: async () => snap(path),
    set: async (data: Doc) => write(path, data),
    delete: async () => {
        store.delete(path);
    },
});
const fakeDb = {
    collection: (name: string) => ({
        doc: (id: string) => ref(`${name}/${id}`),
        get: async () => {
            const docs = [...store.keys()]
                .filter((path) => path.startsWith(`${name}/`))
                .map((path) => snap(path));
            return { size: docs.length, docs };
        },
    }),
    runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
        fn({
            getAll: async (...refs: { path: string }[]) =>
                refs.map((r) => snap(r.path)),
            set: (r: { path: string }, data: Doc) => mergeWords(r.path, data),
            delete: (r: { path: string }) => store.delete(r.path),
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

import {
    readDefinitionsSnapshot,
    rebuildDefinitionsSnapshot,
    syncSnapshot,
} from './store';

const word = (en: string, definition = `${en} means something.`): Doc => ({
    text: {
        en: { word: en, definition, details: 'Longer text.' },
        es: { word: `${en} (es)`, definition, details: '' },
        vi: { word: '', definition: '', details: '' },
        zh: { word: `${en} (zh)`, definition, details: '' },
    },
    related: [],
    resources: [],
});

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    store.clear();
    reads = 0;
    failSnapshotWrites = false;
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
    return () => {
        warn.mockRestore();
        error.mockRestore();
    };
});

describe('readDefinitionsSnapshot', () => {
    it('reads the collection once when the snapshot is missing, logs it, and stores it', async () => {
        store.set('definitions/mutual-aid', word('Mutual aid'));
        store.set('definitions/zine', word('Zine'));

        const first = await readDefinitionsSnapshot();
        expect(first.map((w) => w.slug)).toEqual(['mutual-aid', 'zine']);
        expect(first[0].text.en.word).toBe('Mutual aid');
        expect(warn).toHaveBeenCalledOnce();
        expect(store.get('meta/definitions')?.builtAt).toBeTypeOf('number');

        reads = 0;
        const second = await readDefinitionsSnapshot();
        expect(second).toEqual(first);
        expect(reads).toBe(1); // the snapshot only, not one per word
    });

    it('still returns every word when the snapshot cannot be stored', async () => {
        store.set('definitions/aid', word('Aid'));
        failSnapshotWrites = true;
        const words = await readDefinitionsSnapshot();
        expect(words.map((w) => w.slug)).toEqual(['aid']);
        expect(error).toHaveBeenCalled();
        expect(store.has('meta/definitions')).toBe(false);
    });

    it('treats a snapshot without builtAt as missing', async () => {
        store.set('definitions/aid', word('Aid'));
        store.set('meta/definitions', { words: {} });
        expect((await readDefinitionsSnapshot()).map((w) => w.slug)).toEqual([
            'aid',
        ]);
    });
});

describe('the size guard', () => {
    it('stores nothing, deletes a stale snapshot and still answers when too big', async () => {
        store.set('meta/definitions', { words: {}, builtAt: 1 });
        // 4 words with 300 KB definitions: about 1.2 MB in all.
        for (let i = 0; i < 4; i++)
            store.set(`definitions/w${i}`, word(`W${i}`, 'x'.repeat(300_000)));
        const result = await rebuildDefinitionsSnapshot();
        expect(result.oversized).toBe(true);
        expect(result.bytes).toBeGreaterThan(900_000);
        expect(store.has('meta/definitions')).toBe(false);
        expect(error).toHaveBeenCalled();

        const words = await readDefinitionsSnapshot();
        expect(words).toHaveLength(4); // from the collection
    });

    it('deletes the snapshot when a sync would pass the limit', async () => {
        await rebuildDefinitionsSnapshot(); // an empty snapshot
        store.set('definitions/big', word('Big', 'x'.repeat(950_000)));
        await syncSnapshot(['big']);
        expect(store.has('meta/definitions')).toBe(false);
        expect(error).toHaveBeenCalled();
    });
});

describe('syncSnapshot', () => {
    it('adds, updates and removes words without touching the others', async () => {
        store.set('definitions/aid', word('Aid'));
        await rebuildDefinitionsSnapshot();

        store.set('definitions/zine', word('Zine'));
        await syncSnapshot(['zine']);
        let words = await readDefinitionsSnapshot();
        expect(words.map((w) => w.slug)).toEqual(['aid', 'zine']);

        store.set('definitions/zine', word('Zines'));
        await syncSnapshot(['zine']);
        words = await readDefinitionsSnapshot();
        expect(words[1].text.en.word).toBe('Zines');
        expect(words[0].text.en.word).toBe('Aid');

        store.delete('definitions/zine');
        await syncSnapshot(['zine']);
        words = await readDefinitionsSnapshot();
        expect(words.map((w) => w.slug)).toEqual(['aid']);
        expect(warn).not.toHaveBeenCalled();
    });

    it('builds the whole snapshot when it does not exist yet (the first save after a deploy)', async () => {
        store.set('definitions/aid', word('Aid'));
        store.set('definitions/zine', word('Zine'));
        await syncSnapshot(['zine']);
        const stored = store.get('meta/definitions') as { words: Doc };
        expect(Object.keys(stored.words).sort()).toEqual(['aid', 'zine']);
    });

    it('logs a failure instead of throwing', async () => {
        store.set('definitions/aid', word('Aid'));
        await rebuildDefinitionsSnapshot();
        failSnapshotWrites = true;
        await expect(syncSnapshot(['aid'])).resolves.toBeUndefined();
        expect(error).toHaveBeenCalled();
    });
});
