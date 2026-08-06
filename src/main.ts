/**
 * Apify actor: Site-intent scraper + legacy audit crawl.
 */

import { PlaywrightCrawler, log } from '@crawlee/playwright';
import { CheerioCrawler } from '@crawlee/cheerio';
import { Request, RequestQueue } from 'crawlee';
import { Actor } from 'apify';
import { router } from './routes.js';
import {
    buildAllSeedsForDomains,
    mergeSeedLists,
    seedsFromStartUrls,
    type SeedRequest,
} from './domains.js';
import { DEFAULT_HTTP_USER_AGENT } from './http-user-agent.js';
import { isIntentProfile, normalizeCrawlProfile } from './crawl-profile.js';
import { openDynamicQueue } from './dynamic-queue.js';
import {
    finalizeAllPendingDomains,
    getDomainMeta,
    handleIntentRequestFailure,
    initDomainMeta,
    setTrackedDomains,
} from './intent-state.js';

export interface ActorInput {
    crawl_profile?: 'intent' | 'zelitho' | 'audit';
    domains?: string[];
    start_urls?: string[];
    start_url?: string;
    max_pages?: number;
    max_post_pages?: number;
    max_urls_per_domain?: number;
    include_careers?: boolean;
    discover_from_home?: boolean;
    parse_rss?: boolean;
    fetch_sitemap?: boolean;
    same_domain_only?: boolean;
    mode?: 'auto' | 'fast' | 'headless';
}

process.env.APIFY_SYSTEM_INFO_INTERVAL_MILLIS = '0';
await Actor.init();

const input = await Actor.getInput<ActorInput>();
if (!input) throw new Error('Input is missing!');

const crawl_profile = normalizeCrawlProfile(input.crawl_profile);
const mode = input.mode ?? 'auto';
const max_post_pages = input.max_post_pages ?? 4;
const max_urls_per_domain = input.max_urls_per_domain ?? 16;
const include_careers = input.include_careers !== false;
const discover_from_home = input.discover_from_home !== false;
const parse_rss = input.parse_rss !== false;
const fetch_sitemap = input.fetch_sitemap !== false;
const same_domain_only = input.same_domain_only !== false;

const proxyConfiguration = await Actor.createProxyConfiguration();
const defaultQueue = await Actor.openRequestQueue();
const dynamicQueue = await openDynamicQueue();

function estimateCheerioMaxRequests(seeds: SeedRequest[]): number {
    const domains = new Set(seeds.map((s) => s.domain));
    // Seeds + per-domain discovery, posts, RSS, and sitemap child fetches
    return Math.ceil(
        seeds.length + domains.size * (max_urls_per_domain + max_post_pages + 4),
    );
}

function estimatePlaywrightMaxRequests(seeds: SeedRequest[]): number {
    const domains = new Set(seeds.map((s) => s.domain));
    // Dynamic handoffs only — separate budget so Cheerio is not starved
    return Math.max(5, domains.size * 4);
}

type CrawlerSource = {
    requestQueue: RequestQueue;
    seedRequests?: InstanceType<typeof Request>[];
};

async function intentFailedHandler(request: InstanceType<typeof Request>): Promise<void> {
    const ud = request.userData as {
        domain?: string;
        url_role?: string;
        crawl_profile?: string;
    };
    if (isIntentProfile(ud.crawl_profile) && ud.domain && ud.url_role) {
        await handleIntentRequestFailure(
            ud.domain,
            ud.url_role as import('./domains.js').UrlRole,
            request.userData as Record<string, unknown>,
            request.url,
        );
    }
}

function buildPlaywrightCrawler(
    requestQueue: RequestQueue,
    maxRequests?: number,
): PlaywrightCrawler {
    return new PlaywrightCrawler({
        proxyConfiguration,
        ...(maxRequests ? { maxRequestsPerCrawl: maxRequests } : {}),
        requestQueue,
        requestHandler: router,
        requestHandlerTimeoutSecs: 60,
        navigationTimeoutSecs: 60,
        maxConcurrency: 5,
        launchContext: {
            userAgent: DEFAULT_HTTP_USER_AGENT,
            launchOptions: { args: ['--disable-gpu'] },
        },
        preNavigationHooks: [
            async (crawlingContext, gotoOptions) => {
                gotoOptions.waitUntil = 'domcontentloaded';
                await crawlingContext.blockRequests();
            },
        ],
        failedRequestHandler: async ({ request }) => {
            await intentFailedHandler(request);
        },
    });
}

