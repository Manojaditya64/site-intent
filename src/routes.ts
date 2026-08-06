import { createPlaywrightRouter, Dataset } from 'crawlee';
import { extractPageData, extractPageDataCheerio, isProbablyDynamic } from './extractors.js';
import { isExcludedUrl } from './exclusions.js';
import { openDynamicQueue } from './dynamic-queue.js';
import { isIntentProfile } from './crawl-profile.js';
import { handleIntentPage } from './intent-handler.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const router: any = createPlaywrightRouter();

// ─── Audit profile (legacy BFS) ─────────────────────────────────────────────

router.addHandler('START', async (ctx) => {
    const { enqueueLinks, page, log, request, $, response } = ctx;
    if (isIntentProfile(request.userData?.crawl_profile)) {
        await handleIntentPage(ctx);
        return;
    }

    const currentUrl = request.loadedUrl || request.url;
    log.info(`Processing start URL: ${currentUrl}`);

    if (isExcludedUrl(currentUrl)) {
        log.info(`[EXCLUDED] Skipping: ${currentUrl}`);
        return;
    }

    const { same_domain_only, mode, is_dynamic } = request.userData;

    if (!is_dynamic && mode === 'auto' && $) {
        const html = $.html();
        if (isProbablyDynamic(html)) {
            log.info(`Dynamic site detected via auto-mode. Handing off to Playwright: ${request.url}`);
            const dynamicQueue = await openDynamicQueue();
            await dynamicQueue.addRequest({
                url: request.url,
                label: 'START',
                userData: { ...request.userData, is_dynamic: true },
                uniqueKey: `${request.url}_DYNAMIC`,
            });
            return;
        }
    }

    let lastModifiedHeader: string | null = null;
    if (response) {
        if (typeof response.headers === 'function') {
            const hdrs = response.headers();
            lastModifiedHeader = hdrs['last-modified'] || hdrs['Last-Modified'] || null;
        } else if (response.headers) {
            lastModifiedHeader =
                (response.headers['last-modified'] || response.headers['Last-Modified']) as string || null;
        }
    }

    let data;
    if (is_dynamic && page) {
        data = await extractPageData(page, request.loadedUrl, lastModifiedHeader);
    } else if ($) {
        data = await extractPageDataCheerio($.html(), request.loadedUrl, lastModifiedHeader);
    }

    if (data) await Dataset.pushData(data);

    await enqueueLinks({
        strategy: same_domain_only ? 'same-domain' : 'all',
        label: 'DETAIL',
        userData: { ...request.userData, is_dynamic: is_dynamic || false },
    });
});

router.addHandler('SITEMAP', async ({ enqueueLinks, log, request }) => {
    log.info(`Processing sitemap: ${request.url}`);
    const { same_domain_only, mode, is_dynamic } = request.userData;

    await enqueueLinks({
        label: 'DETAIL',
        userData: { same_domain_only, mode, is_dynamic },
    });
});

router.addHandler('DETAIL', async (ctx) => {
    const { page, log, request, enqueueLinks, $, response } = ctx;
    if (isIntentProfile(request.userData?.crawl_profile)) {
        await handleIntentPage(ctx);
        return;
    }

    const currentUrl = request.loadedUrl || request.url;

    if (isExcludedUrl(currentUrl)) {
        log.info(`[EXCLUDED] Skipping: ${currentUrl}`);
        return;
    }

    log.info(`Processing detail page: ${currentUrl}`);
    const { same_domain_only, mode, is_dynamic } = request.userData;

    if (!is_dynamic && mode === 'auto' && $) {
        const html = $.html();
        if (isProbablyDynamic(html)) {
            log.info(`Dynamic page detected. Handing off to Playwright: ${request.url}`);
            const dynamicQueue = await openDynamicQueue();
            await dynamicQueue.addRequest({
                url: request.url,
                label: 'DETAIL',
                userData: { ...request.userData, is_dynamic: true },
                uniqueKey: `${request.url}_DYNAMIC`,
            });
            return;
        }
    }

    let lastModifiedHeader: string | null = null;
    if (response) {
        if (typeof response.headers === 'function') {
            const hdrs = response.headers();
            lastModifiedHeader = hdrs['last-modified'] || hdrs['Last-Modified'] || null;
        } else if (response.headers) {
            lastModifiedHeader =
                (response.headers['last-modified'] || response.headers['Last-Modified']) as string || null;
        }
    }

    let data;
    if (is_dynamic && page) {
        data = await extractPageData(page, request.loadedUrl, lastModifiedHeader);
    } else if ($) {
        data = await extractPageDataCheerio($.html(), request.loadedUrl, lastModifiedHeader);
    }

    if (data) await Dataset.pushData(data);

    await enqueueLinks({
        strategy: same_domain_only ? 'same-domain' : 'all',
        label: 'DETAIL',
        userData: { ...request.userData, is_dynamic: is_dynamic || false },
    });
});

router.addDefaultHandler(async (ctx) => {
    if (isIntentProfile(ctx.request.userData?.crawl_profile)) {
        await handleIntentPage(ctx);
    }
});
