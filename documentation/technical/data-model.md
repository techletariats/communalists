# Data Model

> **Scope.** The first section is the **rebuild's** Firestore schema (same project, databases emptied, decision #4). Everything after it describes the **prototype's** data, kept for its lessons.

## Rebuild (current)

All access is through the Admin SDK on the server; rules deny clients ([firebase.md](firebase.md#security-in-the-rebuild-server-only-access)). No Realtime Database.

| Collection      | Doc ID          | Fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Written by                                                                                                          |
| --------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `users`         | uid             | `displayName`, `username`, `usernameChangedAt`, `locale` (preferred language), `location { placeId, country, label, lat, lng, geohash }`, `profile { visibility (`public`/`groups`/`name`), pronouns?, bio?, languages[], showArea, socials[], website?, groups { show, hidden[] }, endorsements { show }, comrades { show, requests (`anyone`/`groups`/`nobody`) } }` ([features/17](../features/17-profiles.md)), `photo { id, large, small }?` (download links to the 500 and 128 px files; [decision #71](../decisions/071-profile-photos-and-organization-logos-cropped-in-browser-firebase-storage.md)), `createdAt`, `updatedAt`. All optional; a missing `profile` reads as the private defaults                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Account setup and settings ([accounts-and-sessions](accounts-and-sessions.md))                                      |
| `organizations` | auto            | `name`, `handle`, `photo { id, large, small }?` (the logo; [decision #71](../decisions/071-profile-photos-and-organization-logos-cropped-in-browser-firebase-storage.md)), `focusAreas[]` (1–3 keys, [decision #23](../decisions/023-organization-focus-areas-as-permanent-keys.md)), `description`, `descriptions { en?, es?, vi?, zh? }?` (the group's own version for each UI language, only those written; [decision #85](../decisions/085-organization-description-in-each-language.md)), `location` (same shape as users), `streetAddress?` (optional, public, one line; decision #35), `reach { scope, radiusMiles?, radiusKm? }`, `languages[]`, `website?`, `contactEmail?`, `phone?` (E.164 plus `;ext=N`; decision #36), `foundedYear?` (number), `socials[{ platform, handle }]` (links built at render; older `url` entries converted on read), `joinPolicy`, `visibility`, `memberListVisibility` (`public`/`members`/`hidden`; missing means `members`), `handleChangedAt` (for the 30-day limit), `status` (`active`/`archived`; archived ones have `archivedAt`, `archivedBy`, decision #37), `missingDetails[]` (derived on every write: `contact`, `phone`, `email`, `website`, `address`; `src/lib/organizations/details.ts`, decision #58), `memberCount`, `endorsementCount` (kept with `endorsements`, decision #73), `createdBy`, `createdAt`, `updatedAt`; unclaimed ones: `claimStatus: 'unclaimed'` (removed when claimed), then `claimedBy`, `claimedAt` ([features/18](../features/18-unclaimed-organizations.md)). Subcollections `comments/{id}` (as on words, plus the organization's `reply { uid, text, lang, createdAt, byTeam, hidden }`) and `commentVotes` while listed ([features/20](../features/20-comments.md#on-organizations)) | Create (phase 1); edit (phase 3); super users and claims ([features/18](../features/18-unclaimed-organizations.md)) |
| `usernames`     | the username    | `uid`, `createdAt`, `heldUntil` (old usernames after a change). Claimed in the same transaction as the profile save; same rules as `handles`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Account setup and settings                                                                                          |
| `handles`       | the handle      | `orgId`, `createdAt`, `heldUntil` (old handles after a rename: still claimed but no longer resolving, until this date)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Same transaction as the organization                                                                                |
| `memberships`   | `{orgId}_{uid}` | `orgId`, `uid`, `role` (`owner`/`moderator`/`member`), `status` (`active`/`pending`/`invited`/`banned`/`archived`; `archived` while the organization is deleted, with the old status in `previousStatus`), `org { name, handle, focusAreas, photo? }` and `member { displayName, username, photo?, visibility? }` (copies; `photo` is the small link, `visibility` the person's profile visibility, which decides who sees it, for listing; member lists repair missing copies from `users` and write them back), `joinedAt` / `requestedAt` / `bannedAt`, `banReason` (banned only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Create (owner); joining (phase 2)                                                                                   |

| `comradeships` | `{low}_{high}` (sorted uids) | `uids[2]`, `from`, `to`, `status` (`pending`/`accepted`/`declined`), `createdAt`, `respondedAt?`, `hiddenFromSender?` (epoch ms). One per pair ([features/21](../features/21-comrades.md)) | Comrade requests, in a transaction with their notifications |
| `notifications` | `{kind}~{ref}~{uid}` | `uid`, `kind` (`comradeRequest`/`comradeAccepted`), `actor?` (a uid), `ref`, `read`, `createdAt`. No personal details: names are read when shown ([features/22](../features/22-notifications.md)) | Written with what they're about; removed when no longer true |
| `endorsements` | `{orgId}_{uid}` | `orgId`, `uid`, `createdAt`. One per person per organization; no copy of the organization (profiles read it through the cached organization lookup). Endorsing needs a listed, active organization ([features/17 → Endorsements](../features/17-profiles.md#endorsements)) | The Endorse card on an organization's page, in a transaction with `endorsementCount` |
| `claimRequests` | `{orgId}_{uid}` | `orgId`, `uid`, `intent` (`claim`/`remove`), `role`, `message`, `status` (`pending`/`approved`/`denied`), `outcome` (`decided`/`resolvedByOther`), `org { name, handle }`, `claimant { displayName, username }` (copies), `requestedAt`, `decidedAt`, `decidedBy` | The claim page; super users on `/admin` |
| `definitions` | the slug | `slug`, `text.{en,es,vi,zh} { word, definition, details }`, `related[]` (slugs), `resources[]` (typed items, empty for now), `createdBy`, `createdAt`, `updatedBy`, `updatedAt`. Subcollections `comments/{id}` (`uid`, `text`, `lang`, `createdAt`, `votes`, `hidden`) and `commentVotes/{commentId}_{uid}` ([features/20](../features/20-comments.md#data)) | Super users on `/admin/definitions` |
| `commentReports` | `{kind}~{id}~{commentId}`, `…~reply` for an organization's reply | Open reports on one comment or reply: `target { kind, id }`, `commentId`, `part` (`comment` / `reply`), `reporters[]`, `reasons { spam, harassment, personalInfo, misinformation, other }` (counts), `count`, `firstAt`, `lastAt`. Deleted when a super user hides, deletes or dismisses ([features/20](../features/20-comments.md)) | Signed-in people (Report), super users |
| `commentLimits` | uid | `recent[]` (epoch ms of the person's comments in the last hour), for the 5-per-hour limit | Posting a comment |
| `meta` | `directory-0` … `directory-3` | `orgs { [orgId]: entry }` (the listing fields of every listed, active organization; `toDirectoryOrganization`), `builtAt`. Server-only; kept in step by `syncDirectoryEntry`, rebuilt by `pnpm directory:rebuild` ([decision #84](../decisions/084-directory-snapshot-and-cdn-caching-for-public-pages.md)) | Every write that changes how an organization is listed |
| `meta` | `definitions` | `words { [slug]: { slug, text.{en,es,vi,zh} { word, definition }, updatedAt? } }` (every word's summary; `toDefinitionSummary`), `builtAt`. Server-only; kept in step by `syncSnapshot`, rebuilt by `pnpm definitions:rebuild` ([decision #87](../decisions/087-dictionary-snapshot-instead-of-reading-every-word.md)) | Every write to `definitions` |
| `adminLog` | auto | `action` (`createUnclaimed`, `editUnclaimed`, `approveClaim`, `approveRemoval`, `denyClaim`, `deleteUnclaimed`, `restoreOrganization`, `makeUnclaimed`, `exportOrganizations`, `createDefinition`, `editDefinition`, `deleteDefinition`, `hideComment`, `unhideComment`, `deleteComment`, `dismissCommentReport`, `hideReply`, `unhideReply`, `deleteReply`, `replyComment`, `removePhoto` and `removeLogo` with `reason`, `backfillDetails` with `count`), `orgId`, `orgName` (empty for `exportOrganizations` and words), `definition { slug, word }` (words), `actorUid`, `target { uid, displayName }?`, `fields[]?`, `via?` (`upload` for a word edited from a file), `removed { text, related, resources }?` and `unlinkedFrom[]?` (`deleteDefinition`: a copy of the word, and the words whose related list it was taken off), `count?` (organizations exported), `createdAt`. Append-only | Every super-user action |

**Files (Firebase Storage):** `photos/users/{uid}/{id}-{500|128}.webp` and `photos/organizations/{orgId}/{id}-{500|128}.webp`, WebP squares written only by the server and read through download-token links; `storage.rules` denies clients ([firebase.md → Storage](firebase.md#storage-photos)).

**Stored keys are permanent.** Values from fixed lists (`focusAreas`, `reach.scope`, `joinPolicy`, `visibility`, `memberListVisibility`, `role`, `status`, moderation `action`) are stored as readable keys and never renamed once live; labels come from `messages/*.json`, so wording changes need no migration. `src/lib/organizations/options.test.ts` locks the lists.

Queries in use: `memberships where uid == X and status == active` (dashboard), `endorsements where uid == X` (a profile's endorsements, sorted in memory), `comradeships where uids array-contains X` (all of a person's comradeships), `notifications where uid == X and read == false` (marking read), and the same plus `role == owner` (the 5-owned limit); for finding organizations, no query: the four `meta/directory-N` documents, filtered in memory (decision #84). Moderation: `memberships where orgId == X` (a group's people), the same plus `role == owner` and `status == active` (the last-owner check), `memberships where uid == X` (name sync), and `organizations/{id}/moderationLog` ordered by `createdAt` (append-only: `action` (`approve`, `deny`, `block`, `remove`, `ban`, `unban`, `makeModerator`, `makeOwner`, `makeMember`, `editProfile` with `fields[]`, `claim`, `deleteOrganization`, `restoreOrganization`), `target { uid, displayName }`, `actor { uid, displayName }` (or `{ uid, team: true }` for a super user), `reason?`, `createdAt`). Unclaimed organizations and claims: `claimRequests where status == pending` and `claimRequests where orgId == X and status == pending`; recently deleted: `organizations where archivedAt >= 30 days ago` (restoring removes `archivedAt`). These are equality-only or a range or order on one field, so they need no composite index. The super-user dashboard ([features/18](../features/18-unclaimed-organizations.md#dashboard), decision #58) runs `count()` queries over the same kind of filters, plus two shapes that **do** need composite indexes, kept in `firestore.indexes.json`: `adminLog where action in [...]` with a range or order on `createdAt`, and `organizations where claimStatus == unclaimed, status == active, missingDetails array-contains X` (ordered by `createdAt` for the list). The inbox needs one too: `notifications where uid == X` ordered by `createdAt` desc ([features/22](../features/22-notifications.md)). Design and rules: [features/16](../features/16-organizations.md).

## Prototype

In the prototype, all data lived in one Firebase project: four Firestore collections plus two Realtime Database paths. Enum values are in [`../data/enums.json`](../data/enums.json).

## Diagram

```
Firebase Auth user (uid)
   │
   ├── Firestore accounts/{uid}          location, joined, lastUpdated
   ├── RTDB displayNames/{uid}           "Display Name"
   │
   ├── Firestore organizations/{orgId}   members[], moderators[], requests[]  ← uid arrays
   │
   └── referenced by uid in:
        requests/{id}.coordinator / .driver
        donations/{id}.coordinator / .driver
        threads/{id}.comments[].user

Firestore requests/{id}  ──1:1──  threads/{id}  ──1:1──  donations/{id}   (same id space)
RTDB requestFormStatus: boolean
```

## Firestore

### `requests/{autoId}`

| Field           | Type        | Notes                                                          |
| --------------- | ----------- | -------------------------------------------------------------- |
| `name`          | string      | required                                                       |
| `email`         | string      | required                                                       |
| `phone`         | string      | formatted `(xxx) xxx-xxxx`, may be `''`                        |
| `location`      | LocationKey | e.g. `san-jose-ca`                                             |
| `language`      | LanguageKey | `english` \| `spanish` \| `vietnamese` \| `chinese`            |
| `method`        | MethodKey   | `email` \| `phone` \| `text`                                   |
| `health`        | string      | optional, **sensitive**                                        |
| `needs`         | string      | required free text, often holds an **address**                 |
| `stage`         | StageKey    | `submitted` → `started` → `ready` → `complete`, or `cancelled` |
| `timestamp`     | Timestamp   | creation time (set at form mount)                              |
| `driver`        | uid \| `''` |                                                                |
| `hasDriver`     | boolean     | derived from `driver`, kept for queries                        |
| `coordinator`   | uid \| `''` |                                                                |
| `organizations` | string[]    | always `['communalists']`                                      |

Queried by: `stage ==` (always), plus optional `location ==`, `language ==`, `hasDriver ==`, `coordinator ==`.

### `donations/{autoId}`

Same as `requests`, minus `health`, `needs` and `organizations`, plus `body: string` (always saved empty; see [04](../features/04-donations.md)).

### `threads/{requestOrDonationId}`

| Field          | Type                                                                       |
| -------------- | -------------------------------------------------------------------------- |
| `comments`     | `{ user: uid, body: string, timestamp: Timestamp, isArchived: boolean }[]` |
| `lastModified` | Timestamp                                                                  |

### `organizations/{autoId}`

| Field                   | Type             | Notes                   |
| ----------------------- | ---------------- | ----------------------- |
| `name`                  | string           |                         |
| `joined`, `lastUpdated` | Timestamp        |                         |
| `website?`, `about?`    | string           | never shown             |
| `phone?`, `email?`      | **number** (sic) | typed wrong, never used |
| `moderators`            | uid[]            |                         |
| `members`               | uid[]            |                         |
| `requests?`             | uid[]            | pending join requests   |

### `accounts/{uid}`

| Field                     | Type        | Notes                                                           |
| ------------------------- | ----------- | --------------------------------------------------------------- |
| `location`                | LocationKey | collected at sign-up                                            |
| `joined`, `lastUpdated`   | Timestamp   | set at module load (bug)                                        |
| `name`                    | string      | **only on older accounts**; still read by comment author lookup |
| `approved`, `role`, `bio` | —           | **old accounts only**, from the removed application flow        |

## Realtime Database

| Path                 | Type    | Read                                    | Write                    |
| -------------------- | ------- | --------------------------------------- | ------------------------ |
| `requestFormStatus`  | boolean | everyone (public request page)          | moderators (UI-enforced) |
| `displayNames/{uid}` | string  | every signed-in user, whole map at once | the user themself        |

## Enums

| Enum                 | Values                                                                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Locations (10)       | Campbell, Cupertino, Gilroy, Los Altos, Los Gatos, Milpitas, Mountain View, San Jose, Santa Clara, Sunnyvale (keys like `san-jose-ca`)                                              |
| Languages            | English, Español, Tiếng Việt, 中文                                                                                                                                                  |
| Contact methods      | Email, Phone Call, Text                                                                                                                                                             |
| Stages               | Received (1/4), Coordinating (2/4), Ready (3/4), Fulfilled (4/4), Cancelled                                                                                                         |
| Driver filter        | `not-assigned` → "Pending", `assigned` → "Coordinated"                                                                                                                              |
| Volunteer roles (13) | Driver, Coordinator, Security, Tech Support, Social Media, Photography, General Labor, Meal Prep, Event Planning, Graphic Design, Emotional Support, Legal Support, Medical Support |
| Event tags           | shower, food, essentials, medical, haircut, recovery, legal, mail, groceries                                                                                                        |

## Suggested relational shape for the rebuild

```sql
profiles      (id = auth uid, display_name, location, language, created_at)
organizations (id, name, slug, website, about, created_at)
memberships   (user_id, org_id, role: member|moderator, status: pending|active|rejected, created_at)
cases         (id, org_id, type: request|offer, name, email, phone, location, language,
               contact_method, health, details, stage, coordinator_id, driver_id, created_at, updated_at)
case_events   (id, case_id, actor_id, kind: comment|stage|assign|unassign, body, payload jsonb, created_at)
services      (id, organization_name, venue, street, city, zip, tags[], is_religious,
               schedule jsonb, website, description, updated_at)   -- replaces events.ts
settings      (key, value)                                          -- request_form_open, etc.
```

`case_events` replaces both `threads` and the missing audit log. `driver_id IS NOT NULL` replaces `hasDriver`.

## Production data snapshot (2026-11-20)

Before the databases were emptied (decision #4), production (`communalists`) was backed up to CSV/JSON. The backup lives **outside the repo** because it contains personal data. Aggregate facts only:

| Store             | Path                | Records                                                  |
| ----------------- | ------------------- | -------------------------------------------------------- |
| Firestore         | `requests`          | 174, created 2023-05-30 → 2024-03-10                     |
| Firestore         | `threads`           | 161, holding 478 comments                                |
| Firestore         | `accounts`          | 103 (older ones still carry `role.*`, `bio`, `approved`) |
| Firestore         | `organizations`     | 1                                                        |
| Realtime Database | `displayNames`      | 103                                                      |
| Realtime Database | `requestFormStatus` | 1 flag                                                   |

- `donations`, `details`, `comments`, `applications` and `users` were empty. The donation form never produced a stored donation, which fits the `body` bug in [features/04](../features/04-donations.md).
- Requests kept arriving until **2024-03-10**, two months after the last code commit (Jan 2024).
- About 92% of requests have a comment thread, so comments were central to how volunteers worked.
- Firebase Auth users were not exported.
