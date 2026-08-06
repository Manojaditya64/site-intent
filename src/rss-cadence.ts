export interface RssFeedItem {
    url: string | null;
    title: string | null;
    description: string | null;
    published_at: string | null;
}

export interface RssCadenceResult {
    feed_url: string;
    last_post_date: string | null;
    posts_last_90d: number;
    recent_items: RssFeedItem[];
}

/** Map feed URL to likely blog index (e.g. blog.acme.com/feed → blog.acme.com/). */
export function deriveBlogIndexFromFeedUrl(feedUrl: string): string | null {
    try {
        const u = new URL(feedUrl);
        const path = u.pathname
            .replace(/\/+(feed|rss|atom|feeds?)(\.xml)?\/?$/i, '')
            .replace(/\/$/, '');
        if (!path || path === '/') return `${u.origin}/`;
        return `${u.origin}${path}`;
    } catch {
        return null;
    }
}

export function findFeedUrlFromHtml(html: string, baseUrl: string): string | null {
    const matches = html.matchAll(/<link[^>]+rel=["']alternate["'][^>]*>/gi);
    for (const match of matches) {
        const tag = match[0];
        if (!/application\/(?:rss|atom)\+xml/i.test(tag)) continue;
        const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
        if (!href) continue;
        try {
            return new URL(href, baseUrl).toString();
        } catch {
            continue;
        }
    }
    const simple = html.match(/href=["']([^"']+\.(?:rss|xml|atom))["']/i);
    if (simple) {
        try {
            return new URL(simple[1], baseUrl).toString();
        } catch {
            return null;
        }
    }
    return null;
}

function parseDate(raw: string | undefined): string | null {
    if (!raw) return null;
    const ts = Date.parse(raw.trim());
    if (Number.isNaN(ts)) return null;
    return new Date(ts).toISOString();
}

function decodeXmlEntities(text: string): string {
    return text
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&apos;/g, "'");
}

function stripHtml(text: string): string {
    return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractTag(block: string, tag: string): string | null {
    const cdata = new RegExp(`<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*</${tag}>`, 'i');
    const plain = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
    const m = block.match(cdata) || block.match(plain);
    if (!m?.[1]) return null;
    return decodeXmlEntities(m[1].trim());
}

function parseItemBlock(block: string): RssFeedItem | null {
    const link =
        extractTag(block, 'link') ||
        block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1]?.trim() ||
        null;
    const title = extractTag(block, 'title');
    const description =
        extractTag(block, 'description') ||
        extractTag(block, 'summary') ||
        extractTag(block, 'content:encoded');
    const pub =
        extractTag(block, 'pubDate') ||
        extractTag(block, 'published') ||
        extractTag(block, 'dc:date') ||
        extractTag(block, 'updated');
    const published_at = parseDate(pub || undefined);

    if (!link && !title && !published_at) return null;

    return {
        url: link,
        title: title ? title.slice(0, 500) : null,
        description: description ? stripHtml(description).slice(0, 500) : null,
        published_at,
    };
}

export function parseRssCadence(xml: string): RssCadenceResult | null {
    const itemBlocks = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
    const entryBlocks = xml.match(/<entry[\s\S]*?<\/entry>/gi) || [];
    const blocks = [...itemBlocks, ...entryBlocks];

    const items: RssFeedItem[] = [];
    for (const block of blocks) {
        const item = parseItemBlock(block);
        if (item) items.push(item);
    }

    const datedItems = items.filter((i) => i.published_at);
    datedItems.sort(
        (a, b) => Date.parse(b.published_at!) - Date.parse(a.published_at!),
    );
    const recent_items = (datedItems.length > 0 ? datedItems : items).slice(0, 4);

    const dates = datedItems.map((i) => i.published_at!);
    const now = Date.now();
    const ninetyDays = 90 * 24 * 60 * 60 * 1000;
    const posts_last_90d = dates.filter((d) => now - Date.parse(d) <= ninetyDays).length;

    if (dates.length > 0) {
        const sorted = [...dates].sort();
        return {
            feed_url: '',
            last_post_date: sorted[sorted.length - 1] || null,
            posts_last_90d,
            recent_items,
        };
    }

    // Items exist but none have parseable dates — do not trust channel lastBuildDate.
    if (items.length > 0) {
        return {
            feed_url: '',
            last_post_date: null,
            posts_last_90d: 0,
            recent_items,
        };
    }

    const channelDate = parseDate(
        xml.match(/<lastBuildDate>([^<]+)<\/lastBuildDate>/i)?.[1] ||
            xml.match(/<updated>([^<]+)<\/updated>/i)?.[1],
    );
    if (!channelDate) return null;

    return {
        feed_url: '',
        last_post_date: channelDate,
        posts_last_90d: 0,
        recent_items: [],
    };
}

export async function probeWordPressFeed(pageUrl: string): Promise<RssCadenceResult | null> {
    let origin: string;
    try {
        origin = new URL(pageUrl).origin;
    } catch {
        return null;
    }
    for (const path of ['/feed/', '/blog/feed/', '/?feed=rss2']) {
        const feedUrl = `${origin}${path}`;
        const parsed = await fetchRssCadence(feedUrl);
        if (parsed && (parsed.recent_items.length > 0 || parsed.last_post_date)) {
            return parsed;
        }
    }
    return null;
}

export async function fetchRssCadence(feedUrl: string): Promise<RssCadenceResult | null> {
    try {
        const res = await fetch(feedUrl, {
            headers: {
                'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            },
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return null;
        const xml = await res.text();
        const parsed = parseRssCadence(xml);
        if (!parsed) return null;
        return { ...parsed, feed_url: feedUrl };
    } catch {
        return null;
    }
}
