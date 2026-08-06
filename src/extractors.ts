import { Page } from 'playwright';
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';
import * as cheerio from 'cheerio';
import { isBlogPostPath } from './blog-paths.js';

export interface PageData {
    url: string;
    page_type: string;
    title: string | null;
    title_length: number;
    meta_description: string | null;
    meta_description_length: number;
    h1: string | null;
    h1_count: number;
    h2_count: number;
    h3_count: number;
    heading_list: string[];
    canonical: string | null;
    viewport_present: boolean;
    robots_content: string | null;
    has_faq_schema: boolean;
    has_json_ld: boolean;
    og_title: string | null;
    og_description: string | null;
    og_image: string | null;
    word_count: number;
    main_content_text: string;
    internal_links: string[];
    quotable_sentence_count: number;
    definition_like_count: number;
    question_heading_count: number;
    table_count: number;
    last_modified_at: string | null;
    published_at: string | null;
    date_source: string | null;
    raw_last_modified_header: string | null;
}

/** Strip styles that trigger cssstyle/JSDOM bugs (e.g. border-width on string 'inherit'). */
function sanitizeHtmlForReadability(html: string): string {
    return html
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/\sstyle="[^"]*"/gi, '')
        .replace(/\sstyle='[^']*'/gi, '');
}

function countWords(text: string): number {
    return text.split(/\s+/).filter((t) => t.length > 0).length;
}

function extractMainContentFromHtml(html: string, finalUrl: string): { mainContentText: string; wordCount: number } {
    const cheerioFallback = () => {
        const $ = cheerio.load(html);
        const text = ($('main').text() || $('article').text() || $('body').text()).trim();
        return { mainContentText: text, wordCount: countWords(text) };
    };

    try {
        const dom = new JSDOM(sanitizeHtmlForReadability(html), { url: finalUrl });
        const reader = new Readability(dom.window.document);
        const article = reader.parse();
        const mainContentText = article?.textContent?.trim() ?? '';
        if (mainContentText.length > 0) {
            return { mainContentText, wordCount: countWords(mainContentText) };
        }
    } catch {
        /* cssstyle/JSDOM parse failure on some marketing sites */
    }

    return cheerioFallback();
}

/**
 * Optimizes Playwright extraction by doing EVERYTHING in a single browser-side execution.
 * This is 10x faster than multiple page.locator calls.
 */
