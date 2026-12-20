# Firebase: Cost, Security and Gotchas

What Firebase taught this project. Read it whether the rebuild stays on Firebase or not.

## Read-cost optimizations that worked

Firestore bills per document read, so the team reshaped data around how screens read it:

| Problem                                                                     | Fix                                                                                                                              | Commit               |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| One document per comment → N reads to open a request                        | One `threads/{id}` doc with an `arrayUnion`-appended array → 1 read                                                              | `a377129` (May 2023) |
| One read per person to show names                                           | A flat `displayNames` map in Realtime Database, read once (RTDB bills by bandwidth)                                              | `d153141` (Jun 2023) |
| Refetching the same requests on every filter change                         | `DashboardContext` cache: filter locally, fetch only on a miss ([PR #60](https://github.com/techletariats/communalists/pull/60)) | `dcbc734` (May 2023) |
| "Has a driver" needs `!=` or an empty check, which Firestore handles poorly | A derived `hasDriver` boolean → plain equality                                                                                   | `1bdb5b2`            |
| Hard to see how many reads a screen caused                                  | A styled `[communalists]` console log on every fetch                                                                             | —                    |

Each fix has a cost: staleness (cache), the whole roster sent to every client (display names), duplicate fields that can drift (`hasDriver`), and a document size cap of 1 MiB (threads).

## Caching reads in the rebuild

The rebuild keeps the prototype's caching ideas ([PR #60](https://github.com/techletariats/communalists/pull/60): `DashboardContext`), but moves the cache from the browser tab to the server (decision #21):

| Prototype (`DashboardContext`, in the browser)       | Rebuild (server)                                                                                                                                                                                               |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maps by ID in React state, fetched once per session  | `'use cache'` functions, one entry per argument (e.g. per `uid`)                                                                                                                                               |
| Each browser had its own copy; 30 members → 30 reads | One entry serves every request on that server instance                                                                                                                                                         |
| Write-through: update the local copy after a write   | **Tag** entries by what they belong to (`cacheTag('user:' + uid)`) and **clear the tag** in the action that writes (`updateTag`)                                                                               |
| Other people's changes invisible until reload        | Clearing a tag affects everyone, not just the writer                                                                                                                                                           |
| `clearCache()` on sign-out (shared devices)          | Nothing personal is cached in the browser; sign-out ends the session server-side                                                                                                                               |
| `log()` on every fetch                               | `logRead()` (`src/lib/firebase/read-log.ts`): prints `[firestore read #N] collection` for every read that reaches Firestore. On in `next dev`; `FIRESTORE_READ_LOG=1` turns it on for a local production build |

**Convention for new data:**

1. Read through a `'use cache'` function with `cacheTag(...)` and an explicit `cacheLife(...)`. Return plain data: no Firestore `Timestamp`s or class instances (they can't be cached), and never the raw snapshot.
2. Clear the tag (`updateTag`) in every server action that changes the data. If the change shows outside the form, also `refresh()`.
3. **Decide on fresh data, show cached data.** A cached copy can be up to `cacheLife` old on another server instance, and on Vercel the default in-memory cache is per instance (Next's docs say entries "typically don't persist across requests" on serverless). So a check that redirects someone or grants access must confirm with a fresh read when the cached copy says no (see `requireAccount` and `getUserProfileFresh`).
4. Call `logRead()` next to every Firestore read, so `next dev` shows what each page costs.
5. If per-instance caching proves too leaky at real traffic, `'use cache: remote'` stores entries in a shared, platform-provided cache instead (it costs money and adds latency; Next's docs list when it's worth it).

**Measured on 2026-11-22** (production build, emulators, `FIRESTORE_READ_LOG=1`):

- Signed out: 0 reads.
- 12 signed-in page views (dashboard, home, settings): **0 reads** after the first, where it was 12 before caching.
- Saving settings: the next page shows the new name; browsing goes back to 0.
- An account mid-setup: 2 reads per gated page (cached miss + fresh confirm).

**Count, don't read, for numbers (2026-11-27, decision #58).** A `count()` aggregation query costs **one read per 1,000 matching documents** (at least one), and it doesn't return the documents. The super-user dashboard shows about 30 numbers and 36 weekly counts for roughly that many reads per cache miss, where listing the 500+ unclaimed organizations cost 500+. If a number needs a condition Firestore can't filter on (like "has no phone, email or website"), store it as a derived field on write (`missingDetails`) and count that. Counts use the same indexes as the matching query, so a filter on two fields plus a range still needs a composite index.

**Scripts that write around the app don't clear the cache.** The `missingDetails` backfill wrote straight to Firestore, and the dashboard kept showing its cached counts until an edit in the app cleared the `directory` tag. After a script runs, expect cached pages to be up to their `cacheLife` old, or make a change in the app that clears the tag.

**If Firebase fails, show an error; never break the app (2026-11-27, [decision #68](../decisions/068-firebase-failures-show-an-error-never-break-the-app.md)).** An index still building, a timeout, a quota error or an outage must never take a page down. A section that reads Firestore catches its own failure and says so in place (the dictionary discussion, `/admin`'s sections). When the read is the page itself, `src/app/[locale]/error.tsx` shows "Something went wrong" with Try again inside the site's header and footer. `src/app/global-error.tsx`, in all four languages, covers the root layout. Log the failure's message (`[area] … failed`), never personal data. A failed read is never shown as a 404 or as empty.

**Deploy indexes before the code that needs them (2026-11-27).** `/admin` crashed in production right after a merge, because its new composite indexes hadn't been deployed: one `FAILED_PRECONDITION` query took down the whole page. Run `firebase deploy --only firestore:indexes --project communalists` and wait until the console shows them as **Enabled** before merging. Pages built on many queries should also let each section fail on its own (decision #60). **It happened again the same evening:** the dictionary discussion ([features/20](../features/20-comments.md)) merged before its three comment indexes were deployed, and its PR even said to deploy _after_ merging. Word pages logged `FAILED_PRECONDITION` (first "requires an index", then "currently building") and browsers showed React errors #419 and #441. The discussion now fails on its own ("Comments couldn't load right now."), and the `prepare-pull-request` skill checks for index changes and asks for the deploy before merging.

**One-off reads still count.** The CSV backup on 2026-11-20 read every document in every collection, so it showed up as a few thousand reads in the console's usage chart. The Firestore Data tab in the console also counts as reads while you browse it.

## The directory snapshot (2026-12-08, [decision #84](../decisions/084-directory-snapshot-and-cdn-caching-for-public-pages.md))

**What happened:** reads jumped to about 2 million a day (11 million in 12 days) once crawlers found the city pages. Query insights showed `COLLECTION /organizations` scanning about 650 documents per run. A `'use cache'` entry is per server instance on Vercel, so every cold instance, and every city, ran its own scan.

**The fix:** `meta/directory-0` … `meta/directory-3` hold one small entry per listed, active organization (`toDirectoryOrganization` in `src/lib/organizations/directory.ts`: name, handle, city, coordinates, reach, focus areas, languages, description, member count, links, logo, `unclaimed`, `updatedAt`; nothing private). `getDirectory()` reads the four documents (4 reads) and the directory, nearby, dashboard, admin and sitemap reads filter, sort and geo-filter that list in memory. A page that used to cost 135 to 650 reads costs 4 on a cache miss and 0 on a hit.

- **Writes.** `src/lib/organizations/directory-store.ts`: `syncDirectoryEntry(orgId)` runs after every server-side write that changes how a group is listed (`syncAfter` wraps the transactions in `index.ts`, `claim-store.ts` and `lifecycle-store.ts`). It reads the organization and writes just its entry, in one transaction. If you add a new write to `organizations` that touches a listed field (including `memberCount`), call it. Not needed for fields the entry doesn't hold (`endorsementCount`, `missingDetails`, `contactEmail`).
- **Rebuild.** `pnpm directory:rebuild` (`scripts/rebuild-directory.ts`, needs the app's Firebase credentials) rebuilds all four from `organizations`. The first read does the same by itself when a shard is missing or has no `builtAt`, so a deploy needs no manual step; run the script after any script or console edit that wrote around the app. `scripts/seed.mjs` deletes the snapshot so the next read rebuilds it.
- **Size.** The description is stored as a 300-character excerpt (cards cut it at four lines; the full text is on the organization's page), so an entry is about 0.8 to 1 KB: about 650 groups is roughly 130 KB per document, and 4 documents hold several thousand. `SHARD_BYTE_LIMIT` (900 KB) guards it: a rebuild that would pass it, or a sync that would, logs an error and the reads fall back to scanning the collection (slow and costly, but never broken). Raise `DIRECTORY_SHARDS` and run `pnpm directory:rebuild` when you see that error.
- **Reads that still scan:** only super-user work (CSV export, the missing-details backfill, name search with a limit of 10 per query) and `getRecentlyDeleted`.

**Rule:** a public page must never read the `organizations` collection by query to build a list. Read `getDirectory()`.

**CDN caching.** `next.config.ts` sends `Cache-Control: public, s-maxage=…, stale-while-revalidate=…` for signed-out requests (no `__session` cookie) on organization pages (5 min), `/find/organizations/**` (10 min) and the dictionary (1 hour), on `/sitemap.xml` (1 day), and from the share-card routes (1 day, stale for a week; their 404s 5 min). Signed-in requests get no shared-cache header. The pages are partially prerendered, so the CDN holds the static shell and the session- and URL-dependent parts still render per request (checked on a preview: a request with a cookie got a cache HIT for the shell); the snapshot, not these headers, is what keeps those renders cheap. The headers mostly serve the sitemap and share cards, which are plain responses. A missed organization handle is cached for minutes only and double-checked fresh only for signed-in visitors.

## The dictionary snapshot (2026-12-20, [decision #87](../decisions/087-dictionary-snapshot-instead-of-reading-every-word.md))

**What happened:** the project hit its $10/month Firebase budget cap. Query Insights on 2026-12-20 showed `COLLECTION /definitions` at **811 executions and 207,616 read ops**, nearly all of the project's reads; every other query was in single digits. `getDefinitions()` read all 256 words on every cache miss, and the cache is per Vercel instance, so letter pages, word pages with related words, `/api/definitions` (the tooltips on every page) and the sitemap each paid 256 reads on every cold instance.

**The fix:** `meta/definitions` holds every word's summary (`toDefinitionSummary` in `src/lib/definitions/snapshot.ts`: word and short definition in each language, `updatedAt`; no details, related words or resources). `getDefinitions()` reads that one document, so a miss costs **1 read instead of 256** (the 207,616 measured would have been about 811). A word's own page still reads its own document.

- **Writes.** Every write in `src/lib/definitions/store.ts` (create, edit, upload, delete, CSV import) calls `syncSnapshot(slugs)` afterwards: one transaction rereads those words and writes just their entries. If you add a write to `definitions` that changes a word, its short definition or `updatedAt`, call it. A failed sync is logged and never fails the save.
- **Rebuild.** `pnpm definitions:rebuild` (`scripts/rebuild-definitions.ts`, needs the app's Firebase credentials) rebuilds it from the collection. A read that finds no built snapshot does the same by itself (reads every word once, logs `[definitions] snapshot missing…`, stores it), and so does a save; if storing fails, the read still returns every word. So a deploy needs no manual step; run the script after any script or console edit that wrote around the app. `scripts/seed.mjs` deletes the snapshot so the next read rebuilds it.
- **Size.** 256 words are about 227 KB (measured from the public API, 2026-12-20), so one document holds roughly 1,000. `SNAPSHOT_BYTE_LIMIT` (900 KB) guards it: a rebuild or sync that would pass it logs an error and deletes the snapshot, and reads fall back to the collection (costly, never broken). Split it into shards like the directory's when you see that error.

**Rule:** a page must never read the `definitions` collection to build a list. Read `getDefinitions()`.

## Query limits that shaped the code

- **No substring search.** Name and email search runs on the client over cached results.
- **Composite indexes.** `stage == X && hasDriver == Y && coordinator == Z` needs an index for each combination of filters. The location and language filters were probably dropped partly for this reason. The prototype's `firestore.indexes.json` wasn't in the repo. The rebuild's is, and lists only the composite indexes a query needs (deploy with `firebase deploy --only firestore:indexes --project communalists`).
- **`in` queries are capped** (10 IDs then, 30 now). `getUsernames` would break on big threads.
- `!=` queries exclude documents that lack the field, and need ordering on that field.

## Security in the rebuild: server-only access

`firestore.rules` and `database.rules.json` (in the repo, deployed 2026-11-20) **deny every client request**. Everything works anyway because:

- **Security rules only apply to client requests**: the web or mobile SDK, or the REST API called with an end user's token.
- **All our reads and writes go through the Firebase Admin SDK** on the server (`src/lib/firebase/admin.ts`, used by server actions and route containers). Admin requests authenticate as a **service account** and **skip the rules entirely**. Their permissions come from Google Cloud IAM.

```
Browser ──form post──▶ server action (Vercel) ── checks the session, validates ──▶ Admin SDK ──▶ Firestore
Browser ──direct Firestore request──▶ ✗ denied by rules
```

What follows from that:

- **The server is the only gate.** Every server action and container must check authorization itself, for example taking the uid from the verified session cookie, never from the request.
- **`FIREBASE_SERVICE_ACCOUNT_KEY` is the master key.** Whoever holds it can read and write all data. Keep it only in Vercel's environment variables (marked sensitive). If it leaks, delete it under Project settings → Service accounts and generate a new one.
- **Opening client access later** (e.g. live updates on a kanban board) means writing real rules for just those collections, scoped by organization membership and role, with emulator tests. Everything else stays denied.
- **The deny-all rules are tested.** `rules/firestore.rules.test.ts` (`pnpm test:rules`, run in CI) checks that signed-out and signed-in clients can't read, write, delete or list any collection we store. Add each new collection to its list; opening one means changing its tests on purpose ([decision #54](../decisions/054-security-rules-tests-against-the-emulator.md)). `rules/storage.rules.test.ts` does the same for Storage.

## Storage (photos)

Profile photos and organization logos ([decision #71](../decisions/071-profile-photos-and-organization-logos-cropped-in-browser-firebase-storage.md)) live in Firebase Storage under `photos/{users|organizations}/{ownerId}/{id}-{500|128}.webp` (`src/lib/photos/`).

- **`storage.rules` denies every client**, like Firestore. Only server actions write, through the Admin SDK (`getAdminBucket()`), after checking who's acting and re-encoding the file with `sharp`.
- **Reading uses download-token links** (`…/o/{path}?alt=media&token=…`). Firebase serves these **without checking the rules**: the token is the secret. So a link is only sent to viewers allowed to see the photo, and to take access away the file must move. **Changing the token in place isn't enough:** setting `firebaseStorageDownloadTokens` through the Admin SDK added a second token instead of replacing the first (seen in the emulator, 2026-11-27), so the old link kept working. Rotation (`rotatePhoto`) saves a copy under a new id and token, points the profile at it, then deletes the old files.
- **Files are cached by browsers for a year** (`private, max-age=31536000, immutable`): every new photo or rotation is a new link. `private` keeps them out of shared caches.
- **Delete after the record moves.** Actions save new files, point the document at them, then delete the old files. A failed delete is only logged: it leaves an orphan file (and, until it's gone, a working old link), never a broken photo.
- **Locally**, the Storage emulator runs on port 9199 with the others (`pnpm dev`). `admin.ts` defaults `FIREBASE_STORAGE_EMULATOR_HOST` to it when the other emulators are set, for `.env.local` files made before Storage. The bucket name defaults to `{projectId}.firebasestorage.app` when `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` is empty, and is passed to `bucket()` explicitly, because an Admin app created earlier in the process (a dev server reload) may not have it.
- **Cost:** a photo is about 5–40 KB at 500 px and 1–5 KB at 128 px; lists use the small one. Egress is Storage download bandwidth, not Vercel.

## Security in the prototype: the big unknown

**Neither `firestore.rules` nor `database.rules.json` was in the prototype's repo.** Firebase web config keys are public by design, so the rules _are_ the security model. The client code assumes all of the following; each must be enforced by rules or it's open:

| Data                                                     | Who should be able to…                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `requests` (name, phone, **health**, address in `needs`) | Create: anyone. Read and update: org members only. Never public.                       |
| `/view-request/:id`                                      | Must fail for signed-out visitors.                                                     |
| `requests.driver` / `.coordinator`                       | Set to **your own** uid or `''`; clearing someone else's should need moderator rights. |
| `organizations.requests`                                 | Users add **only themselves**.                                                         |
| `organizations.members` / `moderators`                   | Moderators only.                                                                       |
| `threads`                                                | Members only. The `user` field must equal `request.auth.uid`.                          |
| `accounts/{uid}`, `displayNames/{uid}`                   | Write: owner only.                                                                     |
| `requestFormStatus`                                      | Read: public. Write: moderators.                                                       |

**Before deleting anything, export the live rules** from the Firebase console (`firebase firestore:rules:get` or the console) and keep them with these docs. Also export the data if the rebuild will migrate it (`gcloud firestore export`, and an RTDB JSON export).

## Config gotchas

- RTDB needs `databaseURL` in the app config. The committed config lacked it, and the working-tree change adds it.
- Mixing `getDatabase()` / `getAuth()` without `app` and with `app` only works with a single default app.
- **Prototype:** the `communalists-test` project was the default for development. The production config came from the `FIREBASE_CONFIG` env var at build time. That variable is still on the `communalists` Vercel project but **unused by the rebuild**; it can be removed.
- **Rebuild (2026-11-21):** only `communalists` (production) is used. Local development and tests use the emulators under the fake project ID `demo-communalists`. The `demo-` prefix keeps the emulators from reaching any real Google service. `communalists-test` and `communalists-demo` still exist in the Firebase account but nothing uses them. There's no `.firebaserc`, so CLI commands pass `--project` explicitly. `communalists-test` is a candidate for a separate preview-deployment project (see `deployment.md`).
- `storageBucket` changed from `*.appspot.com` to `*.firebasestorage.app` (Firebase's newer default). Storage is used for photos since 2026-11-27 (see "Storage (photos)").
