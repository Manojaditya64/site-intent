import type { PageData } from './extractors.js';
import type { UrlRole } from './domains.js';
import { blogSubdomainLabel } from './domains.js';
import type { BlogDiscoverySource } from './intent-state.js';
import type { RssCadenceResult } from './rss-cadence.js';
import { deriveBlogIndexFromFeedUrl } from './rss-cadence.js';
import type { SitemapHints } from './sitemap-hints.js';
import {
    deriveBlogIndexFromPostUrls,
    isBlogIndexUrl,
    isBlogPostPath,
    normalizeBlogIndexUrl,
} from './blog-paths.js';
import { countPostLikeLinks, isRootBlogPostCandidate } from './blog-posts.js';
import { isThinOrErrorPage } from './exclusions.js';
export interface BlogPostSample {
    url: string;
    title: string | null;
    meta_description: string | null;
    published_at: string | null;
    word_count: number;
}

export type BusinessModel = 'saas' | 'agency' | 'services' | 'unknown';
export type ScrapeCoverage = 'high' | 'medium' | 'low';

export interface CompanyIntent {
    domain: string;
    website_url: string;
    scraped_at: string;
    scrape_status: 'ok' | 'partial' | 'failed';
    pages_fetched: number;

    home_h1: string | null;
    home_meta_description: string | null;
    positioning_snippet: string | null;

    has_blog: boolean;
    blog_url: string | null;
    blog_discovery_source: BlogDiscoverySource;
    last_post_date: string | null;
    posts_with_dates_count: number;
    blog_cadence_band: 'none' | 'stall' | 'active' | 'unknown';
    blog_post_samples: BlogPostSample[];
    posts_detected_on_index: number;
    rss_last_post_date: string | null;
    sitemap_last_blog_mod: string | null;

    pricing_page_exists: boolean;
    pricing_url: string | null;
    has_free_trial: boolean;
    has_enterprise_tier: boolean;
    pricing_snippet: string | null;
    business_model: BusinessModel;

    cms_detected: 'wordpress' | 'webflow' | 'other' | null;
    is_agency_signals: boolean;
    aeo_copy_present: boolean;
    link_flags: {
        has_case_studies: boolean;
        has_compare_pages: boolean;
        mentions_wordpress: boolean;
        mentions_webflow: boolean;
    };

    careers_page_exists: boolean;
    hiring_content_keywords: boolean;

    content_snippet: string;
    heading_flags: string[];
    pre_segment: string | null;
    qualify_ready: boolean;
    scrape_coverage: ScrapeCoverage;
    qualification_signals: string[];
}

export interface PageWithRole {
    url_role: UrlRole;
    data: PageData | null;
}

export interface RollupAuxiliary {
    blog_discovery_source: BlogDiscoverySource;
    rss: RssCadenceResult | null;
    sitemap: SitemapHints | null;
    posts_detected_on_index: number;
    blog_probe_urls?: string[];
}

function truncate(text: string | null | undefined, max: number): string | null {
    if (!text) return null;
    const t = text.replace(/\s+/g, ' ').trim();
    if (!t) return null;
    return t.length <= max ? t : `${t.slice(0, max)}…`;
}

const MAX_BLOG_SAMPLES = 4;

