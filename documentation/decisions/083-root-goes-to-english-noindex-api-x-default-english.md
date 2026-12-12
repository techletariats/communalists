# 083 · The address with no language goes to English; keep `/api/` out of the index

**Date:** 2026-12-07
**Status:** Accepted
**Context:** Search Console listed 363 URLs as "Crawled - currently not indexed", 160 of them share-card images under `/api/share-cards/`. `robots.txt` has to allow those so link-preview crawlers can fetch them, so Google crawled them too. The `x-default` hreflang pointed at the locale-less address, which redirected by browser language (307).
**Decision:**

- Every response under `/api/` carries `X-Robots-Tag: noindex, nofollow` (`next.config.ts`). The `robots.txt` allow for share cards stays.
- `/` always redirects to `/en` (`localeDetection: false` in `src/i18n/routing.ts`), and `x-default` is the `/en` page. Jade decided this on 2026-12-07. Visitors reach other languages through the language switcher or a shared link.

**Alternatives:** `Disallow` share cards in `robots.txt` (breaks Twitterbot and Slackbot previews).

**Consequences:** A first-time Spanish, Vietnamese or Chinese visitor at `/` now sees English until they switch. Per-language organization bios came in [decision #85](085-organization-description-in-each-language.md); what untranslated organization pages should do for search is still open.
