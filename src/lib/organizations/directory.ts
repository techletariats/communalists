// Finding organizations: what the /find/organizations filters mean, read from the URL, and
// how a list of listed organizations is narrowed and sorted for one visitor.
// Pure: no React, Next or Firebase, so it's tested directly and a future
// mobile app can reuse it. Reads live in ./index.ts (getDirectory*).
// Design: documentation/features/16-organizations.md → "Finding organizations".

import { distanceBetween } from 'geofire-common';

import { findPath } from '../paths';
import { photoOf } from '../photos';
import { isSupportedCountry, type CountryCode } from '../places/types';
import { socialLinksOf, type SocialLink } from '../socials';

import {
    DESCRIPTION_LOCALES,
    localizedDescriptionsOf,
    type DescriptionLocale,
    searchableLocales,
} from './descriptions';
import {
    OFFERED_FOCUS_AREAS,
    ORG_LANGUAGES,
    RADIUS_MILES,
    REACH_SCOPES,
    type FocusArea,
    type OrgLanguage,
    type RadiusMiles,
    type ReachScope,
} from './options';

/** The fields a directory listing needs: public, and small enough to cache in bulk. */
export interface DirectoryOrganization {
    id: string;
    name: string;
    handle: string;
    focusAreas: FocusArea[];
    description: string;
    /** The description is only an excerpt: the full text is on the organization's page. */
    descriptionCut?: boolean;
    /** Excerpts of the group's versions for each UI language, only those written (decision #85). */
    descriptions?: Partial<
        Record<DescriptionLocale, { text: string; cut?: boolean }>
    >;
    /** Set by localizedListing when `description` is the group's version for the page's language. */
    descriptionLang?: DescriptionLocale;
    location: {
        label: string;
        country: CountryCode;
        lat: number;
        lng: number;
        /** The GeoNames id of its city (the sitemap links the city's search). Missing in old tests and stories. */
        placeId?: string;
    };
    reach: ReachScope;
    /** How far a local group reaches. Missing on entries cached before 2026-11-26. */
    radiusMiles?: number;
    foundedYear?: number;
    languages: OrgLanguage[];
    memberCount: number;
    /** Public links, shown when a result is expanded. */
    website?: string;
    socials: SocialLink[];
    /** Added by a super user and not claimed yet. */
    unclaimed?: boolean;
    /** The logo's small link. */
    photo?: string;
    /** When it last changed, epoch ms. */
    updatedAt?: number;
}

export interface DirectoryFilters {
    /** Local groups based this far from the visitor's city. */
    radiusMiles: RadiusMiles;
    /** Any of these; empty means all. */
    focusAreas: FocusArea[];
    /** Any of these; empty means all. */
    languages: OrgLanguage[];
    /** Which kinds of groups to show; never empty (none chosen means all). */
    reach: ReachScope[];
}

export interface DirectorySearch extends DirectoryFilters {
    /** The visitor's city, if chosen. */
    country: CountryCode;
    placeId?: string;
}

export const DEFAULT_RADIUS_MILES: RadiusMiles = 25;
/** No filters: the default distance and every kind of group. */
export const DEFAULT_FILTERS: DirectoryFilters = {
    radiusMiles: DEFAULT_RADIUS_MILES,
    focusAreas: [],
    languages: [],
    reach: [...REACH_SCOPES],
};
/**
 * Where /find/organizations starts for visitors who are signed out or have no city on
 * their profile: San Francisco (GeoNames 5391959). Plain /find/organizations redirects to
 * its path, and so does the homepage search when no city is chosen. Change it here only
 * (a test checks the slug matches the place). Decision #52.
 */
export const DEFAULT_PLACE = {
    country: 'US',
    placeId: '5391959',
    slug: 'us/ca/san-francisco',
} as const;
/** Local candidates are read once out to this distance, then narrowed by the radius filter. */
export const MAX_RADIUS_MILES: RadiusMiles = 100;
const KM_PER_MILE = 1.609344;

type Params = Record<string, string | string[] | undefined>;
const all = (value: string | string[] | undefined) =>
    value === undefined ? [] : Array.isArray(value) ? value : [value];
const first = (value: string | string[] | undefined) => all(value)[0];
const known = <T extends string>(values: readonly T[], input: string[]) =>
    values.filter((value) => input.includes(value));

/**
 * The search in a /find/organizations URL's parameters. The city is normally in the path
 * (/find/organizations/us/ca/oakland); `country` and `placeId` are read for older links
 * and the filter form without JavaScript, which the page redirects to the
 * path. Lenient: unknown or malformed values are dropped
 * (it's a URL anyone can edit), never an error.
 */
