# 087 · A dictionary snapshot instead of reading every word

**Date:** 2026-12-20
**Status:** Accepted
**Context:** The project hit its $10/month Firebase budget cap. Firestore Query Insights (2026-12-20) showed `COLLECTION /definitions` at **811 executions and 207,616 read ops**, nearly all of the project's reads; every other query was in single digits. The dictionary has 256 words, and `getDefinitions()` read all of them on every cache miss. `'use cache'` is in memory per Vercel instance, so every cold instance paid 256 reads for a letter page, a word page with related words, `/api/definitions` (the tooltips on marked words, on every page) or the sitemap. Same problem, same fix as the organization directory ([decision #84](084-directory-snapshot-and-cdn-caching-for-public-pages.md)).
**Decision:**

- **One document, `meta/definitions`,** holds every word's summary: the word and short definition in each language and `updatedAt` (`src/lib/definitions/snapshot.ts`). That's all the lists use. "More about it", related words and resources stay on the word's document, which the word's page reads by itself. `getDefinitions()` reads the snapshot (1 read) under the same `'use cache'`, `definitions` tag and `cacheLife('days')`, so the existing `updateTag` calls still clear it.
- **Measured size:** 256 words are about 227 KB. `SNAPSHOT_BYTE_LIMIT` (900 KB) leaves room for roughly 1,000 words. Past it, a rebuild or sync logs an error, deletes the snapshot and reads fall back to the collection: costly, never broken. Shards (like the directory's) only when that happens.
- **Kept current on every write.** `saveDefinition` (create, edit), `updateDefinitionText` (upload), `deleteDefinition` and `importDefinitions` call `syncSnapshot(slugs)` afterwards: one transaction that rereads those words and writes just their entries. A failed sync is logged and never fails the save; the next rebuild repairs it.
- **Builds itself.** A read that finds no built snapshot reads the collection once, logs `[definitions] snapshot missing…`, and stores it. A save that finds none rebuilds it. If storing fails, the read still returns every word. So a deploy needs no manual step; `pnpm definitions:rebuild` is for repairs after a script or console edit.
- **Admin pages** read the snapshot too: the list, the new-word form and the related-word picker only need words, and the edit form reads its own word fresh.

**Alternatives:** shards from the start (unneeded at 227 KB, and 1 read is better than 4); keeping the collection read with `'use cache: remote'` (costs money and still reads 256 per miss); storing the full words (details are up to 5,000 characters in four languages, which could pass 1 MiB).

**Consequences:** A dictionary list costs 1 read on a cache miss instead of 256 (about 207,600 reads in the period measured would have been about 811). A script that writes `definitions` directly must be followed by `pnpm definitions:rebuild`. Saving a word still reads every slug in its transaction (to drop related words that don't exist); that's super-user-only and left as is.