async function runCrawlers(
    cheerioMaxRequests: number,
    playwrightMaxRequests: number,
    source: CrawlerSource,
): Promise<void> {
    const { requestQueue, seedRequests } = source;

    const cheerioCrawler = new CheerioCrawler({
        proxyConfiguration,
        maxRequestsPerCrawl: cheerioMaxRequests > 0 ? cheerioMaxRequests : undefined,
        minConcurrency: 1,
        requestQueue,
        requestHandler: router as never,
        maxConcurrency: 10,
        additionalMimeTypes: ['text/xml', 'application/xml'],
        failedRequestHandler: async ({ request }) => {
            await intentFailedHandler(request);
        },
    });

    log.info(
        `Starting crawler in profile=${crawl_profile} mode=${mode} (cheerioMax≈${cheerioMaxRequests}, playwrightMax≈${playwrightMaxRequests})`,
    );

    if (mode === 'headless') {
        const playwrightCrawler = buildPlaywrightCrawler(requestQueue, cheerioMaxRequests);
        await (seedRequests?.length
            ? playwrightCrawler.run(seedRequests)
            : playwrightCrawler.run());
    } else if (mode === 'fast') {
        await (seedRequests?.length ? cheerioCrawler.run(seedRequests) : cheerioCrawler.run());
    } else {
        await (seedRequests?.length ? cheerioCrawler.run(seedRequests) : cheerioCrawler.run());

        // Dynamic home/blog pages enqueue discovered URLs on intentQueue while Playwright
        // runs on dynamicQueue — alternate until both queues are drained.
        const intentQueue = source.requestQueue;
        const dynQueue = await openDynamicQueue();
        for (let round = 0; round < 5; round++) {
            const dynPending = (await dynQueue.getInfo())?.pendingRequestCount ?? 0;
            if (dynPending > 0) {
                await buildPlaywrightCrawler(dynQueue, playwrightMaxRequests).run();
            }

            const intentPending = (await intentQueue.getInfo())?.pendingRequestCount ?? 0;
            if (intentPending > 0) {
                await cheerioCrawler.run();
            }

            const dynAfter = (await dynQueue.getInfo())?.pendingRequestCount ?? 0;
            const intentAfter = (await intentQueue.getInfo())?.pendingRequestCount ?? 0;
            if (dynAfter === 0 && intentAfter === 0) break;
        }
    }
}

