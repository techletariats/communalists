import 'server-only';

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { ImageResponse } from 'next/og';
import sharp from 'sharp';

import shareImage from '@/assets/share-image.jpg';
import { getAdminBucket } from '@/lib/firebase/admin';
import { initials } from '@/lib/initials';
import { photoPath, type Photo, type PhotoKind } from '@/lib/photos';
import {
    fontFilesFor,
    parseFontsourceCss,
    type FontFile,
} from '@/lib/share-cards/fonts';
import { firstSentence, SHARE_CARD_SIZE } from '@/lib/share-cards';
import { getSiteUrl } from '@/lib/site';

// Draws a share card (decision #72): the photo or initials, a name and one
// line under it, and "Communalists". Fonts come from the bundled @fontsource
// packages, never a font service, so a name's characters stay on our server
// (next.config.ts traces the files into the function).

const FONT_ROOT = path.join(process.cwd(), 'node_modules', '@fontsource');
/** Latin, Vietnamese and others first, then Simplified Chinese. */
const FONT_PACKAGES = ['noto-sans', 'noto-sans-sc'];

let fontIndex: Promise<{ pkg: string; font: FontFile }[]> | null = null;
const fontData = new Map<string, Promise<Buffer>>();

/** Every font file with its ranges, read once per server instance. */
function loadFontIndex() {
    fontIndex ??= Promise.all(
        FONT_PACKAGES.map(async (pkg) => {
            const css = await readFile(
                path.join(FONT_ROOT, pkg, '600.css'),
                'utf8'
            );
            return parseFontsourceCss(css).map((font) => ({ pkg, font }));
        })
    ).then((lists) => lists.flat());
    return fontIndex;
}

/** The fonts needed to draw `text`, each a separate family, in fallback order. */
async function fontsFor(text: string) {
    const index = await loadFontIndex();
    const files = fontFilesFor(
        text,
        index.map(({ font }) => font)
    );
    return Promise.all(
        files.map(async (file) => {
            const { pkg } = index.find(({ font }) => font.file === file)!;
            if (!fontData.has(file))
                fontData.set(
                    file,
                    readFile(path.join(FONT_ROOT, pkg, 'files', file))
                );
            return {
                name: file,
                data: await fontData.get(file)!,
                weight: 600 as const,
                style: 'normal' as const,
            };
        })
    );
}

/**
 * The photo as a PNG data URL, read from Storage directly (not through its
 * link). The drawing library can't read WebP.
 */
export async function photoForCard(
    kind: PhotoKind,
    ownerId: string,
    photo: Photo
): Promise<string> {
    const [webp] = await getAdminBucket()
        .file(photoPath(kind, ownerId, photo.id, 'large'))
        .download();
    const png = await sharp(webp).resize(320, 320).png().toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
}

/**
 * Apps cache a card for an hour and the CDN for a day, then serve it stale
 * for a week while a new one renders: a changed card gets a new link (`?v=`),
 * so the old one never needs to be fresher than that (decision #84).
 */
const HEADERS = {
    'Cache-Control':
        'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
};

/** An unknown or malformed address: remembered for 5 minutes, so crawlers guessing handles don't each reach the database. */
export const notFoundCard = () =>
    new Response(null, {
        status: 404,
        headers: { 'Cache-Control': 'public, max-age=300, s-maxage=300' },
    });

export async function shareCard({
    name,
    detail,
    photo,
    shape,
}: {
    name: string;
    /** The line under the name: @username, or a city. */
    detail: string;
    /** A PNG data URL, or none for initials. */
    photo?: string;
    shape: 'round' | 'square';
}) {
    const cleanName = name.normalize('NFC');
    const cleanDetail = detail.normalize('NFC');
    const letters = initials(cleanName);
    const fonts = await fontsFor(
        `${cleanName}${cleanDetail}${letters}Communalists`
    );
    const radius = shape === 'round' ? 160 : 70;
    return new ImageResponse(
        <div
            style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                padding: 80,
                // The site's dark theme (globals.css .dark): background,
                // foreground, muted and muted-foreground.
                background: '#0a0a0a',
                color: '#fafafa',
                fontFamily: fonts.map((f) => f.name).join(', '),
            }}
        >
            <div
                style={{
                    display: 'flex',
                    flexGrow: 1,
                    alignItems: 'center',
                    gap: 56,
                }}
            >
                {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- drawn into a PNG, not a page
                    <img
                        src={photo}
                        width={320}
                        height={320}
                        alt=""
                        style={{ borderRadius: radius, flexShrink: 0 }}
                    />
                ) : (
                    <div
                        style={{
                            width: 320,
                            height: 320,
                            borderRadius: radius,
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: '#262626',
                            fontSize: 120,
                        }}
                    >
                        {letters}
                    </div>
                )}
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 16,
                        maxWidth: 664,
                    }}
                >
                    <div
                        style={{
                            fontSize: cleanName.length > 28 ? 56 : 72,
                            lineHeight: 1.1,
                        }}
                    >
                        {cleanName}
                    </div>
                    <div style={{ fontSize: 40, color: '#a1a1a1' }}>
                        {cleanDetail}
                    </div>
                </div>
            </div>
            <div
                style={{
                    display: 'flex',
                    justifyContent: 'flex-end',
                    fontSize: 36,
                }}
            >
                Communalists
            </div>
        </div>,
        { ...SHARE_CARD_SIZE, fonts, headers: HEADERS }
    );
}

