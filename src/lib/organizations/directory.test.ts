import { describe, expect, it } from 'vitest';

import {
    activeFilterCount,
    directoryFilterParams,
    directoryHref,
    filterDirectory,
    focusAreaHref,
    homeSearchHref,
    DIRECTORY_SHARDS,
    anyShardOversized,
    descriptionExcerpt,
    shardBytes,
    directoryShardOf,
    international,
    joinShards,
    localizedListing,
    localWithin,
    nationalIn,
    nearbyOrganizations,
    parseDirectorySearch,
    sitemapEntries,
    splitIntoShards,
    toDirectoryOrganization,
    type DirectoryFilters,
    type DirectoryOrganization,
} from './directory';

const sanJose = { country: 'US' as const, lat: 37.3394, lng: -121.895 };
const oakland = { lat: 37.8044, lng: -122.2712 }; // ~39 mi from San Jose
const santaClara = { lat: 37.3541, lng: -121.9552 }; // ~3 mi
const losAngeles = { lat: 34.0522, lng: -118.2437 }; // ~300 mi

const org = (
    id: string,
    overrides: Partial<DirectoryOrganization> & {
        at?: { lat: number; lng: number };
        country?: 'US';
    } = {}
): DirectoryOrganization => {
    const { at = santaClara, country = 'US', ...rest } = overrides;
    return {
        id,
        name: id,
        handle: id,
        focusAreas: ['food'],
        description: '',
        location: { label: id, country, ...at },
        reach: 'local',
        languages: ['en'],
        memberCount: 1,
        socials: [],
        ...rest,
    };
};

const filters = (
    overrides: Partial<DirectoryFilters> = {}
): DirectoryFilters => ({
    radiusMiles: 25,
    focusAreas: [],
    languages: [],
    reach: ['local', 'national', 'international'],
    ...overrides,
});

describe('filterDirectory', () => {
    it('keeps local groups within the radius, closest first', () => {
        const results = filterDirectory(
            [
                org('oakland', { at: oakland }),
                org('santa-clara'),
                org('here', { at: sanJose }),
            ],
            sanJose,
            filters({ radiusMiles: 50 })
        );
        expect(results.local.map((r) => r.org.id)).toEqual([
            'here',
            'santa-clara',
            'oakland',
        ]);
        expect(results.local[0].distanceMiles).toBe(0);
        expect(results.local[2].distanceMiles).toBeGreaterThan(30);

        const closer = filterDirectory(
            [org('oakland', { at: oakland }), org('santa-clara')],
            sanJose,
            filters({ radiusMiles: 25 })
        );
        expect(closer.local.map((r) => r.org.id)).toEqual(['santa-clara']);
    });

    it("measures distance only, not the group's own service radius", () => {
        // Based 39 mi away; its own area (stored on the org) isn't checked.
        const results = filterDirectory(
            [org('oakland', { at: oakland })],
            sanJose,
            filters({ radiusMiles: 50 })
        );
        expect(results.local).toHaveLength(1);
    });

    it('shows nationwide groups in the same country and international ones anywhere, biggest first', () => {
        const results = filterDirectory(
            [
                org('la', {
                    at: losAngeles,
                    reach: 'national',
                    memberCount: 3,
                }),
                org('big', {
                    at: losAngeles,
                    reach: 'national',
                    memberCount: 9,
                }),
                org('world', { at: losAngeles, reach: 'international' }),
                org('far-local', { at: losAngeles }),
            ],
            sanJose,
            filters()
        );
        expect(results.national.map((r) => r.org.id)).toEqual(['big', 'la']);
        expect(results.international.map((r) => r.org.id)).toEqual(['world']);
        expect(results.local).toEqual([]);
    });

    it('matches any chosen focus area and any chosen language', () => {
        const candidates = [
            org('food-en'),
            org('housing-vi', { focusAreas: ['housing'], languages: ['vi'] }),
            org('both', {
                focusAreas: ['food', 'legal'],
                languages: ['es', 'vi'],
            }),
        ];
        const ids = (f: DirectoryFilters) =>
            filterDirectory(candidates, sanJose, f).local.map((r) => r.org.id);
        expect(ids(filters({ focusAreas: ['legal', 'housing'] }))).toEqual([
            'both',
            'housing-vi',
        ]);
        expect(ids(filters({ languages: ['vi'] }))).toEqual([
            'both',
            'housing-vi',
        ]);
        expect(
            ids(filters({ focusAreas: ['food'], languages: ['vi'] }))
        ).toEqual(['both']);
    });

    it('leaves out kinds of groups not chosen, and duplicates', () => {
        const results = filterDirectory(
            [org('a'), org('a'), org('world', { reach: 'international' })],
            sanJose,
            filters({ reach: ['local'] })
        );
        expect(results.local).toHaveLength(1);
        expect(results.international).toEqual([]);
    });
});

