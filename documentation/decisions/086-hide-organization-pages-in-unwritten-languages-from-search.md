# 086 · Hide an organization's page from search in languages it hasn't written for

**Date:** 2026-12-12
**Status:** Accepted
**Context:** Search Console listed about 110 organization pages as "Crawled - currently not indexed", mostly the `es`, `vi` and `zh` versions, which repeat the English page's description. Groups can now write a description for each language (decision #85), which left the pages nobody has written for. Jade said yes to hiding them on 2026-12-12.
**Decision:**

- Search engines list an organization's **English** page, plus each language the group wrote its own description for (`searchableLocales` in `src/lib/organizations/descriptions.ts`).
- The other languages answer with `noindex, follow`. They're also left out of `/sitemap.xml` and out of the page's `hreflang` links, because a link to a `noindex` page sends search engines mixed signals.
- Visitors notice nothing: every language still opens, and the language switcher still works.
- It undoes itself. When a group saves a description in a language, that page is listed again.
- Unlisted and archived groups stay `noindex, nofollow`, as before.

**Alternatives:** Pointing the untranslated pages' canonical at `/en` (Google treats a canonical as a hint, and the page's menus and headings really are in another language); leaving it alone (search engines keep crawling about 110 pages they won't list).

**Consequences:** English is always listed, even for a group whose main description is in another language, because we don't know that text's language. Such a group's `/es` page is listed once it fills in the Spanish version. Someone searching in Spanish for a group with no Spanish description now finds the English page. Search Console's "Excluded by noindex" count will rise by about three pages for each listed group: intended. Docs updated: technical/seo.md, features/16-organizations.md.