export function parseDirectorySearch(params: Params): DirectorySearch {
    const country = first(params.country);
    const placeId = first(params.placeId);
    const radius = Number(first(params.radius));
    const reach = known(REACH_SCOPES, all(params.reach));
    return {
        country: isSupportedCountry(country) ? country : 'US',
        placeId: placeId && /^\d{1,12}$/.test(placeId) ? placeId : undefined,
        radiusMiles: (RADIUS_MILES as readonly number[]).includes(radius)
            ? (radius as RadiusMiles)
            : DEFAULT_RADIUS_MILES,
        focusAreas: known(OFFERED_FOCUS_AREAS, all(params.focusAreas)),
        languages: known(ORG_LANGUAGES, all(params.languages)),
        reach: reach.length > 0 ? reach : [...REACH_SCOPES],
    };
}

/**
 * The filters as URL parameters, leaving out defaults so links stay short.
 * The city isn't one: it's in the path (directoryHref).
 */
export function directoryFilterParams(filters: DirectoryFilters) {
    const params = new URLSearchParams();
    if (filters.radiusMiles !== DEFAULT_RADIUS_MILES)
        params.set('radius', String(filters.radiusMiles));
    for (const area of filters.focusAreas) params.append('focusAreas', area);
    for (const language of filters.languages)
        params.append('languages', language);
    if (filters.reach.length < REACH_SCOPES.length)
        for (const scope of filters.reach) params.append('reach', scope);
    return params;
}

/**
 * A /find/organizations link: the city as a readable path ("us/ca/oakland", from
 * places/slug.ts), then the filters, e.g. /find/organizations/us/ca/oakland?radius=10.
 * No city: plain /find/organizations (the visitor's own city or the default one).
 * Decision #49.
 */
export function directoryHref(
    filters: DirectoryFilters,
    placeSlug?: string
): string {
    const start = findPath('organizations');
    const path = placeSlug ? `${start}/${placeSlug}` : start;
    const query = directoryFilterParams(filters).toString();
    return query ? `${path}?${query}` : path;
}

/**
 * A search for one focus area (the homepage's focus area section). No city:
 * /find/organizations sends it on to the visitor's starting city with the
 * filter kept, so the homepage stays static.
 */
export const focusAreaHref = (area: FocusArea, placeSlug?: string) =>
    directoryHref({ ...DEFAULT_FILTERS, focusAreas: [area] }, placeSlug);

/**
 * The homepage search's link: /find/organizations from the chosen city, or from
 * `startingSlug` (the profile's city or DEFAULT_PLACE) when none is chosen,
 * with the default filters. A city without a known path uses
 * ?country=&placeId=, which /find/organizations redirects to the path.
 */
export function homeSearchHref({
    place,
    startingSlug,
}: {
    place?: { country: CountryCode; id: string; slug?: string } | null;
    startingSlug: string;
}): string {
    const filters = DEFAULT_FILTERS;
    if (!place) return directoryHref(filters, startingSlug);
    if (place.slug) return directoryHref(filters, place.slug);
    const query = new URLSearchParams({
        country: place.country,
        placeId: place.id,
    });
    for (const [key, value] of directoryFilterParams(filters))
        query.append(key, value);
    return `${findPath('organizations')}?${query}`;
}

/**
 * How many filters narrow the search, beyond the city: a non-default
 * distance, fewer than all kinds of groups, and each focus area and language.
 * Shown on the mobile "Filters" button.
 */
export function activeFilterCount(search: DirectoryFilters): number {
    return (
        (search.radiusMiles !== DEFAULT_RADIUS_MILES ? 1 : 0) +
        (search.reach.length < REACH_SCOPES.length ? 1 : 0) +
        search.focusAreas.length +
        search.languages.length
    );
}

export interface DirectoryResult {
    org: DirectoryOrganization;
    /** From the visitor's city to the group's, rounded to whole miles. */
    distanceMiles: number;
}

export interface DirectoryResults {
    local: DirectoryResult[];
    national: DirectoryResult[];
    international: DirectoryResult[];
}

export const distanceMiles = (
    from: { lat: number; lng: number },
    to: { lat: number; lng: number }
) => distanceBetween([from.lat, from.lng], [to.lat, to.lng]) / KM_PER_MILE;

/**
 * Narrows candidate organizations for a visitor at `origin`:
 * - local groups based within the radius (distance only: a group's own
 *   service radius isn't checked, decided 2026-11-23), closest first;
 * - nationwide groups in the visitor's country, and international groups,
 *   biggest first.
 * Focus areas and languages match if the group has any of the chosen ones.
 */