/**
 * When a card can't be drawn (Firebase or the fonts failed), the site's
 * share image instead, so a preview still shows something. Not cached.
 */
export function fallbackCard(error: unknown) {
    console.error('[share-cards] card failed', (error as Error).message);
    return Response.redirect(`${getSiteUrl()}${shareImage.src}`, 302);
}

/** One sample flyer on the graphics card, in a colour set from src/lib/graphics. */
interface SampleFlyer {
    title: string;
    tagline: string;
    background: string;
    text: string;
    accent: string;
    onAccent: string;
    /** `band`: the title on an accent band (Stripe); else big words (Big words). */
    style: 'band' | 'bold' | 'block';
}

const FLYER = { width: 200, height: 260, pad: 16 };

function Flyer({ flyer }: { flyer: SampleFlyer }) {
    const title = flyer.title.toLocaleUpperCase();
    const titleSize = title.length > 9 ? 34 : 40;
    const text = (content: string, style: Record<string, string | number>) => (
        <div
            style={{
                display: 'flex',
                flexShrink: 0,
                width: '100%',
                padding: `0 ${FLYER.pad}px`,
                ...style,
            }}
        >
            {content}
        </div>
    );
    const tagline = (color: string) =>
        text(flyer.tagline, { fontSize: 13, lineHeight: 1.25, color });
    const big = (color: string) =>
        text(title, { fontSize: titleSize, lineHeight: 1.05, color });
    return (
        <div
            style={{
                display: 'flex',
                flexDirection: 'column',
                flexShrink: 0,
                width: FLYER.width,
                height: FLYER.height,
                background: flyer.background,
                boxShadow: '0 12px 30px rgba(0,0,0,0.45)',
                overflow: 'hidden',
            }}
        >
            {flyer.style === 'block' ? (
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'flex-end',
                        flexShrink: 0,
                        gap: 8,
                        height: 140,
                        paddingBottom: FLYER.pad,
                        background: flyer.accent,
                    }}
                >
                    {tagline(flyer.onAccent)}
                    {big(flyer.onAccent)}
                </div>
            ) : (
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        flexShrink: 0,
                        gap: 10,
                        paddingTop: FLYER.pad + 4,
                    }}
                >
                    {tagline(flyer.accent)}
                    {flyer.style === 'band' ? (
                        <div
                            style={{
                                display: 'flex',
                                flexShrink: 0,
                                padding: '12px 0',
                                background: flyer.accent,
                            }}
                        >
                            {big(flyer.onAccent)}
                        </div>
                    ) : (
                        big(flyer.text)
                    )}
                </div>
            )}
            <div style={{ display: 'flex', flexGrow: 1 }} />
            <Lines color={flyer.text} />
        </div>
    );
}

/** Bars standing in for the date, place and details. */
function Lines({ color }: { color: string }) {
    return (
        <div
            style={{
                display: 'flex',
                flexDirection: 'column',
                flexShrink: 0,
                gap: 8,
                padding: FLYER.pad,
            }}
        >
            {[130, 100, 150].map((width) => (
                <div
                    key={width}
                    style={{
                        display: 'flex',
                        width,
                        height: 10,
                        borderRadius: 5,
                        background: color,
                        opacity: 0.55,
                    }}
                />
            ))}
        </div>
    );
}

/**
 * The link preview for /graphics (decision #75): the page's headline and
 * three sample flyers, with words in the page's language.
 */
