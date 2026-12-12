# 085 · An organization can write its description in each language

**Date:** 2026-12-12
**Status:** Accepted
**Context:** Search Console listed about 110 organization pages as "Crawled - currently not indexed", mostly the `es`, `vi` and `zh` versions. Each shows the same description as the English page (organization content isn't translated, product rule), so Google treats them as duplicates. On 2026-12-08 Jade said an organization should have the option to write a separate bio for each supported language.
**Decision:**

- Organizations keep `description` (their own text, in whatever language they write) and gain an optional `descriptions { en?, es?, vi?, zh? }`, one per UI language. Empty ones aren't stored.
- A visitor reading the site in a language sees the group's version for it, or `description` when there's none (`descriptionFor` in `src/lib/organizations/descriptions.ts`). That applies to the page's About, its meta description and its `Organization` structured data, and to `/find/organizations` results. A version is marked with `lang`, so screen readers read it in the right voice; the fallback isn't, since its language isn't known.
- The create and edit forms have a folded **Description in each language (optional)** section under Description, open when the group has written one. The bulk CSV import has no columns for it.
- Nothing is translated automatically. The group writes each version, which keeps the product rule: organization content is written by its users.
- The directory snapshot stores a 300-character excerpt of each written version, like the main description (decision #84). The find page strips the other languages before sending results to the browser.
- An edit that changes a version is logged as "the description in other languages".

**Alternatives:** Machine-translating every description (changes what groups said without their review, and turns the product rule around); one description field per language with English required (most groups write one language, and many don't write English); hiding untranslated language pages from search (a separate question, answered yes the same day: [decision #86](086-hide-organization-pages-in-unwritten-languages-from-search.md)).

**Consequences:** Pages only stop looking like duplicates once groups write versions, so this helps over time rather than at once. Pages in languages a group hasn't written for are hidden from search (decision #86). Docs updated: features/16-organizations.md, technical/data-model.md, technical/seo.md.