export function filterDirectory(
    candidates: DirectoryOrganization[],
    origin: { country: CountryCode; lat: number; lng: number },
    filters: DirectoryFilters
): DirectoryResults {
    const results: DirectoryResults = {
        local: [],
        national: [],
        international: [],
    };
    const seen = new Set<string>();
    for (const org of candidates) {
        if (seen.has(org.id)) continue;
        seen.add(org.id);
        if (!filters.reach.includes(org.reach)) continue;
        if (
            filters.focusAreas.length > 0 &&
            !org.focusAreas.some((area) => filters.focusAreas.includes(area))
        )
            continue;
        if (
            filters.languages.length > 0 &&
            !org.languages.some((language) =>
                filters.languages.includes(language)
            )
        )
            continue;
        const distance = distanceMiles(origin, org.location);
        if (org.reach === 'local' && distance > filters.radiusMiles) continue;
        if (org.reach === 'national' && org.location.country !== origin.country)
            continue;
        results[org.reach].push({ org, distanceMiles: Math.round(distance) });
    }
    const byDistance = (a: DirectoryResult, b: DirectoryResult) =>
        a.distanceMiles - b.distanceMiles ||
        a.org.name.localeCompare(b.org.name);
    const bySize = (a: DirectoryResult, b: DirectoryResult) =>
        b.org.memberCount - a.org.memberCount ||
        a.org.name.localeCompare(b.org.name);
    results.local.sort(byDistance);
    results.national.sort(bySize);
    results.international.sort(bySize);
    return results;
}

/** How far "nearby organizations" on an organization's page looks, and how many it shows. */
export const NEARBY_RADIUS_MILES: RadiusMiles = 50;
export const NEARBY_LIMIT = 4;

/**
 * Other local organizations within NEARBY_RADIUS_MILES of an organization's
 * city, closest first, at most NEARBY_LIMIT. Leaves out the organization
 * itself. Candidates are already listed and active (getDirectoryLocal).
 */
export function nearbyOrganizations(
    candidates: DirectoryOrganization[],
    origin: { id: string; country: CountryCode; lat: number; lng: number }
): DirectoryResult[] {
    return filterDirectory(
        candidates.filter((org) => org.id !== origin.id),
        origin,
        {
            radiusMiles: NEARBY_RADIUS_MILES,
            focusAreas: [],
            languages: [],
            reach: ['local'],
        }
    ).local.slice(0, NEARBY_LIMIT);
}

// --- The directory snapshot (decision #84): every listed, active organization
// as one small entry, kept in a few `meta/directory-N` documents so a list,
// the nearby groups and the sitemap cost a handful of reads instead of a scan
// of the whole collection. Pure helpers here; reads and writes in
// ./directory-store.ts.

/** Cards cut the description at four lines, so the snapshot keeps this much of it. The full text is on the organization's page. */
export const DESCRIPTION_EXCERPT_CHARS = 300;

/** A snapshot document is never written past this many bytes (Firestore's limit is 1 MiB). */
export const SHARD_BYTE_LIMIT = 900_000;

