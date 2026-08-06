import { blogPathScore, isBlogIndexUrl, isBlogPostPath, deriveBlogIndexFromPostUrls, normalizeBlogIndexUrl } from './blog-paths.js';
import type { PageData } from './extractors.js';
import { isDiscoveredUrlExcluded } from './exclusions.js';
import { domainFromUrl, blogSubdomainLabel, isRelatedSiteHost, type UrlRole } from './domains.js';
import { countPostLikeLinks, discoverBlogPostUrls } from './blog-posts.js';
export interface DiscoveredUrl {
    url: string;
    url_role: UrlRole;
    score: number;
}

const PRICING_RE = /(^|\/)(pricing|plans)(\/|$)/i;
const CAREERS_RE = /(^|\/)(careers|jobs|open-positions)(\/|$)/i;
const ABOUT_RE = /(^|\/)(about|about-us|company)(\/|$)/i;

const AGENCY_RE =
    /agency|agencies|white.?label|our clients|client work|for agencies|multi.?client/i;

function normalizeLink(url: string): string | null {
    try {
        const u = new URL(url);
        u.hash = '';
        return u.toString().replace(/\/$/, '');
    } catch {
        return null;
    }
}

export function discoverQualificationUrls(
    domain: string,
    home: PageData | null,
    options: { includeCareers?: boolean; agencyOnlyAbout?: boolean },
): DiscoveredUrl[] {
    if (!home) return [];

    const homeText = `${home.main_content_text || ''} ${home.h1 || ''}`;
    const agencyOnHome = AGENCY_RE.test(homeText);
    const links = home.internal_links || [];
    let bestBlog: DiscoveredUrl | null = null;
    let bestPricing: DiscoveredUrl | null = null;
    let bestCareers: DiscoveredUrl | null = null;
    let bestAbout: DiscoveredUrl | null = null;
    const blogPostCandidates: string[] = [];

    for (const raw of links) {
        if (domainFromUrl(raw) !== domain) continue;
        const url = normalizeLink(raw);
        if (!url) continue;

        let pathname = '/';
        let hostname = '';
        try {
            const parsed = new URL(url);
            pathname = parsed.pathname.toLowerCase();
            hostname = parsed.hostname;
        } catch {
            continue;
        }

        if (!isRelatedSiteHost(hostname, domain)) continue;

        if (isDiscoveredUrlExcluded(url)) continue;

        const subLabel = blogSubdomainLabel(hostname, domain);
        if (subLabel && (pathname === '/' || pathname === '')) {
            const score = subLabel === 'blog' ? 70 : 55;
            const d: DiscoveredUrl = { url, url_role: 'blog', score };
            if (!bestBlog || d.score > bestBlog.score) bestBlog = d;
        }

        const blogScore = blogPathScore(pathname);
        if (blogScore > 0) {
            if (isBlogPostPath(pathname)) {
                blogPostCandidates.push(url);
            } else if (isBlogIndexUrl(url, domain)) {
                const onSubdomain =
                    hostname.replace(/^www\./, '').toLowerCase() !==
                        domain.replace(/^www\./, '').toLowerCase() &&
                    !hostname
                        .replace(/^www\./, '')
                        .toLowerCase()
                        .startsWith(`www.${domain.replace(/^www\./, '')}`);
                const score = (onSubdomain ? blogScore + 15 : blogScore) + 20;
                const d: DiscoveredUrl = { url, url_role: 'blog', score };
                if (!bestBlog || d.score > bestBlog.score) bestBlog = d;
            }
        }

        if (PRICING_RE.test(pathname)) {
            const d: DiscoveredUrl = { url, url_role: 'pricing', score: 60 };
            if (!bestPricing) bestPricing = d;
        }

        if (options.includeCareers !== false && CAREERS_RE.test(pathname)) {
            const d: DiscoveredUrl = { url, url_role: 'careers', score: 45 };
            if (!bestCareers) bestCareers = d;
        }

        if (ABOUT_RE.test(pathname) && (!options.agencyOnlyAbout || agencyOnHome)) {
            const d: DiscoveredUrl = { url, url_role: 'about', score: agencyOnHome ? 35 : 20 };
            if (!bestAbout) bestAbout = d;
        }
    }

    if (!bestBlog && blogPostCandidates.length > 0) {
        const derived = deriveBlogIndexFromPostUrls(blogPostCandidates);
        if (derived) {
            bestBlog = { url: derived, url_role: 'blog', score: 45 };
        } else if (blogPostCandidates.length === 1) {
            const derivedOne = normalizeBlogIndexUrl(blogPostCandidates[0], domain);
            bestBlog = { url: derivedOne, url_role: 'blog', score: 35 };
        }
    }

    const ordered: DiscoveredUrl[] = [];
    if (bestBlog) ordered.push(bestBlog);
    if (bestPricing) ordered.push(bestPricing);
    if (bestCareers) ordered.push(bestCareers);
    if (bestAbout && agencyOnHome) ordered.push(bestAbout);

    return ordered;
}

export function postsDetectedOnIndex(
    data: PageData | null,
    pageUrl?: string,
    domain?: string,
): number {
    if (!data) return 0;
    const nested = countPostLikeLinks(data.internal_links);
    if (nested > 0) return nested;
    if (pageUrl && domain && isBlogIndexUrl(pageUrl, domain)) {
        return discoverBlogPostUrls(data.internal_links, domain, 99, pageUrl).length;
    }
    return 0;
}