function buildBlogPostSamples(
    posts: PageWithRole[],
    rss: RssCadenceResult | null,
): BlogPostSample[] {
    const samples: BlogPostSample[] = [];
    const seenUrls = new Set<string>();

    for (const p of posts) {
        if (!p.data || samples.length >= MAX_BLOG_SAMPLES) break;
        const d = p.data;
        if (/page not found|404/i.test(d.title || '')) continue;
        if ((d.word_count || 0) < 80) continue;
        const norm = d.url.replace(/\/$/, '');
        if (seenUrls.has(norm)) continue;
        seenUrls.add(norm);
        samples.push({
            url: d.url,
            title: d.title || d.og_title,
            meta_description: d.meta_description || d.og_description || truncate(d.main_content_text, 160),
            published_at: postDateForCadence(d),
            word_count: d.word_count,
        });
    }

    for (const item of rss?.recent_items || []) {
        if (samples.length >= MAX_BLOG_SAMPLES) break;
        if (!item.url) continue;
        const norm = item.url.replace(/\/$/, '');
        const existing = samples.find((s) => s.url.replace(/\/$/, '') === norm);
        if (existing) {
            if (!existing.published_at && item.published_at) {
                existing.published_at = item.published_at;
            }
            if (!existing.title && item.title) existing.title = item.title;
            if (!existing.meta_description && item.description) {
                existing.meta_description = item.description;
            }
            continue;
        }
        seenUrls.add(norm);
        samples.push({
            url: item.url,
            title: item.title,
            meta_description: item.description,
            published_at: item.published_at,
            word_count: 0,
        });
    }

    samples.sort((a, b) => {
        const ta = a.published_at ? Date.parse(a.published_at) : 0;
        const tb = b.published_at ? Date.parse(b.published_at) : 0;
        return tb - ta;
    });

    return samples.slice(0, MAX_BLOG_SAMPLES);
}

function daysSince(iso: string | null): number | null {
    if (!iso) return null;
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return null;
    return Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24));
}

function postDateForCadence(data: PageData): string | null {
    if (data.published_at) return data.published_at;
    if (data.date_source === 'http_header' && data.last_modified_at) {
        const age = daysSince(data.last_modified_at);
        if (age !== null && age <= 2) return null;
    }
    if (data.date_source === 'json_ld' || data.date_source === 'meta_tag') {
        return data.last_modified_at;
    }
    return data.last_modified_at;
}

const AEO_RE =
    /ai search|aeo\b|answer engine|chatgpt|claude|perplexity|gemini|ai discovery|ai visibility|appear in chatgpt/i;
const AGENCY_STRICT_RE =
    /\bwe are (a |an )?(marketing |digital |seo |content |creative |leading )?agenc(y|ies)\b|\b(marketing |digital |seo |content |creative |advertising )agenc(y|ies)\b|white.?label (solution|platform|program)|agency (plan|seat|tier|package)|multi.?client (dashboard|workspace)|\bour agency\b/i;
const AGENCY_LOOSE_RE =
    /for agencies|agency partners|white.?label (solution|platform|program)|multi.?client (dashboard|workspace)/i;
const SAAS_PRODUCT_RE =
    /\b(saas|software platform|our platform|api\b|voicemail|directdrop|telecom|product suite|cloud platform|communication platform)\b/i;
const SAAS_PRICING_RE = /\/month|per month|per seat|starter|professional|enterprise plan|starting at \$/i;
const FREE_TRIAL_RE = /free trial|start free|no credit card/i;
const ENTERPRISE_RE = /enterprise|contact sales|custom plan/i;
const SERVICES_RE = /consulting|professional services|implementation services|we help you/i;

const HEADING_FLAG_RULES: Array<{ flag: string; re: RegExp }> = [
    { flag: 'agency', re: AGENCY_STRICT_RE },
    { flag: 'clients', re: /clients|customer stories|logo wall/i },
    { flag: 'ai_search', re: AEO_RE },
    { flag: 'content_ops', re: /content (operations|ops|workflow|calendar|pipeline)/i },
    { flag: 'seo', re: /\bseo\b|organic search|search visibility/i },
];

function detectCms(pages: PageWithRole[]): 'wordpress' | 'webflow' | 'other' | null {
    for (const { data } of pages) {
        if (!data) continue;
        const blob = `${data.og_image || ''} ${data.url} ${data.main_content_text}`.toLowerCase();
        if (blob.includes('wp-content') || blob.includes('wordpress')) return 'wordpress';
        if (blob.includes('webflow') || blob.includes('website-files.com')) return 'webflow';
    }
    return null;
}