export async function extractPageData(page: Page, finalUrl: string, rawLastModifiedHeader: string | null = null): Promise<PageData> {
    const data = await page.evaluate((url) => {
        const doc = document;

        // Basic Meta
        const title = doc.title.trim().replace(/\s+/g, ' ') || null;
        const metaDesc = (doc.querySelector('meta[name="description"]') as HTMLMetaElement)?.content || null;

        // Headings
        const h1s = Array.from(doc.querySelectorAll('h1'));
        const h2s = Array.from(doc.querySelectorAll('h2'));
        const h3s = Array.from(doc.querySelectorAll('h3'));
        const headingList = Array.from(doc.querySelectorAll('h1, h2, h3'))
            .map(h => (h as HTMLElement).innerText.trim())
            .filter(t => t.length > 0);

        // Technical
        const canonical = (doc.querySelector('link[rel="canonical"]') as HTMLLinkElement)?.href || null;
        const viewport = !!doc.querySelector('meta[name="viewport"]');
        const robots = (doc.querySelector('meta[name="robots"]') as HTMLMetaElement)?.content || null;

        // Structured Data / Social
        const ogTitle = (doc.querySelector('meta[property="og:title"]') as HTMLMetaElement)?.content || null;
        const ogDesc = (doc.querySelector('meta[property="og:description"]') as HTMLMetaElement)?.content || null;
        const ogImage = (doc.querySelector('meta[property="og:image"]') as HTMLMetaElement)?.content || null;

        const jsonLdScripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
        const hasJsonLd = jsonLdScripts.length > 0;

        let hasFaqSchema = false;
        let jsonLdDateModified: string | null = null;
        let jsonLdDatePublished: string | null = null;

        for (const script of jsonLdScripts) {
            try {
                const json = JSON.parse(script.innerHTML);
                const check = (obj: any): boolean => {
                    if (!obj) return false;
                    if (obj['@type'] === 'FAQPage' || obj['@type'] === 'Question') return true;
                    if (Array.isArray(obj)) return obj.some(check);
                    if (typeof obj === 'object') return Object.values(obj).some(check);
                    return false;
                };
                if (!hasFaqSchema && check(json)) { hasFaqSchema = true; }

                const findField = (obj: any, key: string): string | null => {
                    if (!obj) return null;
                    if (typeof obj === 'object' && !Array.isArray(obj)) {
                        if (obj[key] && typeof obj[key] === 'string') return obj[key];
                        for (const k in obj) {
                            const res = findField(obj[k], key);
                            if (res) return res;
                        }
                    } else if (Array.isArray(obj)) {
                        for (const item of obj) {
                            const res = findField(item, key);
                            if (res) return res;
                        }
                    }
                    return null;
                };
                if (!jsonLdDateModified) jsonLdDateModified = findField(json, 'dateModified');
                if (!jsonLdDatePublished) jsonLdDatePublished = findField(json, 'datePublished');
            } catch { /* ignore */ }
        }

        const metaArticleModified = (doc.querySelector('meta[property="article:modified_time"]') as HTMLMetaElement)?.content || null;
        const metaOgUpdated = (doc.querySelector('meta[property="og:updated_time"]') as HTMLMetaElement)?.content || null;
        const metaArticlePublished = (doc.querySelector('meta[property="article:published_time"]') as HTMLMetaElement)?.content || null;

        // Internal Links
        const baseUrl = new URL(url);
        const internalLinks = Array.from(doc.querySelectorAll('a[href]'))
            .map(a => (a as HTMLAnchorElement).href)
            .filter(href => {
                try {
                    const u = new URL(href);
                    return u.host === baseUrl.host;
                } catch { return false; }
            })
            .map(href => {
                const u = new URL(href);
                u.hash = '';
                return u.toString().replace(/\/$/, '');
            });

        return {
            url,
            title,
            meta_description: metaDesc,
            h1: h1s[0]?.innerText.trim() || null,
            h1_count: h1s.length,
            h2_count: h2s.length,
            h3_count: h3s.length,
            heading_list: headingList,
            canonical,
            viewport_present: viewport,
            robots_content: robots,
            has_faq_schema: hasFaqSchema,
            has_json_ld: hasJsonLd,
            og_title: ogTitle,
            og_description: ogDesc,
            og_image: ogImage,
            internal_links: [...new Set(internalLinks)],
            html: doc.documentElement.outerHTML, // We'll parse word count and quality signals in CPU land to save browser time
            table_count: doc.querySelectorAll('table').length,
            json_ld_date_modified: jsonLdDateModified,
            json_ld_date_published: jsonLdDatePublished,
            meta_article_modified: metaArticleModified,
            meta_og_updated: metaOgUpdated,
            meta_article_published: metaArticlePublished,
        };
    }, finalUrl);

    const { mainContentText, wordCount } = extractMainContentFromHtml(data.html, finalUrl);
    return finalizeData({ ...data, html: data.html }, mainContentText, wordCount, rawLastModifiedHeader);
}

/**
 * Super fast extraction using Cheerio for static sites.
 */
