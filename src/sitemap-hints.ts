import {
    deriveBlogIndexFromPostUrls,
    isBlogContentPath,
    isBlogIndexPath,
    isBlogPostPath,
    isBlogSitemapLoc,
} from './blog-paths.js';
import { isRootBlogPostCandidate } from './blog-posts.js';
import { DEFAULT_HTTP_USER_AGENT } from './http-user-agent.js';

export interface SitemapHints {
    last_blog_mod: string | null;
    blog_urls_found: number;
    blog_index_url: string | null;
    child_sitemaps_fetched: number;
    sample_post_urls: string[];
}

const CHILD_SITEMAP_RE = /blog|post|article|news|content/i;
const MAX_CHILD_SITEMAPS = 3;

function parseDate(raw: string | undefined): string | null {
    if (!raw) return null;
    const ts = Date.parse(raw.trim());
    if (Number.isNaN(ts)) return null;
    return new Date(ts).toISOString();
}

function extractLocBlocks(xml: string): Array<{ loc: string; lastmod: string | null }> {
    const out: Array<{ loc: string; lastmod: string | null }> = [];
    const blocks = xml.match(/<url>[\s\S]*?<\/url>/gi) || [];
    for (const block of blocks) {
        const loc = block.match(/<loc>([^<]+)<\/loc>/i)?.[1]?.trim();
        if (!loc) continue;
        const lastmod = parseDate(block.match(/<lastmod>([^<]+)<\/lastmod>/i)?.[1]);
        out.push({ loc, lastmod });
    }
    return out;
}

function extractChildSitemapLocs(xml: string, baseUrl: string): string[] {
    const locs: string[] = [];
    const blocks = xml.match(/<sitemap>[\s\S]*?<\/sitemap>/gi) || [];
    for (const block of blocks) {
        const loc = block.match(/<loc>([^<]+)<\/loc>/i)?.[1]?.trim();
        if (!loc) continue;
        if (CHILD_SITEMAP_RE.test(loc)) locs.push(resolveLoc(loc, baseUrl));
    }
    return [...new Set(locs)].slice(0, MAX_CHILD_SITEMAPS);
}

function resolveLoc(loc: string, baseUrl: string): string {
    try {
        return new URL(loc, baseUrl).toString();
    } catch {
        return loc;
    }
}

export async function fetchChildSitemapXml(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const res = await fetch(url, {
            signal: controller.signal,
            headers: {
                Accept: 'application/xml,text/xml,*/*',
                'User-Agent': DEFAULT_HTTP_USER_AGENT,
            },
            redirect: 'follow',
        });
        if (!res.ok) return '';
        return await res.text();
    } catch {
        return '';
    } finally {
        clearTimeout(timer);
    }
}

function collectFromUrlset(
    xml: string,
    baseUrl: string,
): { dates: string[]; blog_urls_found: number; postUrls: string[]; indexUrls: string[] } {
    const dates: string[] = [];
    let blog_urls_found = 0;
    const postUrls: string[] = [];
    const indexUrls: string[] = [];

    for (const { loc, lastmod } of extractLocBlocks(xml)) {
        const resolved = resolveLoc(loc, baseUrl);
        let pathname = '/';
        try {
            pathname = new URL(resolved).pathname;
        } catch {
            continue;
        }

        const isPost = isBlogPostPath(pathname) || isRootBlogPostCandidate(pathname);
        const isIndex = isBlogIndexPath(pathname);
        const isBlog = isPost || isIndex || isBlogContentPath(pathname);

        if (!isBlog) continue;
        blog_urls_found++;
        if (lastmod) dates.push(lastmod);
        if (isPost) postUrls.push(resolved);
        if (isIndex) indexUrls.push(resolved);
    }

    return { dates, blog_urls_found, postUrls, indexUrls };
}

function mergeHints(
    a: {
        dates: string[];
        blog_urls_found: number;
        postUrls: string[];
        indexUrls: string[];
        child_sitemaps_fetched: number;
    },
    b: {
        dates: string[];
        blog_urls_found: number;
        postUrls: string[];
        indexUrls: string[];
        child_sitemaps_fetched?: number;
    },
): typeof a {
    return {
        dates: [...a.dates, ...b.dates],
        blog_urls_found: a.blog_urls_found + b.blog_urls_found,
        postUrls: [...a.postUrls, ...b.postUrls],
        indexUrls: [...a.indexUrls, ...b.indexUrls],
        child_sitemaps_fetched:
            a.child_sitemaps_fetched + (b.child_sitemaps_fetched || 0),
    };
}

/** Parse sitemap XML; optionally inline-fetch child blog sitemaps from a sitemap index. */
export async function parseSitemapHints(xml: string, pageUrl: string): Promise<SitemapHints> {
    const baseUrl = pageUrl;
    let acc = {
        dates: [] as string[],
        blog_urls_found: 0,
        postUrls: [] as string[],
        indexUrls: [] as string[],
        child_sitemaps_fetched: 0,
    };

    const isIndex = /<sitemapindex/i.test(xml);
    if (isIndex) {
        const childLocs = extractChildSitemapLocs(xml, baseUrl).filter(isBlogSitemapLoc);
        for (const childUrl of childLocs) {
            const childXml = await fetchChildSitemapXml(childUrl);
            if (!childXml) continue;
            acc.child_sitemaps_fetched++;
            acc = mergeHints(acc, collectFromUrlset(childXml, childUrl));
        }
    } else {
        acc = mergeHints(acc, collectFromUrlset(xml, baseUrl));
    }

    const sorted = [...acc.dates].sort();
    const blog_index_url =
        acc.indexUrls[0] ||
        deriveBlogIndexFromPostUrls(acc.postUrls) ||
        null;

    return {
        last_blog_mod: sorted.length > 0 ? sorted[sorted.length - 1] : null,
        blog_urls_found: acc.blog_urls_found,
        blog_index_url: blog_index_url ? blog_index_url.replace(/\/$/, '') : null,
        child_sitemaps_fetched: acc.child_sitemaps_fetched,
        sample_post_urls: [...new Set(acc.postUrls)].slice(0, 4),
    };
}
