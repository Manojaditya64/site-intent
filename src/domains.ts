/**
 * Domain normalization and site-intent seed URL building (v2).
 */

export type UrlRole = 'home' | 'pricing' | 'blog' | 'post' | 'careers' | 'about' | 'sitemap';

export interface SeedRequest {
    url: string;
    domain: string;
    url_role: UrlRole;
    is_seed: boolean;
}

export interface BuildSeedOptions {
    fetchSitemap?: boolean;
    includeCareers?: boolean;
}

const TWO_PART_TLDS = new Set([
    'co.uk',
    'org.uk',
    'ac.uk',
    'com.au',
    'co.nz',
    'co.jp',
    'com.br',
    'com.mx',
]);

export function registrableDomain(host: string): string | null {
    const parts = host.toLowerCase().split('.').filter(Boolean);
    if (parts.length < 2) return null;
    const tail2 = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (TWO_PART_TLDS.has(tail2) && parts.length >= 3) {
        return parts.slice(-3).join('.');
    }
    return parts.slice(-2).join('.');
}

export function normalizeDomainInput(raw: string): string | null {
    let s = raw.trim().toLowerCase();
    if (!s) return null;
    if (!s.includes('://')) {
        s = `https://${s}`;
    }
    try {
        const host = new URL(s).hostname.replace(/^www\./, '');
        return registrableDomain(host) || host || null;
    } catch {
        return null;
    }
}

export function domainFromUrl(url: string): string | null {
    try {
        const host = new URL(url).hostname.replace(/^www\./, '');
        return registrableDomain(host);
    } catch {
        return null;
    }
}

function buildUrl(host: string, path: string): string {
    const normalizedHost = host.replace(/^https?:\/\//, '').replace(/\/$/, '');
    return `https://${normalizedHost}${path}`;
}

/** Initial seeds: apex + www home, optional sitemaps. Discovery fills the rest. */
export function buildSeedRequests(domain: string, options: BuildSeedOptions = {}): SeedRequest[] {
    const www = wwwHostForDomain(domain);
    const seeds: SeedRequest[] = [
        { url: buildUrl(domain, '/'), domain, url_role: 'home', is_seed: true },
        { url: buildUrl(www, '/'), domain, url_role: 'home', is_seed: true },
    ];
    if (options.fetchSitemap !== false) {
        seeds.push(
            { url: buildUrl(domain, '/sitemap.xml'), domain, url_role: 'sitemap', is_seed: true },
            { url: buildUrl(www, '/sitemap.xml'), domain, url_role: 'sitemap', is_seed: true },
        );
    }
    return seeds;
}

const BLOG_SUBDOMAIN_LABELS = ['blog', 'news', 'learn', 'resources', 'content', 'insights'];

/** True when hostname is apex, www, or a subdomain of the registrable domain. */
export function isRelatedSiteHost(hostname: string, domain: string): boolean {
    const h = hostname.replace(/^www\./, '').toLowerCase();
    const d = domain.replace(/^www\./, '').toLowerCase();
    if (h === d) return true;
    return h.endsWith(`.${d}`);
}

/** Label when host is a known content subdomain (blog.acme.com → blog). */
export function blogSubdomainLabel(hostname: string, domain: string): string | null {
    const h = hostname.replace(/^www\./, '').toLowerCase();
    const d = domain.replace(/^www\./, '').toLowerCase();
    for (const label of BLOG_SUBDOMAIN_LABELS) {
        if (h === `${label}.${d}`) return label;
    }
    return null;
}

/** Blog index probes on common subdomains (e.g. blog.everlogic.com). */
export function buildSubdomainBlogSeeds(domain: string): SeedRequest[] {
    return BLOG_SUBDOMAIN_LABELS.map((label) => ({
        url: buildUrl(`${label}.${domain}`, '/'),
        domain,
        url_role: 'blog' as const,
        is_seed: true,
    }));
}

/** Apex blog path probes when nav/sitemap do not surface a blog. */
export function buildBlogFallbackSeeds(domain: string, crawlHost?: string): SeedRequest[] {
    const host = crawlHost || domain;
    return [
        { url: buildUrl(host, '/blog'), domain, url_role: 'blog', is_seed: true },
        { url: buildUrl(host, '/spot-blog'), domain, url_role: 'blog', is_seed: true },
        { url: buildUrl(host, '/resources'), domain, url_role: 'blog', is_seed: true },
        { url: buildUrl(host, '/insights'), domain, url_role: 'blog', is_seed: true },
        { url: buildUrl(host, '/articles'), domain, url_role: 'blog', is_seed: true },
        { url: buildUrl(host, '/news'), domain, url_role: 'blog', is_seed: true },
        ...buildSubdomainBlogSeeds(domain),
    ];
}

/** When home discovery finds nothing useful. Uses crawlHost when apex fails. */
export function buildFallbackSeeds(
    domain: string,
    includeCareers = true,
    crawlHost?: string,
): SeedRequest[] {
    const host = crawlHost || domain;
    const seeds: SeedRequest[] = [
        { url: buildUrl(host, '/pricing'), domain, url_role: 'pricing', is_seed: true },
        { url: buildUrl(host, '/plans'), domain, url_role: 'pricing', is_seed: true },
        ...buildBlogFallbackSeeds(domain, host),
    ];
    if (includeCareers) {
        seeds.push(
            { url: buildUrl(host, '/careers'), domain, url_role: 'careers', is_seed: true },
            { url: buildUrl(host, '/jobs'), domain, url_role: 'careers', is_seed: true },
        );
    }
    return seeds;
}

export function wwwHostForDomain(domain: string): string {
    return domain.startsWith('www.') ? domain : `www.${domain}`;
}

export function dedupeSeeds(seeds: SeedRequest[]): SeedRequest[] {
    const seen = new Set<string>();
    const out: SeedRequest[] = [];
    for (const s of seeds) {
        let key: string;
        try {
            const u = new URL(s.url);
            u.hash = '';
            key = u.toString().replace(/\/$/, '').toLowerCase();
        } catch {
            continue;
        }
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ ...s, url: key });
    }
    return out;
}

export function buildAllSeedsForDomains(
    domains: string[],
    options: BuildSeedOptions = {},
): SeedRequest[] {
    const all: SeedRequest[] = [];
    for (const d of domains) {
        const domain = normalizeDomainInput(d);
        if (!domain) continue;
        all.push(...dedupeSeeds(buildSeedRequests(domain, options)));
    }
    return all;
}

export function seedsFromStartUrls(urls: string[]): SeedRequest[] {
    const all: SeedRequest[] = [];
    for (const raw of urls) {
        const url = raw.trim();
        if (!url) continue;
        const domain = domainFromUrl(url);
        if (!domain) continue;
        let role: UrlRole = 'home';
        try {
            const path = new URL(url).pathname.toLowerCase();
            if (/pricing|plans/.test(path)) role = 'pricing';
            else if (
                /blog|spot-blog|blog-posts|resources|articles|insights|news|library|learn|content|posts|press|newsroom/.test(
                    path,
                ) ||
                path.split('/').some((seg) => seg.includes('blog'))
            ) {
                role = 'blog';
            } else if (/careers|jobs/.test(path)) role = 'careers';
            else if (/about|company/.test(path)) role = 'about';
        } catch {
            /* keep home */
        }
        all.push({ url, domain, url_role: role, is_seed: true });
    }
    return dedupeSeeds(all);
}

export function mergeSeedLists(a: SeedRequest[], b: SeedRequest[]): SeedRequest[] {
    return dedupeSeeds([...a, ...b]);
}
