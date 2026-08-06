import type { PlaywrightCrawlingContext } from '@crawlee/playwright';
import { isBlogIndexUrl, normalizeBlogIndexUrl } from './blog-paths.js';
import { discoverBlogPostUrls } from './blog-posts.js';
import { extractPageData, extractPageDataCheerio, isProbablyDynamic } from './extractors.js';
import { parseSitemapHints } from './sitemap-hints.js';
import {
    fetchRssCadence,
    deriveBlogIndexFromFeedUrl,
    findFeedUrlFromHtml,
    probeWordPressFeed,
} from './rss-cadence.js';
import { isJunkContentPage } from './exclusions.js';
import { buildBlogFallbackSeeds, buildFallbackSeeds } from './domains.js';
import { discoverQualificationUrls, postsDetectedOnIndex } from './url-discovery.js';
import { recoverFromHomeFailure } from './intent-recovery.js';
import { openDynamicQueue } from './dynamic-queue.js';
import type { IntentUserData } from './intent-types.js';
import {
    addDomainPending,
    enqueueIntentUrls,
    getDomainMeta,
    isDiscoveryDone,
    noteBlogProbeUrl,
    patchDomainMeta,
    recordIntentPage,
    tryConsumeBudget,
} from './intent-state.js';

export type { IntentUserData } from './intent-types.js';

async function ensureWordPressFeed(ud: IntentUserData, pageUrl: string): Promise<void> {
    if (ud.parse_rss === false) return;
    const meta = await getDomainMeta(ud.domain);
    if (meta.rss) return;

    const budget = await tryConsumeBudget(ud.domain, 1);
    if (budget < 1) return;

    const rss = await probeWordPressFeed(pageUrl);
    if (!rss) return;

    await patchDomainMeta(ud.domain, { rss });

    const maxPosts = ud.max_post_pages ?? 4;
    const rssPostUrls = rss.recent_items
        .map((item) => item.url)
        .filter((url): url is string => !!url)
        .slice(0, maxPosts);
    if (rssPostUrls.length > 0) {
        const allowed = await tryConsumeBudget(ud.domain, rssPostUrls.length);
        const toEnqueue = rssPostUrls.slice(0, allowed);
        if (toEnqueue.length > 0) {
            await enqueueIntentUrls(
                ud.domain,
                toEnqueue.map((url) => ({ url, url_role: 'post' as const })),
                { ...ud },
            );
        }
    }

    const blogIndex = deriveBlogIndexFromFeedUrl(rss.feed_url);
    if (blogIndex) {
        await noteBlogProbeUrl(ud.domain, blogIndex);
        const enqueued = await enqueueIntentUrls(
            ud.domain,
            [{ url: blogIndex, url_role: 'blog' }],
            { ...ud },
        );
        if (enqueued > 0) {
            await patchDomainMeta(ud.domain, { blog_discovery_source: 'rss' });
        }
    }
}

function getLastModifiedHeader(response: unknown): string | null {
    if (!response || typeof response !== 'object') return null;
    const r = response as { headers?: unknown };
    if (typeof r.headers === 'function') {
        const hdrs = (r.headers as () => Record<string, string>)();
        return hdrs['last-modified'] || hdrs['Last-Modified'] || null;
    }
    if (r.headers && typeof r.headers === 'object') {
        const h = r.headers as Record<string, string>;
        return h['last-modified'] || h['Last-Modified'] || null;
    }
    return null;
}