function collectHeadingFlags(pages: PageWithRole[]): string[] {
    const flags = new Set<string>();
    for (const { data } of pages) {
        if (!data) continue;
        const blob = [...(data.heading_list || []), data.h1, data.meta_description, data.main_content_text]
            .filter(Boolean)
            .join(' ');
        for (const { flag, re } of HEADING_FLAG_RULES) {
            if (re.test(blob)) flags.add(flag);
        }
    }
    return [...flags];
}

function linkFlagsFromPages(pages: PageWithRole[]): CompanyIntent['link_flags'] {
    const links = pages.flatMap((p) => p.data?.internal_links || []);
    const joined = links.join(' ').toLowerCase();
    return {
        has_case_studies: /case-stud|customer-stor|clients\//i.test(joined),
        has_compare_pages: /\/compare|\/vs\//i.test(joined),
        mentions_wordpress: /wordpress/i.test(joined),
        mentions_webflow: /webflow/i.test(joined),
    };
}

function pickPage(pages: PageWithRole[], role: UrlRole): PageWithRole | undefined {
    return pages.find((p) => p.url_role === role && p.data);
}

const BLOG_DATE_IN_TEXT_TEST_RE =
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b/i;

const BLOG_DATE_IN_TEXT_RE =
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b/gi;

function parseDatesFromText(text: string): string[] {
    const dates: string[] = [];
    for (const match of text.matchAll(BLOG_DATE_IN_TEXT_RE)) {
        const ts = Date.parse(match[0]);
        if (!Number.isNaN(ts)) dates.push(new Date(ts).toISOString());
    }
    return dates;
}

function isValidPricingPage(data: PageData | undefined): boolean {
    if (!data) return false;
    if (isThinOrErrorPage(data)) return false;
    return (data.word_count || 0) > 50;
}

function pickBestPricing(pages: PageWithRole[]): PageWithRole | undefined {
    const candidates = pages.filter(
        (p) => p.url_role === 'pricing' && p.data && isValidPricingPage(p.data),
    );
    return (
        candidates.find((p) => (p.data?.word_count || 0) > 100) ||
        candidates.sort((a, b) => (b.data?.word_count || 0) - (a.data?.word_count || 0))[0]
    );
}

function blogIndexHasPublishingSignals(data: PageData | undefined, postsOnIndex: number): boolean {
    if (!data) return false;
    if (postsOnIndex > 0) return true;
    if (countPostLikeLinks(data.internal_links) > 0) return true;
    const text = data.main_content_text || '';
    if (BLOG_DATE_IN_TEXT_TEST_RE.test(text) && (data.word_count || 0) > 120) return true;
    return false;
}

function isResourcesHubOnly(data: PageData | undefined, postsOnIndex: number): boolean {
    if (!data) return false;
    if (postsOnIndex > 0) return false;
    if (countPostLikeLinks(data.internal_links) > 0) return false;
    if (BLOG_DATE_IN_TEXT_TEST_RE.test(data.main_content_text || '')) return false;
    try {
        const path = new URL(data.url).pathname.toLowerCase();
        if (/\/resources?\/?$/.test(path) && (data.word_count || 0) < 600) return true;
    } catch {
        /* ignore */
    }
    return false;
}

function scoreBlogIndexPage(
    page: PageWithRole,
    domain: string,
    postsOnIndex: number,
): number {
    const data = page.data;
    if (!data) return -1;
    let score = data.word_count || 0;
    if (isBlogIndexUrl(data.url, domain)) score += 200;
    else if (isBlogPostPath(new URL(data.url).pathname)) score -= 100;
    score += postsOnIndex * 25;
    score += countPostLikeLinks(data.internal_links) * 15;
    if (blogIndexHasPublishingSignals(data, postsOnIndex)) score += 50;
    if (isResourcesHubOnly(data, postsOnIndex)) score -= 150;
    return score;
}

function pickBestBlogIndex(
    pages: PageWithRole[],
    domain: string,
    postsOnIndex: number,
): PageWithRole | undefined {
    const candidates = pages.filter((p) => p.url_role === 'blog' && p.data);
    if (candidates.length === 0) return undefined;
    return candidates.sort(
        (a, b) =>
            scoreBlogIndexPage(b, domain, postsOnIndex) -
            scoreBlogIndexPage(a, domain, postsOnIndex),
    )[0];
}