export async function extractPageDataCheerio(html: string, finalUrl: string, rawLastModifiedHeader: string | null = null): Promise<PageData> {
    const $ = cheerio.load(html);

    const title = $('title').text().trim() || null;
    const metaDesc = $('meta[name="description"]').attr('content') || null;

    const h1s = $('h1');
    const h2s = $('h2');
    const h3s = $('h3');
    const headingList: string[] = [];
    $('h1, h2, h3').each((_, el) => {
        headingList.push($(el).text().trim());
    });

    const canonical = $('link[rel="canonical"]').attr('href') || null;
    const viewport = $('meta[name="viewport"]').length > 0;
    const robots = $('meta[name="robots"]').attr('content') || null;

    const ogTitle = $('meta[property="og:title"]').attr('content') || null;
    const ogDesc = $('meta[property="og:description"]').attr('content') || null;
    const ogImage = $('meta[property="og:image"]').attr('content') || null;

    const jsonLdScripts = $('script[type="application/ld+json"]');
    const hasJsonLd = jsonLdScripts.length > 0;
    let hasFaqSchema = false;
    let jsonLdDateModified: string | null = null;
    let jsonLdDatePublished: string | null = null;

    jsonLdScripts.each((_, el) => {
        try {
            const json = JSON.parse($(el).html() || '');
            const check = (obj: any): boolean => {
                if (!obj) return false;
                if (obj['@type'] === 'FAQPage' || obj['@type'] === 'Question') return true;
                if (Array.isArray(obj)) return obj.some(check);
                if (typeof obj === 'object') return Object.values(obj).some(check);
                return false;
            };
            if (!hasFaqSchema && check(json)) { hasFaqSchema = true; }

            const findField = (obj: any, key: string): string | null => {
                if (!obj) return null;
                if (typeof obj === 'object' && !Array.isArray(obj)) {
                    if (obj[key] && typeof obj[key] === 'string') return obj[key];
                    for (const k in obj) {
                        const res = findField(obj[k], key);
                        if (res) return res;
                    }
                } else if (Array.isArray(obj)) {
                    for (const item of obj) {
                        const res = findField(item, key);
                        if (res) return res;
                    }
                }
                return null;
            };
            if (!jsonLdDateModified) jsonLdDateModified = findField(json, 'dateModified');
            if (!jsonLdDatePublished) jsonLdDatePublished = findField(json, 'datePublished');
        } catch { /* ignore */ }
    });

    const metaArticleModified = $('meta[property="article:modified_time"]').attr('content') || $('meta[name="article:modified_time"]').attr('content') || null;
    const metaOgUpdated = $('meta[property="og:updated_time"]').attr('content') || $('meta[name="og:updated_time"]').attr('content') || null;
    const metaArticlePublished = $('meta[property="article:published_time"]').attr('content') || $('meta[name="article:published_time"]').attr('content') || null;

    const host = new URL(finalUrl).host;
    const internalLinks: string[] = [];
    $('a[href]').each((_, el) => {
        try {
            const href = $(el).attr('href');
            if (!href) return;
            const u = new URL(href, finalUrl);
            if (u.host === host) {
                u.hash = '';
                internalLinks.push(u.toString().replace(/\/$/, ''));
            }
        } catch { /* ignore */ }
    });

    const { mainContentText, wordCount } = extractMainContentFromHtml(html, finalUrl);

    const data = {
        url: finalUrl,
        title,
        meta_description: metaDesc,
        h1: h1s.first().text().trim() || null,
        h1_count: h1s.length,
        h2_count: h2s.length,
        h3_count: h3s.length,
        heading_list: headingList,
        canonical,
        viewport_present: viewport,
        robots_content: robots,
        has_faq_schema: hasFaqSchema,
        has_json_ld: hasJsonLd,
        og_title: ogTitle,
        og_description: ogDesc,
        og_image: ogImage,
        internal_links: [...new Set(internalLinks)],
        table_count: $('table').length,
        json_ld_date_modified: jsonLdDateModified,
        json_ld_date_published: jsonLdDatePublished,
        meta_article_modified: metaArticleModified,
        meta_og_updated: metaOgUpdated,
        meta_article_published: metaArticlePublished,
    };

    return finalizeData({ ...data, html }, mainContentText, wordCount, rawLastModifiedHeader);
}

function parseIsoDate(dateStr: string | null | undefined): string | null {
    if (!dateStr) return null;
    const ts = Date.parse(dateStr);
    if (!isNaN(ts)) {
        return new Date(ts).toISOString();
    }
    return null;
}

const VISIBLE_PUBLISHED_DATE_RE =
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b/i;

function extractVisiblePublishedDate(html: string): string | null {
    const $ = cheerio.load(html);
    const heroText = ($('main').text() || $('article').text() || $('body').text()).slice(0, 3000);
    const heroMatch = heroText.match(VISIBLE_PUBLISHED_DATE_RE);
    if (heroMatch) {
        const parsed = parseIsoDate(heroMatch[0]);
        if (parsed) return parsed;
    }
    const selectors = [
        'time[datetime]',
        '[class*="publish"] time[datetime]',
        '[class*="post-date"] time[datetime]',
        '.posted-on time[datetime]',
        '.entry-date[datetime]',
        '.entry-date',
        '[class*="blog-date"]',
    ];
    for (const sel of selectors) {
        const el = $(sel).first();
        if (!el.length) continue;
        const dt = el.attr('datetime') || el.text().trim();
        const parsed = parseIsoDate(dt || undefined);
        if (parsed) return parsed;
    }
    const match = heroText.match(VISIBLE_PUBLISHED_DATE_RE);
    if (match) return parseIsoDate(match[0]);
    return null;
}