describe('nearbyOrganizations', () => {
    const here = { id: 'self', ...sanJose };

    it('lists other local groups within 50 mi, closest first, leaving out itself', () => {
        const result = nearbyOrganizations(
            [
                org('oakland', { at: oakland }),
                org('self', { at: sanJose }),
                org('santa-clara', { at: santaClara }),
                org('la', { at: losAngeles }),
                org('national', { reach: 'national', at: santaClara }),
            ],
            here
        );
        expect(result.map((r) => r.org.id)).toEqual(['santa-clara', 'oakland']);
        expect(result[0].distanceMiles).toBe(3);
    });

    it('shows at most 4', () => {
        const many = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => org(id));
        expect(nearbyOrganizations(many, here)).toHaveLength(4);
    });

    it('is empty when nothing is near', () => {
        expect(
            nearbyOrganizations([org('la', { at: losAngeles })], here)
        ).toEqual([]);
    });
});

describe('parseDirectorySearch', () => {
    it('reads a search and drops anything unknown', () => {
        expect(
            parseDirectorySearch({
                country: 'US',
                placeId: '5392171',
                radius: '50',
                focusAreas: ['food', 'mutualAid'],
                languages: 'vi',
                reach: ['local', 'galactic'],
            })
        ).toEqual({
            country: 'US',
            placeId: '5392171',
            radiusMiles: 50,
            focusAreas: ['food'],
            languages: ['vi'],
            reach: ['local'],
        });
    });

    it('falls back to defaults', () => {
        expect(
            parseDirectorySearch({
                country: 'XX',
                placeId: '../x',
                radius: '7',
            })
        ).toEqual({
            country: 'US',
            placeId: undefined,
            radiusMiles: 25,
            focusAreas: [],
            languages: [],
            reach: ['local', 'national', 'international'],
        });
    });

    it('round-trips the filters through URL parameters, leaving out defaults', () => {
        const search = parseDirectorySearch({
            radius: '10',
            focusAreas: ['food', 'housing'],
            reach: ['local', 'national'],
        });
        const params = directoryFilterParams(search);
        expect(params.toString()).toBe(
            'radius=10&focusAreas=food&focusAreas=housing&reach=local&reach=national'
        );
        expect(
            parseDirectorySearch({
                ...Object.fromEntries(params),
                focusAreas: params.getAll('focusAreas'),
                reach: params.getAll('reach'),
            })
        ).toEqual(search);
        expect(directoryFilterParams(parseDirectorySearch({})).toString()).toBe(
            ''
        );
    });
});

describe('directoryHref', () => {
    it('puts the city in the path and the filters after it', () => {
        const filters = parseDirectorySearch({
            radius: '10',
            languages: ['es'],
        });
        expect(directoryHref(filters, 'us/ca/oakland')).toBe(
            '/find/organizations/us/ca/oakland?radius=10&languages=es'
        );
        expect(directoryHref(parseDirectorySearch({}), 'us/ca/oakland')).toBe(
            '/find/organizations/us/ca/oakland'
        );
    });

    it('is plain /find/organizations without a city', () => {
        expect(directoryHref(parseDirectorySearch({}))).toBe(
            '/find/organizations'
        );
        expect(directoryHref(parseDirectorySearch({ radius: '50' }))).toBe(
            '/find/organizations?radius=50'
        );
    });
});

describe('focusAreaHref', () => {
    it('searches one focus area, from the starting city unless one is given', () => {
        expect(focusAreaHref('clothing')).toBe(
            '/find/organizations?focusAreas=clothing'
        );
        expect(focusAreaHref('disasterRelief', 'us/ca/oakland')).toBe(
            '/find/organizations/us/ca/oakland?focusAreas=disasterRelief'
        );
    });

    it('round-trips through the search parser', () => {
        const query = focusAreaHref('food').split('?')[1];
        expect(
            parseDirectorySearch(Object.fromEntries(new URLSearchParams(query)))
                .focusAreas
        ).toEqual(['food']);
    });
});