if (crawl_profile === 'intent') {
    const domainInputs = input.domains ?? [];
    const urlInputs = (input.start_urls ?? []).map((u) =>
        typeof u === 'string' ? u : (u as { url?: string }).url || '',
    );

    const fromDomains = buildAllSeedsForDomains(domainInputs, {
        fetchSitemap: fetch_sitemap,
        includeCareers: include_careers,
    });
    const fromUrls = seedsFromStartUrls(urlInputs.filter(Boolean));
    const seeds = mergeSeedLists(fromDomains, fromUrls);

    if (seeds.length === 0) {
        throw new Error('Intent profile requires non-empty domains[] and/or start_urls[].');
    }

    const trackedDomains = [...new Set(seeds.map((s) => s.domain))];
    await setTrackedDomains(trackedDomains);

    const countByDomain = new Map<string, number>();
    for (const s of seeds) {
        countByDomain.set(s.domain, (countByDomain.get(s.domain) || 0) + 1);
    }
    for (const [domain, count] of countByDomain) {
        await initDomainMeta(domain, count, max_urls_per_domain);
    }

    const baseUserData = {
        crawl_profile: 'intent' as const,
        mode,
        is_dynamic: mode === 'headless',
        max_post_pages,
        max_urls_per_domain,
        same_domain_only,
        discover_from_home,
        parse_rss,
        fetch_sitemap,
        include_careers,
    };

    const intentQueue = await Actor.openRequestQueue();
    const seedRequests = seeds.map(
        (seed) =>
            new Request({
                url: seed.url,
                uniqueKey: `seed:${seed.domain}:${seed.url_role}:${seed.url}`,
                label: 'START',
                userData: {
                    ...baseUserData,
                    domain: seed.domain,
                    url_role: seed.url_role,
                    is_seed: seed.is_seed,
                },
            }),
    );

    const cheerioMax = estimateCheerioMaxRequests(seeds);
    const playwrightMax = estimatePlaywrightMaxRequests(seeds);
    const queueInfo = await intentQueue.getInfo();
    log.info(
        `Prepared ${seeds.length} seed URLs across ${trackedDomains.length} domains (cheerioMax≈${cheerioMax}, playwrightMax≈${playwrightMax}, budget=${max_urls_per_domain}/domain, queuePending=${queueInfo?.pendingRequestCount ?? 0})`,
    );

    await runCrawlers(cheerioMax, playwrightMax, { requestQueue: intentQueue, seedRequests });

    const drainCheerio = new CheerioCrawler({
        proxyConfiguration,
        maxRequestsPerCrawl: cheerioMax > 0 ? cheerioMax : undefined,
        minConcurrency: 1,
        requestQueue: intentQueue,
        requestHandler: router as never,
        maxConcurrency: 10,
        additionalMimeTypes: ['text/xml', 'application/xml'],
        failedRequestHandler: async ({ request }) => {
            await handleIntentRequestFailure(
                request.userData.domain as string,
                request.userData.url_role as import('./domains.js').UrlRole,
                request.userData as Record<string, unknown>,
                request.url,
            );
        },
    });

    for (let drainRound = 0; drainRound < 4; drainRound++) {
        const queuePending = (await intentQueue.getInfo())?.pendingRequestCount ?? 0;
        let probePending = false;
        for (const domain of trackedDomains) {
            const meta = await getDomainMeta(domain);
            if (meta.finalized) continue;
            probePending = meta.blog_probe_urls.some(
                (probeUrl) =>
                    !meta.pages.some(
                        (p) =>
                            p.data?.url.replace(/\/$/, '') === probeUrl.replace(/\/$/, '') ||
                            (p.url_role === 'blog' && !!p.data),
                    ),
            );
            if (probePending) break;
        }
        if (queuePending === 0 && !probePending) break;
        if (queuePending > 0) {
            await drainCheerio.run();
            continue;
        }
        // Probed blog URLs not yet fetched — re-enqueue and drain once more
        for (const domain of trackedDomains) {
            const meta = await getDomainMeta(domain);
            if (meta.finalized) continue;
            for (const probeUrl of meta.blog_probe_urls) {
                const fetched = meta.pages.some(
                    (p) => p.data?.url.replace(/\/$/, '') === probeUrl.replace(/\/$/, ''),
                );
                if (!fetched) {
                    await intentQueue.addRequest({
                        url: probeUrl,
                        uniqueKey: `retry:${domain}:blog:${probeUrl}`,
                        label: 'START',
                        userData: {
                            ...baseUserData,
                            domain,
                            url_role: 'blog',
                            is_seed: false,
                        },
                    });
                }
            }
        }
        await drainCheerio.run();
    }

    await finalizeAllPendingDomains();
} else {
    const start_url = input.start_url;
    if (!start_url) {
        throw new Error('Audit profile requires start_url.');
    }

    const max_pages = input.max_pages ?? 10;
    const initialLabel = start_url.includes('sitemap') ? 'SITEMAP' : 'START';
    const userData = {
        crawl_profile: 'audit',
        same_domain_only,
        mode,
        is_dynamic: mode === 'headless',
    };

    await defaultQueue.addRequest({
        url: start_url,
        label: initialLabel,
        userData,
    });

    const cheerioCrawler = new CheerioCrawler({
        proxyConfiguration,
        maxRequestsPerCrawl: max_pages,
        requestQueue: defaultQueue,
        requestHandler: router as never,
        maxConcurrency: 10,
    });

    log.info(`Starting audit crawl mode=${mode} max_pages=${max_pages}`);

    if (mode === 'headless') {
        await buildPlaywrightCrawler(defaultQueue, max_pages).run();
    } else if (mode === 'fast') {
        await cheerioCrawler.run();
    } else {
        await cheerioCrawler.run();
        await buildPlaywrightCrawler(dynamicQueue, max_pages).run();
    }
}

await Actor.exit();