function finalizeData(data: any, mainContentText: string, wordCount: number, rawLastModifiedHeader: string | null = null): PageData {
    const { html: rawHtml, ...pageFields } = data;

    const sentences = mainContentText.split(/[.!?]+/).map(s => s.trim()).filter(s => s.length > 0);
    const quotableSentences = sentences.filter(s => {
        const words = s.split(/\s+/);
        return words.length >= 15 && words.length <= 40 && /[\d%]|stats/i.test(s);
    });

    const definitionLikes = sentences.filter(s => /^(.*)\s+(is|are|is a|is an)\s+(.*)$/i.test(s));
    const questionHeadings = (pageFields.heading_list || []).filter((h: string) => /^(What|How|Why|When|Where|Who|Which|Can|Is|Are|Does|Do)/i.test(h));

    let publishedAtStr = pageFields.json_ld_date_published || pageFields.meta_article_published;
    let publishedFromVisible = false;
    const visibleDate = rawHtml ? extractVisiblePublishedDate(rawHtml) : null;
    let isBlogPost = false;
    try {
        isBlogPost = isBlogPostPath(new URL(pageFields.url).pathname);
    } catch {
        /* ignore */
    }
    if (isBlogPost && visibleDate) {
        publishedAtStr = visibleDate;
        publishedFromVisible = true;
    } else if (!publishedAtStr && visibleDate) {
        publishedAtStr = visibleDate;
        publishedFromVisible = true;
    }
    const published_at = parseIsoDate(publishedAtStr);

    let lastModifiedAtStr: string | null = null;
    let date_source: string | null = null;

    if (pageFields.json_ld_date_modified) {
        lastModifiedAtStr = pageFields.json_ld_date_modified;
        date_source = 'json_ld';
    } else if (pageFields.meta_article_modified || pageFields.meta_og_updated) {
        lastModifiedAtStr = pageFields.meta_article_modified || pageFields.meta_og_updated;
        date_source = 'meta_tag';
    } else if (rawLastModifiedHeader) {
        lastModifiedAtStr = rawLastModifiedHeader;
        date_source = 'http_header';
    }

    const last_modified_at = parseIsoDate(lastModifiedAtStr);
    if (!last_modified_at && !published_at) {
        date_source = 'none';
    } else if (publishedFromVisible && published_at) {
        date_source = 'visible_text';
    }

    return {
        ...pageFields,
        page_type: getPageType(pageFields.url),
        title_length: pageFields.title?.length || 0,
        meta_description_length: pageFields.meta_description?.length || 0,
        word_count: wordCount,
        main_content_text: mainContentText.slice(0, 4000),
        quotable_sentence_count: quotableSentences.length,
        definition_like_count: definitionLikes.length,
        question_heading_count: questionHeadings.length,
        last_modified_at,
        published_at,
        date_source,
        raw_last_modified_header: rawLastModifiedHeader || null,
    };
}

function getPageType(url: string): string {
    try {
        const u = new URL(url);
        const p = u.pathname.toLowerCase();
        
        if (/^\/(blog|articles|resources)(\/|$)/.test(p)) return 'blog';
        if (/^\/(tool|tools|product)(\/|$)/.test(p)) return 'tool';
        if (/^\/(about|contact|careers|team)(\/|$)/.test(p)) return 'company';
        if (/^\/(case-study|case-studies)(\/|$)/.test(p)) return 'case_study';
        if (/^\/(services|service)(\/|$)/.test(p)) return 'service';
        if (/^\/pricing(\/|$)/.test(p)) return 'pricing';
        
        return 'other';
    } catch {
        return 'other';
    }
}

/**
 * Heuristic to detect if a page is a SPA (Single Page Application) 
 * or missing content that requires JS rendering.
 */
export function isProbablyDynamic(html: string): boolean {
    const trimmed = html.trim();
    if (trimmed.startsWith('<?xml') || trimmed.includes('<urlset') || trimmed.includes('<sitemapindex')) {
        return false;
    }

    const $ = cheerio.load(html);
    const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
    const linkCount = $('a').length;

    // 1. Check for empty main content areas (allow nav-heavy static sites with body copy)
    const mainText =
        $('main').text().trim() ||
        $('article').text().trim() ||
        $('#content').text().trim() ||
        bodyText;
    if (mainText.length < 50 && linkCount < 5 && bodyText.length < 200) {
        return true;
    }

    // 2. Check for common SPA mounting points with no content
    const rootNodes = ['#root', '#__next', '#app', '[data-reactroot]'];
    for (const selector of rootNodes) {
        const el = $(selector);
        if (el.length > 0 && el.text().trim().length === 0 && bodyText.length < 200) {
            return true;
        }
    }

    // 3. Check for obvious "JavaScript required" messages
    const lowerHtml = html.toLowerCase();
    if (lowerHtml.includes('javascript is required') || lowerHtml.includes('enable javascript')) {
        return true;
    }

    return false;
}