describe('homeSearchHref', () => {
    const startingSlug = 'us/ca/san-francisco';

    it('starts from the starting city when nothing is chosen', () => {
        expect(homeSearchHref({ startingSlug })).toBe(
            '/find/organizations/us/ca/san-francisco'
        );
    });

    it('uses the chosen city', () => {
        expect(
            homeSearchHref({
                place: { country: 'US', id: '5378538', slug: 'us/ca/oakland' },
                startingSlug,
            })
        ).toBe('/find/organizations/us/ca/oakland');
    });

    it('falls back to placeId when the city has no path', () => {
        expect(
            homeSearchHref({
                place: { country: 'US', id: '5378538', slug: '' },
                startingSlug,
            })
        ).toBe('/find/organizations?country=US&placeId=5378538');
    });
});

describe('activeFilterCount', () => {
    it('is 0 for the defaults', () => {
        expect(activeFilterCount(parseDirectorySearch({}))).toBe(0);
    });

    it('counts distance, reach, and each focus area and language', () => {
        expect(
            activeFilterCount(
                parseDirectorySearch({
                    radius: '50',
                    reach: ['local'],
                    focusAreas: ['food', 'housing'],
                    languages: ['vi'],
                })
            )
        ).toBe(5);
    });
});

describe('the directory snapshot', () => {
    const stored = (overrides: Record<string, unknown> = {}) => ({
        name: 'Oakland Auto Club',
        handle: 'oakland-auto-club',
        status: 'active',
        visibility: 'listed',
        focusAreas: ['food'],
        description: 'Rides for neighbors.',
        location: {
            label: 'Oakland, CA',
            country: 'US',
            lat: 37.8,
            lng: -122.27,
            placeId: '5378538',
            geohash: '9q9p',
        },
        reach: { scope: 'local', radiusMiles: 10, radiusKm: 16 },
        languages: ['en'],
        memberCount: 12,
        // Not part of the listing:
        contactEmail: 'private@example.org',
        createdBy: 'uid-1',
        ...overrides,
    });

    it('keeps only what listings show, and nothing private', () => {
        const entry = toDirectoryOrganization('abc', stored());
        expect(entry).toMatchObject({
            id: 'abc',
            handle: 'oakland-auto-club',
            reach: 'local',
            radiusMiles: 10,
            memberCount: 12,
            unclaimed: false,
            location: { country: 'US', placeId: '5378538', lat: 37.8 },
        });
        expect(JSON.stringify(entry)).not.toContain('private@example.org');
        expect(JSON.stringify(entry)).not.toContain('geohash');
        expect(JSON.stringify(entry)).not.toContain('uid-1');
    });

    it('leaves out archived and unlisted groups', () => {
        expect(
            toDirectoryOrganization('a', stored({ status: 'archived' }))
        ).toBeNull();
        expect(
            toDirectoryOrganization('a', stored({ visibility: 'unlisted' }))
        ).toBeNull();
        expect(toDirectoryOrganization('a', stored({ handle: '' }))).toBeNull();
    });

    it('marks unclaimed groups, and reads a Timestamp as epoch ms', () => {
        const entry = toDirectoryOrganization(
            'a',
            stored({
                claimStatus: 'unclaimed',
                updatedAt: { toMillis: () => 1_700_000_000_000 },
            })
        );
        expect(entry?.unclaimed).toBe(true);
        expect(entry?.updatedAt).toBe(1_700_000_000_000);
    });

    it('keeps no undefined values (Firestore rejects them)', () => {
        const entry = toDirectoryOrganization('a', stored())!;
        expect(JSON.parse(JSON.stringify(entry))).toEqual(entry);
    });

    it('puts an organization in the same shard every time', () => {
        expect(directoryShardOf('seed-oakland')).toBe(
            directoryShardOf('seed-oakland')
        );
        const shards = new Set(
            Array.from({ length: 200 }, (_, i) => directoryShardOf(`id${i}`))
        );
        expect([...shards].sort()).toEqual(
            Array.from({ length: DIRECTORY_SHARDS }, (_, n) => n)
        );
    });

    it('splits into shards and joins back without losing or repeating anyone', () => {
        const all = Array.from({ length: 50 }, (_, i) =>
            org(`group-${i}`, { handle: `group-${String(i).padStart(2, '0')}` })
        );
        const shards = splitIntoShards(all);
        expect(shards).toHaveLength(DIRECTORY_SHARDS);
        const joined = joinShards(shards);
        expect(joined).toHaveLength(50);
        expect(new Set(joined.map((o) => o.id)).size).toBe(50);
        expect(joined.map((o) => o.handle)).toEqual(
            [...joined.map((o) => o.handle)].sort()
        );
    });

    it('filters local, national and international groups in memory', () => {
        const all = [
            org('near'),
            org('far', { at: losAngeles }),
            org('national-us', { reach: 'national' }),
            org('world', { reach: 'international' }),
        ];
        expect(localWithin(all, sanJose).map((o) => o.id)).toEqual(['near']);
        expect(localWithin(all, sanJose, 1000).map((o) => o.id)).toEqual([
            'near',
            'far',
        ]);
        expect(nationalIn(all, 'US').map((o) => o.id)).toEqual(['national-us']);
        expect(international(all).map((o) => o.id)).toEqual(['world']);
    });

    it('lists what the sitemap needs', () => {
        const entry = toDirectoryOrganization('a', stored())!;
        expect(sitemapEntries([entry])).toEqual([
            {
                handle: 'oakland-auto-club',
                country: 'US',
                placeId: '5378538',
                reach: 'local',
                locales: ['en'],
            },
        ]);
    });

    it('lists the languages the group wrote a description for', () => {
        const [entry] = sitemapEntries([
            org('a', { descriptions: { es: { text: 'Hola' } } }),
        ]);
        expect(entry.locales).toEqual(['en', 'es']);
    });
});