function isBareSiteHomeUrl(url: string, domain: string): boolean {
    try {
        const u = new URL(url);
        const host = u.hostname.replace(/^www\./, '').toLowerCase();
        const d = domain.replace(/^www\./, '').toLowerCase();
        const path = u.pathname.replace(/\/$/, '');
        return (host === d || host === `www.${d}`) && (!path || path === '');
    } catch {
        return false;
    }
}

function homeHasBlogSignals(home: PageData | undefined, domain: string): boolean {
    if (!home) return false;
    const postLike = countPostLikeLinks(home.internal_links);
    if (blogIndexHasPublishingSignals(home, postLike)) return true;
    for (const link of home.internal_links || []) {
        try {
            const pathname = new URL(link).pathname;
            if (isBlogPostPath(pathname)) return true;
            if (isRootBlogPostCandidate(pathname)) return true;
            if (isBlogIndexUrl(link, domain)) {
                if (/\/resources?\/?$/i.test(pathname) && postLike === 0) continue;
                return true;
            }
        } catch {
            /* skip */
        }
    }
    return false;
}

function scoreBlogUrlCandidate(raw: string, domain: string): number {
    try {
        const norm = normalizeBlogIndexUrl(raw, domain).replace(/\/$/, '');
        if (isBareSiteHomeUrl(norm, domain)) return -1000;
        const u = new URL(norm);
        let score = 0;
        const sub = blogSubdomainLabel(u.hostname, domain);
        if (sub) score += sub === 'blog' ? 90 : 70;
        if (isBlogIndexUrl(norm, domain)) score += 60;
        else if (isBlogPostPath(u.pathname)) score += 25;
        const depth = u.pathname.split('/').filter(Boolean).length;
        if (depth >= 2) score += 10;
        return score;
    } catch {
        return -1000;
    }
}

function resolveBlogUrl(
    domain: string,
    blogIndex: PageData | undefined,
    posts: PageWithRole[],
    aux: RollupAuxiliary,
    home: PageData | undefined,
): string | null {
    const candidates: string[] = [];

    for (const link of home?.internal_links || []) {
        try {
            if (isBlogIndexUrl(link, domain)) candidates.push(link);
            else if (isBlogPostPath(new URL(link).pathname)) candidates.push(link);
        } catch {
            /* skip */
        }
    }
    for (const probe of aux.blog_probe_urls || []) {
        candidates.push(probe);
    }
    if (blogIndex?.url) candidates.push(blogIndex.url);
    if (aux.rss?.feed_url) {
        const fromFeed = deriveBlogIndexFromFeedUrl(aux.rss.feed_url);
        if (fromFeed) candidates.push(fromFeed);
    }
    if (aux.sitemap?.blog_index_url) candidates.push(aux.sitemap.blog_index_url);
    for (const p of posts) {
        if (p.data?.url) candidates.push(p.data.url);
    }
    if (aux.sitemap?.sample_post_urls?.length) {
        candidates.push(...aux.sitemap.sample_post_urls);
    }

    const probeSet = new Set((aux.blog_probe_urls || []).map((u) => u.replace(/\/$/, '')));

    const scored = [...new Set(candidates)]
        .map((raw) => {
            const url = normalizeBlogIndexUrl(raw, domain).replace(/\/$/, '');
            return {
                url,
                score:
                    scoreBlogUrlCandidate(raw, domain) + (probeSet.has(url) ? 45 : 0),
            };
        })
        .filter((c) => c.score > 0)
        .sort((a, b) => b.score - a.score);

    if (scored.length > 0) return scored[0].url;

    const derived = deriveBlogIndexFromPostUrls(candidates);
    if (derived) return derived.replace(/\/$/, '');

    if (blogIndex?.url) {
        const norm = normalizeBlogIndexUrl(blogIndex.url, domain).replace(/\/$/, '');
        if (!isBareSiteHomeUrl(norm, domain)) return norm;
    }

    if (aux.rss?.feed_url) {
        try {
            const feedHost = new URL(aux.rss.feed_url).hostname;
            if (blogSubdomainLabel(feedHost, domain)) {
                return `https://${feedHost.replace(/\/$/, '')}`.replace(/\/$/, '');
            }
        } catch {
            /* skip */
        }
    }

    return null;
}