async function runHomeDiscovery(ud: IntentUserData, data: import('./extractors.js').PageData): Promise<void> {
    const { domain, include_careers = true, discover_from_home = true } = ud;
    const baseUserData = { ...ud };

    const discovered = discover_from_home
        ? discoverQualificationUrls(domain, data, { includeCareers: include_careers })
        : [];

    let crawlHost = domain;
    try {
        crawlHost = new URL(data.url).hostname;
    } catch {
        /* keep domain */
    }

    let enqueued = 0;
    if (discovered.length > 0) {
        enqueued = await enqueueIntentUrls(
            domain,
            discovered.map((d) => ({ url: d.url, url_role: d.url_role })),
            baseUserData,
        );
        const blogDiscovered = discovered.find((d) => d.url_role === 'blog');
        if (blogDiscovered) {
            await noteBlogProbeUrl(domain, blogDiscovered.url);
            if (enqueued > 0) {
                await patchDomainMeta(domain, {
                    discovery_done: true,
                    blog_discovery_source: 'nav_link',
                });
            }
        } else if (enqueued > 0) {
            await patchDomainMeta(domain, { discovery_done: true });
        }
    }

    await ensureWordPressFeed(ud, `https://${domain}/`);

    const hasBlogDiscovered = discovered.some((d) => d.url_role === 'blog');
    if (!hasBlogDiscovered) {
        const blogSubProbe = `https://blog.${domain}/`;
        const blogSubEnqueued = await enqueueIntentUrls(
            domain,
            [{ url: blogSubProbe, url_role: 'blog' }],
            baseUserData,
        );
        if (blogSubEnqueued > 0) enqueued += blogSubEnqueued;
    }

    if (!hasBlogDiscovered) {
        const blogSeeds = buildBlogFallbackSeeds(domain, crawlHost);
        const blogEnqueued = await enqueueIntentUrls(
            domain,
            blogSeeds.map((s) => ({ url: s.url, url_role: s.url_role })),
            baseUserData,
        );
        if (blogEnqueued > 0) {
            enqueued += blogEnqueued;
            await patchDomainMeta(domain, { blog_discovery_source: 'seed_fallback' });
        }
    }

    if (enqueued === 0) {
        const fallbacks = buildFallbackSeeds(domain, include_careers, crawlHost);
        const fallbackEnqueued = await enqueueIntentUrls(
            domain,
            fallbacks.map((s) => ({ url: s.url, url_role: s.url_role })),
            baseUserData,
        );
        if (fallbackEnqueued > 0) {
            await patchDomainMeta(domain, { blog_discovery_source: 'seed_fallback' });
        }
    }
    await patchDomainMeta(domain, { discovery_done: true });
}
async function maybeFetchRss(ud: IntentUserData, html: string, pageUrl: string): Promise<void> {
    if (ud.parse_rss === false) return;
    const budget = await tryConsumeBudget(ud.domain, 1);
    if (budget < 1) return;

    let feedUrl = findFeedUrlFromHtml(html, pageUrl);
    let rss = feedUrl ? await fetchRssCadence(feedUrl) : null;
    if (!rss) rss = await probeWordPressFeed(pageUrl);
    if (!rss) return;
    feedUrl = rss.feed_url;

    await patchDomainMeta(ud.domain, { rss });

    const blogIndex = deriveBlogIndexFromFeedUrl(feedUrl);
    if (blogIndex) {
        const { noteBlogProbeUrl } = await import('./intent-state.js');
        await noteBlogProbeUrl(ud.domain, blogIndex);
    }

    const maxPosts = ud.max_post_pages ?? 4;
    const rssPostUrls = rss.recent_items
        .map((item) => item.url)
        .filter((url): url is string => !!url)
        .slice(0, maxPosts);
    if (rssPostUrls.length > 0) {
        const allowed = await tryConsumeBudget(ud.domain, rssPostUrls.length);
        const toEnqueue = rssPostUrls.slice(0, allowed);
        if (toEnqueue.length > 0) {
            await enqueueIntentUrls(
                ud.domain,
                toEnqueue.map((url) => ({ url, url_role: 'post' as const })),
                { ...ud },
            );
        }
    }

    if (!blogIndex) return;

    const enqueued = await enqueueIntentUrls(
        ud.domain,
        [{ url: blogIndex, url_role: 'blog' }],
        { ...ud },
    );
    if (enqueued > 0) {
        await patchDomainMeta(ud.domain, { blog_discovery_source: 'rss' });
    }
}
async function enqueueBlogPosts(
    ud: IntentUserData,
    data: import('./extractors.js').PageData,
    currentUrl: string,
): Promise<void> {
    const { domain, max_post_pages = 4 } = ud;
    if (max_post_pages <= 0 || !isBlogIndexUrl(currentUrl, domain)) return;

    const postUrls = discoverBlogPostUrls(
        data.internal_links,
        domain,
        max_post_pages,
        currentUrl,
    );
    if (postUrls.length === 0) return;

    const allowed = await tryConsumeBudget(domain, postUrls.length);
    const toEnqueue = postUrls.slice(0, allowed);
    if (toEnqueue.length === 0) return;

    await enqueueIntentUrls(
        domain,
        toEnqueue.map((url) => ({ url, url_role: 'post' as const })),
        { ...ud },
    );

    await patchDomainMeta(domain, {
        posts_detected_on_index: postsDetectedOnIndex(data, currentUrl, domain),
    });
}

