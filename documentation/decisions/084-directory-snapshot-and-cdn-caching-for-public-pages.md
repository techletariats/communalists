# 084 · One directory snapshot, and CDN caching for crawler-heavy public pages

**Date:** 2026-12-08
**Status:** Accepted
**Context:** Firestore reads went from near zero to about 2 million a day after 2026-11-25, 11 million in 12 days. Query insights showed the top query was a whole-collection scan of `organizations` (about 650 documents per run, with 249 and 135 for smaller geohash boxes). Search and AI crawlers hit city pages, organization pages with guessed handles, the sitemap and share cards, and on Vercel every cold server instance starts with an empty `'use cache'` store, so each of those reached Firestore. Written up in the second-brain "Firebase Request Audit 2026-12-08".
**Decision:**

- **A directory snapshot.** Every listed, active organization is kept as one small entry in `meta/directory-0` … `meta/directory-3` (hashed by organization id; descriptions are stored as 300-character excerpts, and a 900 KB guard falls back to reading the collection instead of failing). `getDirectory()` reads them (4 reads) under `'use cache'` and `DIRECTORY_TAG`; `getDirectoryLocal`, `getDirectoryNational`, `getDirectoryInternational` and `getSitemapOrganizations` filter that list in memory. Nothing scans `organizations` to list groups any more.
- **Kept current at every write.** Each server-side write that changes how a group is listed (create, unclaimed create and CSV import, edit, logo, join, leave and moderation, delete, restore, make unclaimed, claim decisions) calls `syncDirectoryEntry` afterwards: one read of the organization, one write of one entry. A failed sync is logged and never fails the user's action.
- **Rebuild.** `pnpm directory:rebuild` rebuilds it from scratch, and the first read builds it when it's missing, so a deploy needs no manual step.
- **CDN caching** (`next.config.ts` headers, signed-out requests only): organization pages 5 minutes (stale for a day), `/find/organizations` 10 minutes, the dictionary an hour, all with `stale-while-revalidate`; the sitemap a day; share cards a day with a week of stale-while-revalidate; share-card 404s 5 minutes.
- **A missed handle is remembered for minutes** (not hours) and confirmed with a fresh read only for signed-in visitors, so a bad handle costs one cached lookup, not two reads in two places.

**Alternatives:** `'use cache: remote'` for the directory (costs money and still reads on a miss); a geohash query narrowed by status and visibility (still hundreds of reads in a metro, per city); one big document (descriptions can be 2,000 characters, so it could pass 1 MiB).

**Consequences:** A listing shows a change within the cache life of the server instance (hours) unless its tag was cleared on that instance; the CDN can serve an organization page up to 5 minutes (a day while revalidating) old to signed-out visitors. A script that writes organizations directly must be followed by `pnpm directory:rebuild`. The notification unread count in the header and the nearby radius (100 miles read, 50 shown) are left for a follow-up.