export async function graphicsCard({
    headline,
    subtitle,
    flyers,
}: {
    headline: string;
    subtitle: string;
    flyers: SampleFlyer[];
}) {
    const words = [
        headline,
        subtitle,
        'Communalists',
        ...flyers.flatMap((f) => [f.title.toLocaleUpperCase(), f.tagline]),
    ].join('');
    const fonts = await fontsFor(words.normalize('NFC'));
    return new ImageResponse(
        <div
            style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                padding: 64,
                gap: 48,
                background: '#0a0a0a',
                color: '#fafafa',
                fontFamily: fonts.map((f) => f.name).join(', '),
            }}
        >
            <div
                style={{
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    width: 360,
                    flexShrink: 0,
                }}
            >
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 20,
                    }}
                >
                    <div style={{ fontSize: 64, lineHeight: 1.05 }}>
                        {headline}
                    </div>
                    <div
                        style={{
                            fontSize: 30,
                            color: '#a1a1a1',
                            lineHeight: 1.3,
                        }}
                    >
                        {subtitle}
                    </div>
                </div>
                <div style={{ fontSize: 36 }}>Communalists</div>
            </div>
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 16,
                    flexGrow: 1,
                }}
            >
                {flyers.map((flyer, i) => (
                    <div
                        key={i}
                        style={{
                            display: 'flex',
                            transform: `rotate(${[-4, 2, -1][i] ?? 0}deg)`,
                            marginTop: [40, -30, 20][i] ?? 0,
                        }}
                    >
                        <Flyer flyer={flyer} />
                    </div>
                ))}
            </div>
        </div>,
        { ...SHARE_CARD_SIZE, fonts, headers: HEADERS }
    );
}

/** The homepage photo, cropped to the card's right side, read once per server instance. */
let sitePhoto: Promise<string> | null = null;

function loadSitePhoto() {
    sitePhoto ??= readFile(
        path.join(process.cwd(), 'src', 'assets', 'share-image.jpg')
    )
        .then((jpg) =>
            sharp(jpg)
                .resize(SITE_PHOTO.width, SITE_PHOTO.height, {
                    fit: 'cover',
                    position: 'centre',
                })
                .jpeg({ quality: 85 })
                .toBuffer()
        )
        .then((jpg) => `data:image/jpeg;base64,${jpg.toString('base64')}`);
    return sitePhoto;
}

const SITE_PHOTO = { width: 440, height: 502 };

/**
 * The site's own link preview (decision #81): the homepage headline and
 * subtitle in the page's language, the homepage photo, and the address, in
 * the dark-theme colours the other cards use.
 */
export async function siteCard({
    headline,
    subtitle,
}: {
    headline: string;
    subtitle: string;
}) {
    const address = 'communalists.com';
    // Only the subtitle's first sentence fits under a three-line headline;
    // the whole paragraph pushed the name and address into the headline.
    const lead = firstSentence(subtitle.normalize('NFC'));
    const fonts = await fontsFor(
        `${headline}${lead}Communalists${address}`.normalize('NFC')
    );
    const photo = await loadSitePhoto();
    return new ImageResponse(
        <div
            style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                padding: 64,
                gap: 56,
                background: '#0a0a0a',
                color: '#fafafa',
                fontFamily: fonts.map((f) => f.name).join(', '),
            }}
        >
            <div
                style={{
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 32,
                    flexGrow: 1,
                    flexBasis: 0,
                }}
            >
                <div style={{ fontSize: 34 }}>Communalists</div>
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 24,
                    }}
                >
                    <div
                        style={{
                            fontSize: headline.length > 40 ? 54 : 64,
                            lineHeight: 1.06,
                        }}
                    >
                        {headline.normalize('NFC')}
                    </div>
                    <div
                        style={{
                            fontSize: 28,
                            lineHeight: 1.35,
                            color: '#a1a1a1',
                        }}
                    >
                        {lead}
                    </div>
                </div>
                <div style={{ fontSize: 26, color: '#a1a1a1' }}>{address}</div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- drawn into a PNG, not a page */}
            <img
                src={photo}
                width={SITE_PHOTO.width}
                height={SITE_PHOTO.height}
                alt=""
                style={{ borderRadius: 24, flexShrink: 0 }}
            />
        </div>,
        { ...SHARE_CARD_SIZE, fonts, headers: HEADERS }
    );
}