async function handleSitemapPage(
    ud: IntentUserData,
    currentUrl: string,
    xml: string,
): Promise<void> {
    const { domain, max_post_pages = 4 } = ud;
    const hints = await parseSitemapHints(xml, currentUrl);
    await patchDomainMeta(domain, { sitemap: hints });

    const toEnqueue: Array<{ url: string; url_role: 'blog' | 'post' }> = [];

    if (hints.blog_index_url) {
        toEnqueue.push({ url: hints.blog_index_url, url_role: 'blog' });
    }

    for (const postUrl of hints.sample_post_urls || []) {
        if (toEnqueue.filter((x) => x.url_role === 'post').length >= max_post_pages) break;
        toEnqueue.push({ url: postUrl, url_role: 'post' });
    }

    if (toEnqueue.length > 0) {
        const n = await enqueueIntentUrls(domain, toEnqueue, { ...ud });
        if (n > 0 && hints.blog_index_url) {
            await patchDomainMeta(domain, { blog_discovery_source: 'sitemap' });
        }
    }
}

export async function handleIntentPage(ctx: PlaywrightCrawlingContext): Promise<void> {
    const { request, page, log, $, response } = ctx;
    const currentUrl = request.loadedUrl || request.url;
    const ud = request.userData as IntentUserData;
    const { domain, url_role, mode, is_dynamic } = ud;

    log.info(`[intent] ${url_role} ${currentUrl}`);

    if (!is_dynamic && mode === 'auto' && $ && url_role !== 'sitemap') {
        const html = ($ as { html: () => string }).html();
        if (isProbablyDynamic(html)) {
            log.info(`Dynamic page — hand off to Playwright: ${currentUrl}`);
            const dynamicQueue = await openDynamicQueue();
            await addDomainPending(domain, 1);
            await dynamicQueue.addRequest({
                url: request.url,
                label: 'START',
                userData: { ...request.userData, is_dynamic: true },
                uniqueKey: `${request.url}_DYNAMIC`,
            });
            return;
        }
    }

    if (url_role === 'sitemap') {
        let xml = '';
        try {
            if ($) xml = ($ as { html: () => string }).html();
            else if (page) xml = await page.content();
        } catch {
            /* empty */
        }
        await handleSitemapPage(ud, currentUrl, xml);
        await recordIntentPage(domain, url_role, null);
        return;
    }

    let data: import('./extractors.js').PageData | null = null;
    let pageHtml = '';
    try {
        const lastModifiedHeader = getLastModifiedHeader(response);
        if (is_dynamic && page) {
            pageHtml = await page.content();
            data = await extractPageData(page, currentUrl, lastModifiedHeader);
        } else if ($) {
            pageHtml = ($ as { html: () => string }).html();
            data = await extractPageDataCheerio(pageHtml, currentUrl, lastModifiedHeader);
        }
        if (data && pageHtml) {
            if (url_role === 'home' || url_role === 'blog') {
                await maybeFetchRss(ud, pageHtml, currentUrl);
            }
        }
    } catch (err) {
        log.warning(`Extract failed for ${currentUrl}: ${err}`);
    }

    if (data && isJunkContentPage(data)) {
        log.info(`[intent] Junk/blocked page skipped: ${currentUrl}`);
        data = null;
    }

    if (url_role === 'home' && data) {
        try {
            const host = new URL(data.url).hostname;
            await patchDomainMeta(domain, { preferred_host: host });
        } catch {
            /* ignore */
        }
        if (!(await isDiscoveryDone(domain))) {
            await runHomeDiscovery(ud, data);
        }
    } else if (url_role === 'home' && !data) {
        const result = await recoverFromHomeFailure(ud, currentUrl);
        if (result === 'www_retry') {
            await recordIntentPage(domain, url_role, null);
            return;
        }
        if (result === 'fallbacks') {
            await patchDomainMeta(domain, {
                discovery_done: true,
                blog_discovery_source: 'seed_fallback',
            });
        }
    }

    if (url_role === 'blog' && data) {
        if (!isBlogIndexUrl(currentUrl, domain)) {
            const indexUrl = normalizeBlogIndexUrl(currentUrl, domain);
            const currentNorm = currentUrl.replace(/\/$/, '');
            if (indexUrl.replace(/\/$/, '') !== currentNorm) {
                const allowed = await tryConsumeBudget(domain, 1);
                if (allowed > 0) {
                    await enqueueIntentUrls(
                        domain,
                        [{ url: indexUrl, url_role: 'blog' }],
                        { ...ud },
                    );
                }
            }
        }
        await patchDomainMeta(domain, {
            posts_detected_on_index: postsDetectedOnIndex(data, currentUrl, domain),
        });
        await enqueueBlogPosts(ud, data, currentUrl);
    }

    await recordIntentPage(domain, url_role, data);
}