/** The description cut at a word to at most `max` characters, with an ellipsis when cut. */
export function descriptionExcerpt(
    text: string,
    max: number = DESCRIPTION_EXCERPT_CHARS
): string {
    const clean = text.trim();
    if (clean.length <= max) return clean;
    const cut = clean.slice(0, max - 1);
    const space = cut.lastIndexOf(' ');
    return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The snapshot's excerpts of the group's versions for each UI language, or undefined when it wrote none. */
function localizedExcerpts(
    value: unknown
): DirectoryOrganization['descriptions'] {
    const written = localizedDescriptionsOf(value);
    const out: NonNullable<DirectoryOrganization['descriptions']> = {};
    for (const locale of DESCRIPTION_LOCALES) {
        const text = written[locale];
        if (!text) continue;
        const excerpt = descriptionExcerpt(text);
        out[locale] =
            excerpt === text ? { text } : { text: excerpt, cut: true };
    }
    return Object.keys(out).length ? out : undefined;
}

/**
 * A directory entry as a visitor reading the site in `locale` sees it: the
 * group's version for that language when it wrote one, its main description
 * otherwise. The other versions are left out.
 */
export function localizedListing(
    org: DirectoryOrganization,
    locale: string
): DirectoryOrganization {
    const { descriptions, ...rest } = org;
    const version = descriptions?.[locale as DescriptionLocale];
    if (!version) return rest;
    const listing: DirectoryOrganization = {
        ...rest,
        description: version.text,
        descriptionLang: locale as DescriptionLocale,
    };
    if (version.cut) listing.descriptionCut = true;
    else delete listing.descriptionCut;
    return listing;
}

/** The serialized size of one snapshot document's entries, in bytes (UTF-8). */
export const shardBytes = (orgs: Record<string, DirectoryOrganization>) =>
    new TextEncoder().encode(JSON.stringify(orgs)).length;

/** Whether any shard is too big to store. */
export const anyShardOversized = (
    shards: Record<string, DirectoryOrganization>[],
    limit: number = SHARD_BYTE_LIMIT
) => shards.some((orgs) => shardBytes(orgs) > limit);

/** How many `meta/directory-N` documents the snapshot is split into (1 MiB limit each). */
export const DIRECTORY_SHARDS = 4;

/** Which snapshot document holds this organization. Stable: it is only a hash of the id. */
export function directoryShardOf(orgId: string): number {
    let sum = 0;
    for (const char of orgId) sum = (sum * 31 + char.charCodeAt(0)) >>> 0;
    return sum % DIRECTORY_SHARDS;
}

/**
 * An organization document as its directory entry, or null when it isn't
 * listed (archived, or not visibility "listed"). Plain data only, so it can
 * be stored and cached.
 */
export function toDirectoryOrganization(
    id: string,
    data: Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
): DirectoryOrganization | null {
    if (data.status !== 'active' || data.visibility !== 'listed') return null;
    if (!data.handle || !data.location) return null;
    const updatedAt =
        typeof data.updatedAt?.toMillis === 'function'
            ? (data.updatedAt.toMillis() as number)
            : undefined;
    const photo = photoOf(data.photo);
    const descriptions = localizedExcerpts(data.descriptions);
    return {
        id,
        name: data.name,
        handle: data.handle,
        focusAreas: data.focusAreas ?? [],
        description: descriptionExcerpt(data.description ?? ''),
        ...(descriptionExcerpt(data.description ?? '') !==
        (data.description ?? '').trim()
            ? { descriptionCut: true }
            : {}),
        ...(descriptions ? { descriptions } : {}),
        location: {
            label: data.location.label,
            country: data.location.country,
            lat: data.location.lat,
            lng: data.location.lng,
            ...(data.location.placeId
                ? { placeId: String(data.location.placeId) }
                : {}),
        },
        reach: data.reach?.scope ?? 'local',
        ...(data.reach?.scope === 'local' && data.reach.radiusMiles
            ? { radiusMiles: data.reach.radiusMiles }
            : {}),
        ...(data.foundedYear ? { foundedYear: data.foundedYear } : {}),
        languages: data.languages ?? [],
        memberCount: data.memberCount ?? 0,
        ...(data.website ? { website: data.website } : {}),
        socials: socialLinksOf(data.socials),
        unclaimed: data.claimStatus === 'unclaimed',
        ...(photo ? { photo: photo.small } : {}),
        ...(updatedAt ? { updatedAt } : {}),
    };
}

/** Entries grouped into the snapshot's documents (every shard present, maybe empty). */
export function splitIntoShards(
    entries: DirectoryOrganization[]
): Record<string, DirectoryOrganization>[] {
    const shards: Record<string, DirectoryOrganization>[] = Array.from(
        { length: DIRECTORY_SHARDS },
        () => ({})
    );
    for (const entry of entries)
        shards[directoryShardOf(entry.id)][entry.id] = entry;
    return shards;
}

/** The snapshot's documents back into one list, in a steady order. */
export function joinShards(
    shards: Record<string, DirectoryOrganization>[]
): DirectoryOrganization[] {
    return shards
        .flatMap((shard) => Object.values(shard))
        .sort((a, b) => a.handle.localeCompare(b.handle));
}

/** Local groups within MAX_RADIUS_MILES of a point (what /find, the dashboard and nearby read). */
export function localWithin(
    all: DirectoryOrganization[],
    origin: { lat: number; lng: number },
    miles: number = MAX_RADIUS_MILES
): DirectoryOrganization[] {
    return all.filter(
        (org) =>
            org.reach === 'local' &&
            distanceMiles(origin, org.location) <= miles
    );
}

/** Nationwide groups based in a country. */
export const nationalIn = (
    all: DirectoryOrganization[],
    country: CountryCode
) =>
    all.filter(
        (org) => org.reach === 'national' && org.location.country === country
    );

/** International groups. */
export const international = (all: DirectoryOrganization[]) =>
    all.filter((org) => org.reach === 'international');

/** What the sitemap needs of a listed group. */
export interface SitemapOrganization {
    handle: string;
    country: string;
    placeId: string;
    reach: ReachScope;
    updatedAt?: number;
    /** The page's languages that search engines should list (decision #86). */
    locales: DescriptionLocale[];
}

export const sitemapEntries = (
    all: DirectoryOrganization[]
): SitemapOrganization[] =>
    all.map((org) => ({
        handle: org.handle,
        country: org.location.country ?? '',
        placeId: org.location.placeId ?? '',
        reach: org.reach,
        locales: searchableLocales(org.descriptions),
        ...(org.updatedAt ? { updatedAt: org.updatedAt } : {}),
    }));