describe('snapshot size', () => {
    it('keeps a description to a short excerpt, cut at a word', () => {
        expect(descriptionExcerpt('Short.')).toBe('Short.');
        const long = 'word '.repeat(1000);
        const excerpt = descriptionExcerpt(long);
        expect(excerpt.length).toBeLessThanOrEqual(300);
        expect(excerpt.endsWith('…')).toBe(true);
        expect(excerpt).not.toContain('wor…');
    });

    it('stores an excerpt, never the 2,000-character bio', () => {
        const entry = toDirectoryOrganization('a', {
            name: 'A',
            handle: 'a',
            status: 'active',
            visibility: 'listed',
            description: 'z '.repeat(1000),
            location: { label: 'X', country: 'US', lat: 1, lng: 2 },
            reach: { scope: 'local' },
        });
        expect(entry!.description.length).toBeLessThanOrEqual(300);
        expect(entry!.descriptionCut).toBe(true);
        const short = toDirectoryOrganization('a', {
            name: 'A',
            handle: 'a',
            status: 'active',
            visibility: 'listed',
            description: 'Short.',
            location: { label: 'X', country: 'US', lat: 1, lng: 2 },
            reach: { scope: 'local' },
        });
        expect(short!.descriptionCut).toBeUndefined();
    });

    it("stores excerpts of the group's versions for each language", () => {
        const entry = toDirectoryOrganization('a', {
            name: 'A',
            handle: 'a',
            status: 'active',
            visibility: 'listed',
            description: 'Free car repair.',
            descriptions: { es: 'Reparación gratis.', vi: 'z '.repeat(1000) },
            location: { label: 'X', country: 'US', lat: 1, lng: 2 },
            reach: { scope: 'local' },
        })!;
        expect(entry.descriptions?.es).toEqual({ text: 'Reparación gratis.' });
        expect(entry.descriptions?.vi?.cut).toBe(true);
        expect(entry.descriptions?.vi?.text.length).toBeLessThanOrEqual(300);
        expect(entry.descriptions?.zh).toBeUndefined();
        const none = toDirectoryOrganization('b', {
            name: 'B',
            handle: 'b',
            status: 'active',
            visibility: 'listed',
            description: 'Short.',
            descriptions: { es: '  ' },
            location: { label: 'X', country: 'US', lat: 1, lng: 2 },
            reach: { scope: 'local' },
        })!;
        expect(none.descriptions).toBeUndefined();
    });
});

describe('localizedListing', () => {
    const entry = org('a', {
        description: 'z '.repeat(150).trim(),
        descriptionCut: true,
        descriptions: { es: { text: 'Reparación gratis.' } },
    });

    it("shows the group's version for the page's language", () => {
        const listing = localizedListing(entry, 'es');
        expect(listing.description).toBe('Reparación gratis.');
        expect(listing.descriptionLang).toBe('es');
        expect(listing.descriptionCut).toBeUndefined();
        expect(listing.descriptions).toBeUndefined();
    });

    it('keeps the main description when there is no version', () => {
        const listing = localizedListing(entry, 'vi');
        expect(listing.description).toBe(entry.description);
        expect(listing.descriptionCut).toBe(true);
        expect(listing.descriptionLang).toBeUndefined();
        expect(listing.descriptions).toBeUndefined();
    });
});

describe('snapshot shards', () => {
    it('flags a shard past the byte limit', () => {
        const small = splitIntoShards([org('a')]);
        expect(anyShardOversized(small)).toBe(false);
        expect(
            anyShardOversized(
                small,
                shardBytes(small[directoryShardOf('a')]) - 1
            )
        ).toBe(true);
    });
});