function blogCadenceFromDates(dates: string[]): 'none' | 'stall' | 'active' | 'unknown' {
    if (dates.length === 0) return 'none';
    const days = dates.map(daysSince).filter((d): d is number => d !== null);
    if (days.length === 0) return 'unknown';
    const newest = Math.min(...days);
    if (newest <= 45) return 'active';
    if (newest <= 120) return 'stall';
    return 'stall';
}

function detectAgencySignals(
    homeText: string,
    pricingText: string,
    pricingExists: boolean,
    homeHeadline = '',
): boolean {
    const blob = `${homeHeadline} ${homeText} ${pricingText}`;
    if (SAAS_PRODUCT_RE.test(blob) && !AGENCY_STRICT_RE.test(blob)) return false;
    if (AGENCY_STRICT_RE.test(blob)) return true;
    if (AGENCY_LOOSE_RE.test(blob) && !(pricingExists && SAAS_PRICING_RE.test(pricingText))) {
        return true;
    }
    return false;
}

function hasBlogPublishingEvidence(
    postCount: number,
    postsOnIndex: number,
    rss: RssCadenceResult | null,
    sitemap: SitemapHints | null,
    blogIndex: PageData | undefined,
    home: PageData | undefined,
    domain: string,
    blogProbeUrls: string[] = [],
): boolean {
    if (postCount > 0) return true;
    if (postsOnIndex > 0) return true;
    if (rss?.last_post_date) return true;
    if (home && parseDatesFromText(home.main_content_text || '').length > 0) return true;
    if (blogProbeUrls.some((u) => isBlogIndexUrl(u, domain))) return true;
    if (sitemap && sitemap.blog_urls_found >= 2 && sitemap.last_blog_mod) return true;
    if (homeHasBlogSignals(home, domain)) return true;
    if (blogIndex && blogIndexHasPublishingSignals(blogIndex, postsOnIndex)) {
        if (!isResourcesHubOnly(blogIndex, postsOnIndex)) return true;
    }
    return false;
}

function inferBusinessModel(
    isAgency: boolean,
    pricingExists: boolean,
    homeText: string,
    pricingText: string,
    homeHeadline = '',
): BusinessModel {
    const homeBlob = `${homeHeadline} ${homeText}`;
    if (SAAS_PRODUCT_RE.test(homeBlob) && !isAgency) return 'saas';
    if (pricingExists && SAAS_PRICING_RE.test(pricingText) && !AGENCY_STRICT_RE.test(homeBlob)) {
        return 'saas';
    }
    if (isAgency) return 'agency';
    if (pricingExists) return 'saas';
    if (SERVICES_RE.test(homeText)) return 'services';
    return 'unknown';
}

function inferPreSegment(intent: Partial<CompanyIntent>): string | null {
    if (intent.aeo_copy_present && intent.pricing_page_exists && intent.business_model === 'saas') {
        return 'aeo_curious';
    }
    if (intent.business_model === 'agency' || intent.is_agency_signals) return 'agency';
    if (intent.aeo_copy_present) return 'aeo_curious';
    if (!intent.has_blog) return 'no_blog';
    if (intent.blog_cadence_band === 'stall') return 'blog_stall';
    if (intent.blog_cadence_band === 'active') return 'blog_active';
    return 'unknown';
}

