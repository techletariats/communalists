# Search and link previews (SEO)

How public pages describe themselves to search engines and to apps that preview links (iMessage, Facebook, Slack, Discord). Set up on 2026-11-27 ([decision #64](../decisions/064-seo-titles-share-image-sitemap-and-structured-data.md)).

## What every public page has

- **A title in Title Case (English only)**, ending "| Communalists" except on the home page. Spanish and Vietnamese capitalize only the first word, and Chinese has no capitals, as with dictionary words ([decision #56](../decisions/056-dictionary-words-title-case-in-english.md)). Names people wrote themselves (organization names, places) are never re-capitalized.
- **A description** under 160 characters. User-written text (an organization's description, a word's definition) is cut at a word with `snippet()` (`src/lib/seo.ts`).
- **A canonical URL and `hreflang` links** to the same page in all four languages, plus `x-default`, which is the English page (decision #83). Organization pages link only to the languages search engines should list ("Kept out of search"). The address with no locale always redirects to `/en`, whatever the browser's language.
- **The share image**: a card at `/api/share-cards/site/{locale}` ([decision #81](../decisions/081-site-share-card-per-language.md)): the homepage headline and subtitle in the page's language beside the homepage photo (`src/assets/share-image.jpg`), with alt text in that language. If drawing fails, the photo alone. Profiles and organization pages use their own **share card** instead (see "Share cards").
- **Keywords**: page-specific ones first, then the site's (`Metadata.keywords`). Google ignores the keywords tag, so the words people search for also need to be in the title and description, which is where ranking comes from.

All of this goes through `pageMetadata()` in `src/app/[locale]/page-metadata.ts`. **Next.js replaces a parent's `openGraph` and `twitter` objects instead of merging them**, so a page that sets `openGraph` by hand loses the share image. Use `pageMetadata()` for any new public page. The layout sets the same defaults for pages that only set a title (sign-in forms, private pages), and never sets a canonical, which children would inherit.

## Per page

| Page                                    | Title (English)                                   | Description                                                                    | Structured data                               |
| --------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------- |
| `/`                                     | Communalists: Tools for Mutual Aid Networks       | `Metadata.description`                                                         | `WebSite` and `Organization`                  |
| `/find/organizations/{country}/{r}/{c}` | Mutual Aid Organizations Near Concord, California | `Find.metaDescriptionNear`                                                     | none                                          |
| `/organization/{handle}`                | {name} in {place}                                 | Its description, or `Organizations.metaDescription`                            | `Organization`, listed and active groups only |
| `/comrade/{username}` (`noindex`)       | {name} (@{username})                              | Pronouns, city and bio a signed-out visitor sees, or `Profile.metaDescription` | none                                          |
| `/dictionary/{slug}`                    | {Word}: Meaning and Definition                    | The word's short definition                                                    | `DefinedTerm`                                 |
| `/dictionary/{letter}`                  | Mutual Aid Dictionary: M                          | `Dictionary.intro`                                                             | none                                          |
| `/sign-up`, `/sign-in` (`noindex`)      | Create Account, Sign In                           | `metaDescription` in their namespace                                           | none                                          |
| `/graphics`                             | Free Flyer Maker for Protests and Mutual Aid      | `Graphics.metaDescription` (keywords `Graphics.metaKeywords`, per language)    | `WebApplication` (free, runs in the browser)  |

A search that redirects (plain `/find/organizations`, `/us/CA/…`, an old `?placeId=` link) names the page it lands on as its canonical, because the bare `/find/organizations` redirects too. A search's canonical is the city's path alone: `?radius=` and other filters are the same page to a search engine, so they don't compete with it. Keyword strings use the city's name without its state (`{name}`), because a label's comma would split a keyword in two.

The organization's structured data names only its general area (`location.label`), its website and social links, and its founding year. It leaves out the street address, email and phone even though the page shows them, so nothing beyond what's needed is copied into another format.

## Share cards

Built 2026-11-28 ([decision #72](../decisions/072-share-cards-for-profiles-and-organizations-bundled-fonts.md)). **The site's own card** (`/api/share-cards/site/{locale}`, decision #81) is the default for every page without one: "Communalists", the homepage headline and subtitle, `communalists.com` and the homepage photo. **`/graphics` has its own card** (`/api/share-cards/graphics/{locale}`): "Make some propaganda", a line under it, and three sample flyers (free store, rally, ICE watch) drawn in their colour sets with the templates' words in the page's language. Nothing personal, so it has no version. A profile's or organization's link preview is a generated 1200×630 card: the photo or logo (round for people, rounded square for organizations), or initials, then the name, a line under it (`@username`, or the organization's city) and "Communalists", on a dark background in the site's dark-theme colours (text at least 7.7:1). It replaced the homepage photo on those pages.

- **Served by** `/api/share-cards/person/{username}` and `/api/share-cards/organization/{handle}` (`src/app/api/share-cards/`), drawn with `next/og`. The page links to it through `pageMetadata({ image })` with `?v=`, a hash of everything the card shows (`shareCardVersion`), so a changed name, photo or visibility gets a new link and apps fetch a fresh card. Cached an hour in apps and a day at the CDN, stale for a week while it re-renders; a 404 for an unknown handle, 5 minutes (decision #84).
- **Profiles show only what a signed-out visitor sees**, whoever is looking at the page: apps fetch previews signed out and keep them. The photo, pronouns, city and bio appear in the card and description only when the profile is shared with **Everyone**. Otherwise it's the name, `@username`, initials and a generic line.
- **Fonts are bundled.** `next/og`'s built-in font lacks Chinese and some Vietnamese, and it fetches missing characters from Google Fonts, sending the characters in the request. To keep names on our server, the cards load Noto Sans and Noto Sans SC (weight 600, `.woff`) from the `@fontsource` packages: only the files whose `unicode-range` covers the text (`src/lib/share-cards/fonts.ts`). `next.config.ts` traces those files into the card routes (`outputFileTracingIncludes`). Characters neither font covers (emoji, other scripts) are left out of the card rather than fetched.
- **Photos are read from Storage directly**, not through their links, and turned into PNG for the drawing library (it can't read WebP).
- **If drawing fails** (Firebase or fonts), the route redirects to the site's share image, so a preview still shows something.
- **`robots.txt` allows `/api/share-cards/`** while disallowing the rest of `/api/`: Twitterbot and Slackbot honour it, and wouldn't fetch the card otherwise.

## Kept out of search

- **`X-Robots-Tag: noindex, nofollow` on everything under `/api/`** (`next.config.ts`, decision #83), share cards included. Their `robots.txt` allow stays so link-preview crawlers can fetch them; Google was listing 160 card images as "Crawled - currently not indexed".
- **Not found** ([decision #69](../decisions/069-not-found-pages-general-and-per-kind.md)): unmatched addresses answer **404**. Missing words, organizations and profiles show their own not-found pages but answer **200 with `noindex`** (they find out inside streamed content, after the status is sent). Each has a "… not found" title.
- **`noindex`**: profiles (`/comrade/…`, decision #31), unlisted or archived organizations, an organization's page in a language it hasn't written a description for (English always stays, [decision #86](../decisions/086-hide-organization-pages-in-unwritten-languages-from-search.md)), sign-in and sign-up (since 2026-12-04, decision #82), and every signed-in, admin, setup, password and organization-management page.
- **`robots.txt`** (`src/app/robots.ts`, tested in `robots.test.ts`): production allows everything except `/api/` (share cards excepted), signed-in areas (`/*/account/`, `/*/admin`, `/*/dashboard`, `/*/auth/`, `/*/notifications`) and forms (`/*/sign-in`, `/*/sign-up`, `/*/forgot-password`, `/*/organization/new$`, and an organization's `claim`, `edit` and `members`). Forms were added on 2026-12-04 (decision #82): crawlers were fetching sign-in, sign-up and claim pages in all four languages, each one rendered on request. Every link carries a locale, so `/*/` covers all four; `new$` ends there so handles starting with "new" stay crawlable. **Previews and local builds disallow everything**, so a preview URL never competes with communalists.com, and so a preview's `/robots.txt` never shows the production rules.
- **GPTBot is disallowed everywhere** (decision #82). It made about 40,000 of 45,000 CDN requests in 12 hours, and a Vercel Firewall rule denies it too. OAI-SearchBot and ChatGPT-User (ChatGPT search and links people open in ChatGPT), Googlebot and Bingbot stay allowed.
- A path disallowed in `robots.txt` can't show its `noindex` to a crawler. Pages already indexed may stay as bare links until search engines drop them.

## Sitemap

`/sitemap.xml` (`src/app/sitemap.ts`) lists each address once per language, each with its `hreflang` alternates:

- the home page and `/graphics` (forms like `/sign-up` were dropped on 2026-12-04: they're `noindex` and disallowed)
- every dictionary word (with its `updatedAt`) and every letter that has words in any language
- every **listed, active** organization (`getSitemapOrganizations()`, unclaimed ones included), in English and the languages it wrote a description for (decision #86)
- the city search for each city where a listed **local** group is based. There are about 20,000 US cities, and an empty city page is thin content that can hurt the whole site, so we list only cities with groups. Other cities are still reachable by links.

It's read per request (`connection()`), never at build, because the build has no database credentials. The organizations come from the directory snapshot (4 reads, [firebase.md](firebase.md#the-directory-snapshot-2026-12-08-decision-84)) under `DIRECTORY_TAG`, so they clear with the directory. `/sitemap.xml` is cached at the CDN for a day, stale for a week (`next.config.ts`), so crawlers rarely reach the server.

## Reading Search Console's "Why pages aren't indexed" (2026-12-06)

Most buckets are intended. Every sitemap address (checked: 4,056 URLs, a sample of 239 all 200, no noindex, canonical equal to the URL) is clean.

- **Alternate page with proper canonical, Duplicate without user-selected canonical, Excluded by noindex**: mostly `?next=` variants of `/sign-in` and `/sign-up` (every page links to them with its own address), `?radius=` and other filter or tracking variants, and missing-word, organization and city pages that answer 200 with `noindex` (decision #69). Intended.
- **Page with redirect**: the `x-default` hreflang address (no locale) redirects by design (307), as do trailing slashes and old `/org`, `/define` paths. Google allows an `x-default` that redirects.
- **Blocked by robots.txt**: the forms disallowed on 2026-12-04. Intended.
- **Crawled, currently not indexed**: thin pages (imported organizations with only a generic description, single-organization cities). Improves with content, not code. On 2026-12-08 about 110 of them were organization pages in `es`, `vi` and `zh` showing the English description, which Google reads as duplicates. Groups can now write a description for each language, used for the page, its meta description and its structured data ([decision #85](../decisions/085-organization-description-in-each-language.md)). Since 2026-12-12 the languages a group hasn't written for are `noindex` (decision #86), so expect them to move to **Excluded by noindex**.

## Checking

- `curl -s localhost:3000/en | grep -E '<title>|og:|canonical|hrefLang|ld\+json'` shows a page's tags. `localhost:3000/sitemap.xml` shows the sitemap from the emulator's data.
- After deploying: Google's [Rich Results Test](https://search.google.com/test/rich-results) for structured data, the [Facebook sharing debugger](https://developers.facebook.com/tools/debug/) to refresh a cached preview, and Search Console → Sitemaps to submit `https://communalists.com/sitemap.xml` (once).
- Link previews are cached by each app, often for days. A changed image or title shows on new shares first.

## Not done yet

- **Share cards for other pages** (dictionary words, city searches). Profiles and organizations have them (see "Share cards"); the same route pattern would work.
- **`BreadcrumbList`** for the dictionary and organization tools.
