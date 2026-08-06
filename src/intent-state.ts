import { Actor } from 'apify';
import { Dataset } from 'crawlee';
import type { PageData } from './extractors.js';
import type { UrlRole } from './domains.js';
import { buildCompanyRecord, type PageWithRole } from './intent-rollup.js';
import type { RssCadenceResult } from './rss-cadence.js';
import type { SitemapHints } from './sitemap-hints.js';

export type BlogDiscoverySource =
    | 'nav_link'
    | 'seed_fallback'
    | 'sitemap'
    | 'rss'
    | 'none';

export interface DomainMeta {
    pending: number;
    pages: PageWithRole[];
    finalized: boolean;
    urls_budget_remaining: number;
    max_urls_per_domain: number;
    discovery_done: boolean;
    blog_discovery_source: BlogDiscoverySource;
    rss: RssCadenceResult | null;
    sitemap: SitemapHints | null;
    posts_detected_on_index: number;
    preferred_host: string | null;
    blog_probe_urls: string[];
}

const DOMAIN_LIST_KEY = 'intent_domain_list';

export async function openIntentRequestQueue() {
    return Actor.openRequestQueue();
}

function metaKey(domain: string): string {
    return `intent_meta_${domain.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
}

export async function setTrackedDomains(domains: string[]): Promise<void> {
    const store = await Actor.openKeyValueStore();
    await store.setValue(DOMAIN_LIST_KEY, [...new Set(domains)]);
}

export async function initDomainMeta(
    domain: string,
    pending: number,
    maxUrlsPerDomain: number,
): Promise<void> {
    const store = await Actor.openKeyValueStore();
    const budgetAfterSeeds = Math.max(0, maxUrlsPerDomain - pending);
    await store.setValue(metaKey(domain), {
        pending,
        pages: [],
        finalized: false,
        urls_budget_remaining: budgetAfterSeeds,
        max_urls_per_domain: maxUrlsPerDomain,
        discovery_done: false,
        blog_discovery_source: 'none',
        rss: null,
        sitemap: null,
        posts_detected_on_index: 0,
        preferred_host: null,
        blog_probe_urls: [],
    });
}

async function getMeta(domain: string): Promise<DomainMeta> {
    const store = await Actor.openKeyValueStore();
    return (
        (await store.getValue<DomainMeta>(metaKey(domain))) || {
            pending: 0,
            pages: [],
            finalized: false,
            urls_budget_remaining: 0,
            max_urls_per_domain: 10,
            discovery_done: false,
            blog_discovery_source: 'none',
            rss: null,
            sitemap: null,
            posts_detected_on_index: 0,
            preferred_host: null,
            blog_probe_urls: [],
        }
    );
}

export async function getPreferredHost(domain: string): Promise<string> {
    const meta = await getMeta(domain);
    return meta.preferred_host || domain;
}

async function saveMeta(domain: string, meta: DomainMeta): Promise<void> {
    const store = await Actor.openKeyValueStore();
    await store.setValue(metaKey(domain), meta);
}

export async function tryConsumeBudget(domain: string, count: number): Promise<number> {
    const meta = await getMeta(domain);
    const allowed = Math.min(count, meta.urls_budget_remaining);
    if (allowed <= 0) return 0;
    meta.urls_budget_remaining -= allowed;
    await saveMeta(domain, meta);
    return allowed;
}

export async function addDomainPending(domain: string, delta: number): Promise<void> {
    const meta = await getMeta(domain);
    meta.pending += delta;
    await saveMeta(domain, meta);
}

export async function isDiscoveryDone(domain: string): Promise<boolean> {
    const meta = await getMeta(domain);
    return meta.discovery_done;
}

export async function patchDomainMeta(
    domain: string,
    patch: Partial<
        Pick<
            DomainMeta,
            | 'discovery_done'
            | 'blog_discovery_source'
            | 'rss'
            | 'sitemap'
            | 'posts_detected_on_index'
            | 'preferred_host'
            | 'blog_probe_urls'
        >
    >,
): Promise<void> {
    const meta = await getMeta(domain);
    Object.assign(meta, patch);
    await saveMeta(domain, meta);
}

export interface EnqueueIntentItem {
    url: string;
    url_role: UrlRole;
    uniqueKey?: string;
}

export async function getDomainMeta(domain: string): Promise<DomainMeta> {
    return getMeta(domain);
}

export async function noteBlogProbeUrl(domain: string, url: string): Promise<void> {
    const meta = await getMeta(domain);
    const norm = url.replace(/\/$/, '');
    if (!meta.blog_probe_urls.includes(norm)) {
        meta.blog_probe_urls.push(norm);
    }
    await saveMeta(domain, meta);
}

export async function enqueueIntentUrls(
    domain: string,
    items: EnqueueIntentItem[],
    baseUserData: Record<string, unknown>,
): Promise<number> {
    if (items.length === 0) return 0;

    const meta = await getMeta(domain);
    const queue = await openIntentRequestQueue();
    let enqueued = 0;

    for (const item of items) {
        if (meta.urls_budget_remaining <= 0) break;

        const uniqueKey =
            item.uniqueKey || `disc:${domain}:${item.url_role}:${item.url}`;

        await queue.addRequest({
            url: item.url,
            uniqueKey,
            label: 'START',
            userData: {
                ...baseUserData,
                domain,
                url_role: item.url_role,
                is_seed: false,
            },
        });

        if (item.url_role === 'blog') {
            const norm = item.url.replace(/\/$/, '');
            if (!meta.blog_probe_urls.includes(norm)) {
                meta.blog_probe_urls.push(norm);
            }
        }

        meta.urls_budget_remaining -= 1;
        meta.pending += 1;
        enqueued++;
    }

    await saveMeta(domain, meta);
    return enqueued;
}

export async function recordIntentPage(
    domain: string,
    url_role: UrlRole,
    data: PageData | null,
): Promise<void> {
    const meta = await getMeta(domain);
    if (meta.finalized) return;

    if (data) {
        const idx = meta.pages.findIndex((p) => p.data?.url === data.url);
        const entry: PageWithRole = { url_role, data };
        if (idx >= 0) meta.pages[idx] = entry;
        else meta.pages.push(entry);
    }

    meta.pending = Math.max(0, meta.pending - 1);
    await saveMeta(domain, meta);

    if (meta.pending === 0 && !meta.finalized) {
        const queue = await openIntentRequestQueue();
        const queuePending = (await queue.getInfo())?.pendingRequestCount ?? 0;
        const blogProbePending = meta.blog_probe_urls.some(
            (probeUrl) =>
                !meta.pages.some(
                    (p) =>
                        p.data?.url.replace(/\/$/, '') === probeUrl.replace(/\/$/, '') ||
                        (p.url_role === 'blog' && !!p.data),
                ),
        );
        if (queuePending === 0 && !blogProbePending) {
            await finalizeDomain(domain, meta);
        }
    }
}

export async function handleIntentRequestFailure(
    domain: string,
    url_role: UrlRole,
    userData: Record<string, unknown>,
    currentUrl: string,
): Promise<void> {
    if (url_role === 'home') {
        const { recoverFromHomeFailure } = await import('./intent-recovery.js');
        const result = await recoverFromHomeFailure(
            userData as unknown as import('./intent-types.js').IntentUserData,
            currentUrl,
        );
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
    await recordIntentPage(domain, url_role, null);
}

async function finalizeDomain(domain: string, meta: DomainMeta): Promise<void> {
    meta.finalized = true;
    await saveMeta(domain, meta);
    const record = buildCompanyRecord(domain, meta.pages, {
        blog_discovery_source: meta.blog_discovery_source,
        rss: meta.rss,
        sitemap: meta.sitemap,
        posts_detected_on_index: meta.posts_detected_on_index,
        blog_probe_urls: meta.blog_probe_urls,
    });
    await Dataset.pushData(record);
}

export async function finalizeAllPendingDomains(): Promise<void> {
    const store = await Actor.openKeyValueStore();
    const domains = (await store.getValue<string[]>(DOMAIN_LIST_KEY)) || [];
    const queue = await openIntentRequestQueue();
    const queuePending = (await queue.getInfo())?.pendingRequestCount ?? 0;
    if (queuePending > 0) return;

    for (const domain of domains) {
        const meta = await getMeta(domain);
        if (!meta || meta.finalized) continue;
        const blogProbePending = meta.blog_probe_urls.some(
            (probeUrl) =>
                !meta.pages.some(
                    (p) =>
                        p.data?.url.replace(/\/$/, '') === probeUrl.replace(/\/$/, '') ||
                        (p.url_role === 'blog' && !!p.data),
                ),
        );
        if (blogProbePending) continue;
        await finalizeDomain(domain, meta);
    }
}