function computeScrapeCoverage(
    home: PageData | undefined,
    pricing: PageData | undefined,
    blogIndex: PageData | undefined,
    postCount: number,
): ScrapeCoverage {
    const hasHome = !!home && (home.word_count || 0) > 80;
    const hasPricing = isValidPricingPage(pricing ?? undefined);
    const hasBlog = !!blogIndex && (blogIndex.word_count || 0) > 100 && !isResourcesHubOnly(blogIndex, 0);
    if (hasHome && (hasPricing || hasBlog) && postCount >= 1) return 'high';
    if (hasHome && (hasPricing || hasBlog)) return 'medium';
    if (hasHome) return 'low';
    return 'low';
}

function buildQualificationSignals(intent: Partial<CompanyIntent>): string[] {
    const signals: string[] = [];
    if (intent.is_agency_signals) signals.push('agency');
    if (intent.aeo_copy_present) signals.push('aeo_copy');
    if (intent.blog_cadence_band === 'stall') signals.push('blog_stall');
    if (intent.hiring_content_keywords) signals.push('hiring_content');
    if (!intent.pricing_page_exists && intent.business_model !== 'agency') {
        signals.push('no_public_pricing');
    }
    return signals;
}

const DEFAULT_AUX: RollupAuxiliary = {
    blog_discovery_source: 'none',
    rss: null,
    sitemap: null,
    posts_detected_on_index: 0,
    blog_probe_urls: [],
};

