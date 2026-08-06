import { buildFallbackSeeds, wwwHostForDomain } from './domains.js';
import type { IntentUserData } from './intent-types.js';
import { enqueueIntentUrls } from './intent-state.js';

/**
 * When home fetch fails or returns no extractable data: retry www home, then www fallbacks.
 */
export async function recoverFromHomeFailure(
    ud: IntentUserData,
    currentUrl: string,
): Promise<'www_retry' | 'fallbacks' | 'none'> {
    const { domain } = ud;
    let host: string;
    try {
        host = new URL(currentUrl).hostname;
    } catch {
        host = domain;
    }

    if (host === domain && !ud.www_home_retried) {
        const wwwHome = `https://${wwwHostForDomain(domain)}/`;
        const retried = await enqueueIntentUrls(
            domain,
            [{ url: wwwHome, url_role: 'home', uniqueKey: `www-home:${domain}` }],
            { ...ud, www_home_retried: true },
        );
        if (retried > 0) return 'www_retry';
    }

    const crawlHost = host === domain ? wwwHostForDomain(domain) : host;
    const fallbacks = buildFallbackSeeds(domain, ud.include_careers !== false, crawlHost);
    const n = await enqueueIntentUrls(
        domain,
        fallbacks.map((s) => ({ url: s.url, url_role: s.url_role })),
        { ...ud },
    );
    if (n > 0) return 'fallbacks';
    return 'none';
}
