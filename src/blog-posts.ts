import { isBlogIndexUrl, isBlogPostPath } from './blog-paths.js';
import { isDiscoveredUrlExcluded } from './exclusions.js';
import { domainFromUrl } from './domains.js';

export { isBlogIndexUrl } from './blog-paths.js';

const ROOT_POST_SKIP_RE =
    /^\/(blog|pricing|contact|about|services|service|portfolio|careers|jobs|wp-admin|wp-content|wp-json|feed|category|tag|author|cart|checkout|account|login|signup|privacy|terms|sitemap)(\/|$)/i;

/** WordPress "posts page" at /blog/ but permalinks at /{slug}/. */
export function isRootBlogPostCandidate(pathname: string): boolean {
    const segs = pathname.toLowerCase().split('/').filter(Boolean);
    if (segs.length !== 1) return false;
    const slug = segs[0];
    if (ROOT_POST_SKIP_RE.test(`/${slug}/`)) return false;
    if (/\.(jpg|jpeg|png|gif|webp|pdf|xml|css|js)$/i.test(slug)) return false;
    // Root-level marketing articles: /article-accrual-..., /mesh-vs-competitor
    if (/^(article|mesh-vs)-/.test(slug) && slug.length >= 15) return true;
    if (!slug.includes('-') && slug.length < 12) return false;
    if (slug.includes('-') && slug.length >= 10) return true;
    return slug.length >= 20;
}

export function countPostLikeLinks(internalLinks: string[]): number {
    let count = 0;
    for (const link of internalLinks) {
        try {
            const path = new URL(link).pathname;
            if (isBlogPostPath(path) || isRootBlogPostCandidate(path)) count++;
        } catch {
            /* skip */
        }
    }
    return count;
}
/** Pick article URLs from a blog index page's internal links. */
export function discoverBlogPostUrls(
    internalLinks: string[],
    domain: string,
    maxPosts: number,
    indexUrl?: string,
): string[] {
    const seen = new Set<string>();
    const candidates: string[] = [];

    for (const link of internalLinks) {
        if (candidates.length >= maxPosts * 4) break;
        let parsed: URL;
        try {
            parsed = new URL(link);
        } catch {
            continue;
        }
        if (domainFromUrl(link) !== domain) continue;

        const path = parsed.pathname.toLowerCase();
        const onBlogIndex = !!(indexUrl && isBlogIndexUrl(indexUrl, domain));
        const isPost = isBlogPostPath(path) || (onBlogIndex && isRootBlogPostCandidate(path));
        if (!isPost) continue;        if (isDiscoveredUrlExcluded(link)) continue;
        const slug = path.split('/').filter(Boolean).pop() || '';
        // Skip short opaque slugs (e.g. /blog/cmuqhu) — real articles are usually hyphenated.
        if (slug && !slug.includes('-') && slug.length < 12) continue;

        const norm = parsed.toString().replace(/\/$/, '');
        if (indexUrl && norm === indexUrl.replace(/\/$/, '')) continue;
        if (seen.has(norm)) continue;
        seen.add(norm);
        candidates.push(norm);
    }

    candidates.sort((a, b) => {
        const depthA = new URL(a).pathname.split('/').filter(Boolean).length;
        const depthB = new URL(b).pathname.split('/').filter(Boolean).length;
        return depthB - depthA;
    });

    return candidates.slice(0, maxPosts);
}