export function buildCompanyRecord(
    domain: string,
    pages: PageWithRole[],
    aux: RollupAuxiliary = DEFAULT_AUX,
): CompanyIntent {
    const fetched = pages.filter((p) => p.data);
    const home = pickPage(pages, 'home')?.data;
    const pricingPage = pickBestPricing(pages);
    const pricing = pricingPage?.data;
    const postsOnIndex = aux.posts_detected_on_index || 0;
    const blogIndexPage = pickBestBlogIndex(pages, domain, postsOnIndex);
    const blogIndex = blogIndexPage?.data;
    const careers = pickPage(pages, 'careers')?.data;
    const posts = pages.filter((p) => p.url_role === 'post' && p.data);

    const postDates: string[] = [];
    for (const p of posts) {
        const d = p.data!;
        if (/page not found|404/i.test(d.title || '')) continue;
        if ((d.word_count || 0) < 80) continue;
        const pub = postDateForCadence(d);
        if (pub) postDates.push(pub);
    }

    const rssItemDates = (aux.rss?.recent_items || [])
        .map((item) => item.published_at)
        .filter((d): d is string => !!d);
    const cadenceDates = [...postDates, ...rssItemDates];
    if (home?.main_content_text) {
        cadenceDates.push(...parseDatesFromText(home.main_content_text));
    }
    if (cadenceDates.length === 0 && aux.rss?.last_post_date) {
        cadenceDates.push(aux.rss.last_post_date);
    }
    if (aux.sitemap?.last_blog_mod) cadenceDates.push(aux.sitemap.last_blog_mod);

    const blog_post_samples = buildBlogPostSamples(posts, aux.rss);
    const sampleDates = blog_post_samples
        .map((s) => s.published_at)
        .filter((d): d is string => !!d);

    const blog_index_fetched = !!blogIndex && (blogIndex.word_count || 0) > 100;
    const has_blog = hasBlogPublishingEvidence(
        posts.length,
        postsOnIndex,
        aux.rss,
        aux.sitemap,
        blogIndex ?? undefined,
        home ?? undefined,
        domain,
        aux.blog_probe_urls,
    );

    const blog_url = has_blog
        ? resolveBlogUrl(domain, blogIndex ?? undefined, posts, aux, home ?? undefined)
        : null;

    const last_post_date =
        sampleDates.length > 0
            ? [...sampleDates].sort().reverse()[0]
            : cadenceDates.length > 0
              ? [...cadenceDates].sort().reverse()[0]
              : null;

    const pricingText = pricing?.main_content_text || '';
    const homeText = home?.main_content_text || '';
    const mergedForAeo = `${home?.h1 || ''} ${home?.meta_description || ''} ${homeText} ${pricingText}`;

    const link_flags = linkFlagsFromPages(pages);
    const allLinks = pages.flatMap((p) => p.data?.internal_links || []).join(' ').toLowerCase();

    const pricing_page_exists = isValidPricingPage(pricing ?? undefined);
    const homeHeadline = home?.h1 || '';
    const is_agency_signals = detectAgencySignals(
        homeText,
        pricingText,
        pricing_page_exists,
        homeHeadline,
    );
    const business_model = inferBusinessModel(
        is_agency_signals,
        pricing_page_exists,
        homeText,
        pricingText,
        homeHeadline,
    );

    let blog_cadence_band = blogCadenceFromDates(cadenceDates);
    if (!has_blog && blog_index_fetched) {
        blog_cadence_band = 'none';
    } else if (blog_cadence_band === 'none' && has_blog && !last_post_date) {
        blog_cadence_band = 'unknown';
    } else if (blog_cadence_band === 'none' && has_blog && last_post_date) {
        blog_cadence_band = blogCadenceFromDates([last_post_date]);
    }

    const partial: Partial<CompanyIntent> = {
        domain,
        website_url: `https://${domain}/`,
        scraped_at: new Date().toISOString(),
        pages_fetched: fetched.length,
        home_h1: home?.h1 ?? null,
        home_meta_description: home?.meta_description ?? null,
        positioning_snippet: truncate(homeText || home?.meta_description, 300),
        has_blog,
        blog_url,
        blog_discovery_source: aux.blog_discovery_source,
        last_post_date,
        posts_with_dates_count: Math.max(postDates.length, sampleDates.length),
        blog_cadence_band,
        blog_post_samples,
        posts_detected_on_index: aux.posts_detected_on_index,
        rss_last_post_date: aux.rss?.last_post_date ?? null,
        sitemap_last_blog_mod: aux.sitemap?.last_blog_mod ?? null,
        pricing_page_exists,
        pricing_url: pricing_page_exists ? (pricing?.url ?? null) : null,
        has_free_trial: FREE_TRIAL_RE.test(pricingText) || FREE_TRIAL_RE.test(homeText),
        has_enterprise_tier: ENTERPRISE_RE.test(pricingText) || ENTERPRISE_RE.test(homeText),
        pricing_snippet: truncate(pricingText, 200),
        business_model,
        cms_detected: detectCms(pages),
        is_agency_signals,
        aeo_copy_present: AEO_RE.test(mergedForAeo),
        link_flags,
        careers_page_exists: !!careers && (careers.word_count || 0) > 50,
        hiring_content_keywords: /content|seo|marketing|copywriter/i.test(
            careers?.main_content_text || '',
        ),
    };

    const snippetParts = [
        truncate(homeText, 280),
        truncate(blogIndex?.main_content_text, 200),
        truncate(pricingText, 200),
    ].filter(Boolean);

    const qualify_ready =
        !!home &&
        (home.word_count || 0) > 80 &&
        (pricing_page_exists || blog_index_fetched || has_blog);

    const scrape_coverage = computeScrapeCoverage(
        home ?? undefined,
        pricing ?? undefined,
        blogIndex ?? undefined,
        posts.length,
    );

    let scrape_status: CompanyIntent['scrape_status'] = 'failed';
    if (fetched.length === 0) scrape_status = 'failed';
    else if (qualify_ready && scrape_coverage !== 'low') scrape_status = 'ok';
    else scrape_status = 'partial';

    const content_snippet = truncate(snippetParts.join(' '), 800) || '';

    const intent: CompanyIntent = {
        ...(partial as CompanyIntent),
        scrape_status,
        content_snippet,
        heading_flags: collectHeadingFlags(pages),
        pre_segment: null,
        qualify_ready,
        scrape_coverage,
        qualification_signals: [],
    };

    intent.pre_segment = inferPreSegment(intent);
    intent.qualification_signals = buildQualificationSignals(intent);

    if (/case-stud|case_stud/i.test(allLinks)) intent.link_flags.has_case_studies = true;
    if (/\/compare|\/vs\//i.test(allLinks)) intent.link_flags.has_compare_pages = true;

    return intent;
}
