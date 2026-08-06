/**
 * Shared blog URL path detection for nav discovery, post sampling, and sitemap parsing.
 */

import { blogSubdomainLabel } from './domains.js';

const EXACT_BLOG_SEGMENTS = new Set([
    'blog',
    'spot-blog',
    'blog-posts',
    'insights',
    'articles',
    'news',
    'resources',
    'library',
    'content-hub',
    'newsroom',
    'press',
    'posts',
]);

export function pathSegments(pathname: string): string[] {
    return pathname.toLowerCase().split('/').filter(Boolean);
}

/** Product/feature slugs like /catering-blog — not a company blog index. */
const COMPOUND_BLOG_BLOCKLIST =
    /^(catering|product|feature|demo|sample|test|trial|partner|customer|client|vendor|supplier|menu|food|recipe|event|wedding|party)-blog$/i;

export function isBlogPathSegment(segment: string): boolean {
    const s = segment.toLowerCase();
    if (COMPOUND_BLOG_BLOCKLIST.test(s)) return false;
    if (EXACT_BLOG_SEGMENTS.has(s)) return true;
    if (s === 'blog' || s === 'blogs') return true;
    return false;
}

export function isBlogContentPath(pathname: string): boolean {
    if (/\/products?\//i.test(pathname)) return false;
    const segs = pathSegments(pathname);
    if (segs.some((seg) => seg === 'learn' || seg === 'content') && !segs.some((seg) => isBlogPathSegment(seg))) {
        return false;
    }
    return segs.some((seg) => isBlogPathSegment(seg));
}

/** True if URL looks like a blog index/listing (including nested paths like /learn/blog). */
export function isBlogIndexPath(pathname: string): boolean {
    const path = pathname.toLowerCase().replace(/\/$/, '');
    const segs = pathSegments(path);
    if (segs.length === 0) return false;

    const last = segs[segs.length - 1];
    if (isBlogPathSegment(last) && segs.length <= 3) return true;

    if (segs.length >= 2) {
        const prev = segs[segs.length - 2];
        if (isBlogPathSegment(last) && isBlogPathSegment(prev)) return segs.length <= 4;
    }
    return false;
}

export function isBlogIndexUrl(url: string, registrableDomain?: string): boolean {
    try {
        const u = new URL(url);
        if (registrableDomain && blogSubdomainLabel(u.hostname, registrableDomain)) {
            const path = u.pathname.replace(/\/$/, '');
            if (!path) return true;
        }
        return isBlogIndexPath(u.pathname);
    } catch {
        return false;
    }
}

export function isBlogPostPath(pathname: string): boolean {
    if (/\/products?\//i.test(pathname)) return false;
    if (!isBlogContentPath(pathname)) return false;
    if (isBlogIndexPath(pathname)) return false;
    const segs = pathSegments(pathname);
    const blogIdx = segs.findLastIndex((s) => isBlogPathSegment(s));
    if (blogIdx < 0) return false;
    return segs.length > blogIdx + 1;
}

export function blogPathScore(pathname: string): number {
    if (/\/products?\//i.test(pathname)) return 0;
    if (!isBlogContentPath(pathname)) return 0;
    const depth = pathSegments(pathname).length;
    if (!isBlogIndexPath(pathname) && isBlogPostPath(pathname)) return 10;
    if (depth >= 4) return 10;
    if (depth === 3) return 40;
    if (depth <= 2) return 50;
    return 20;
}

export function isBlogSitemapLoc(loc: string): boolean {
    try {
        const path = new URL(loc).pathname;
        if (isBlogContentPath(path)) return true;
        // e.g. /sitemap-blog.xml, /blog-posts-sitemap.xml, /post-sitemap1.xml
        if (/sitemap.*\.xml$/i.test(path) && /blog|post|article|news|content/i.test(path)) {
            return true;
        }
    } catch {
        if (/blog|post|article|news|content/i.test(loc)) return true;
    }
    return false;
}

/** Derive blog index URL from post URLs (e.g. /spot-blog/slug → /spot-blog). */
export function deriveBlogIndexFromPostUrls(postUrls: string[]): string | null {
    if (postUrls.length < 2) return null;

    const prefixes = new Map<string, number>();
    for (const raw of postUrls) {
        try {
            const u = new URL(raw);
            const segs = pathSegments(u.pathname);
            if (segs.length < 2) continue;
            const blogIdx = segs.findLastIndex((s) => isBlogPathSegment(s));
            if (blogIdx < 0) continue;
            const indexSegs = segs.slice(0, blogIdx + 1);
            const prefix = `https://${u.hostname}/${indexSegs.join('/')}`;
            prefixes.set(prefix.replace(/\/$/, ''), (prefixes.get(prefix) || 0) + 1);
        } catch {
            continue;
        }
    }

    let best: string | null = null;
    let bestCount = 0;
    for (const [prefix, count] of prefixes) {
        if (count > bestCount) {
            best = prefix;
            bestCount = count;
        }
    }
    return bestCount >= 2 ? best : null;
}

/** Collapse a blog post URL to its listing/index URL. */
export function normalizeBlogIndexUrl(url: string, registrableDomain?: string): string {
    try {
        const u = new URL(url);
        if (isBlogIndexUrl(url, registrableDomain)) {
            return u.toString().replace(/\/$/, '');
        }
        const segs = pathSegments(u.pathname);
        const blogIdx = segs.findLastIndex((s) => isBlogPathSegment(s));
        if (blogIdx < 0) return u.toString().replace(/\/$/, '');
        const indexSegs = segs.slice(0, blogIdx + 1);
        const indexPath = `/${indexSegs.join('/')}`;
        return `${u.origin}${indexPath}`.replace(/\/$/, '');
    } catch {
        return url.replace(/\/$/, '');
    }
}
