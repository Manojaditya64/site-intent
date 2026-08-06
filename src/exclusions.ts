export const EXCLUDED_PATHS = [
    '/privacy',
    '/privacy-policy',
    '/privacy-notice',
    '/privacy-statement',
    '/data-privacy',
    '/personal-information',
    '/cookie-policy',
    '/cookies',
    '/cookie-settings',
    '/cookie-preferences',
    '/consent',
    '/terms',
    '/terms-of-use',
    '/terms-of-service',
    '/terms-and-conditions',
    '/tos',
    '/legal',
    '/legal-notice',
    '/imprint',
    '/impressum',
    '/disclaimer',
    '/gdpr',
    '/ccpa',
    '/cpra',
    '/data-protection',
    '/datenschutz',
    '/eu-privacy',
    '/consumer-privacy',
    '/accessibility',
    '/a11y',
    '/wcag',
    '/security',
    '/security-practices',
    '/vulnerability-disclosure',
    '/responsible-disclosure',
    '/subprocessors',
    '/dpa',
    '/data-processing-agreement',
    '/acceptable-use',
    '/aup',
    '/modern-slavery',
    '/transparency',
    '/login',
    '/log-in',
    '/signin',
    '/sign-in',
    '/signup',
    '/sign-up',
    '/register',
    '/registration',
    '/create-account',
    '/join',
    '/account',
    '/my-account',
    '/profile',
    '/settings',
    '/account-settings',
    '/password',
    '/forgot-password',
    '/reset-password',
    '/email-verification',
    '/verify-email',
    '/magic-link',
    '/sso',
    '/oauth',
    '/logout',
    '/log-out',
    '/signout',
    '/sign-out',
    '/invite',
    '/invitation',
    '/onboarding',
    '/pricing',
    '/plans',
    '/billing',
    '/checkout',
    '/pay',
    '/payment',
    '/payment-methods',
    '/invoices',
    '/subscription',
    '/subscribe',
    '/cancel-subscription',
    '/upgrade',
    '/downgrade',
    '/refund',
    '/refund-policy',
    '/shipping-policy',
    '/returns',
    '/warranty',
    '/cart',
    '/basket',
    '/thank-you',
    '/order-received',
    '/order-confirmation',
    '/orders',
    '/my-orders',
    '/shop',
    '/products',
    '/collections',
    '/collection',
    '/contact',
    '/contact-us',
    '/support',
    '/help',
    '/help-center',
    '/knowledge-base',
    '/kb',
    '/status',
    '/status-page',
    '/changelog',
    '/releases',
    '/about',
    '/about-us',
    '/company',
    '/team',
    '/leadership',
    '/careers',
    '/jobs',
    '/open-positions',
    '/press',
    '/media',
    '/newsroom',
    '/partners',
    '/partnerships',
    '/affiliates',
    '/referral',
    '/investors',
    '/news',
    '/updates',
    '/category',
    '/categories',
    '/tag',
    '/tags',
    '/topics',
    '/topic',
    '/author',
    '/authors',
    '/archive',
    '/archives',
    '/page',
    '/paged',
    '/feed',
    '/feeds',
    '/rss',
    '/atom',
    '/sitemap',
    '/sitemap.xml',
    '/sitemap_index.xml',
    '/robots.txt',
    '/humans.txt',
    '/security.txt',
    '/.well-known',
    '/search',
    '/404',
    '/410',
    '/error',
    '/maintenance',
    '/offline',
    '/coming-soon',
    '/thanks',
    '/confirmation',
    '/success',
    '/unsubscribe',
    '/preferences',
    '/email-preferences',
    '/newsletter',
    '/subscribe-confirm',
    '/safeguarding',
    '/complaints',
    '/whistleblowing',
    '/ethics',
    '/code-of-conduct',
    '/coc'
];

export const EXCLUDED_REGEXES = EXCLUDED_PATHS.map(path => {
    // Escape special regex characters in the path
    const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Match the path at the end of the pathname, ignoring case and optional trailing slash / query strings
    return new RegExp(`${escapedPath}\\/?(\\?.*)?$`, 'i');
});

export function isExcludedUrl(url: string): boolean {
    try {
        const urlObj = new URL(url);
        // We evaluate against the full url to leverage regex
        return EXCLUDED_REGEXES.some(regex => regex.test(urlObj.href));
    } catch {
        // If URL parsing fails, don't exclude it to be safe
        return false;
    }
}

/** Paths we never follow when discovering blog posts from an index page. */
const DISCOVERED_POST_DENY =
    /\/(tag|tags|category|categories|author|authors|archive|archives|page\/\d|feed|rss|atom)(\/|$)/i;

/**
 * Audit BFS crawl exclusion (includes pricing, careers, etc.).
 * Intent-profile seeded URLs bypass this — use only for discovered blog post links.
 */
export function isDiscoveredUrlExcluded(url: string): boolean {
    try {
        const { pathname } = new URL(url);
        if (/\/cdn-cgi\//i.test(pathname) || /email-protection/i.test(pathname)) return true;
        if (DISCOVERED_POST_DENY.test(pathname)) return true;
        if (/^\/(login|signup|cart|checkout|account)(\/|$)/i.test(pathname)) return true;
        if (/^\/(tools|tool|feature|features)(\/|$)/i.test(pathname)) return true;
        return false;
    } catch {
        return true;
    }
}

/** Cloudflare shields, error pages, etc. — not real site content. */
export function isJunkContentPage(data: {
    url: string;
    title: string | null;
    h1: string | null;
    robots_content: string | null;
}): boolean {
    const url = data.url.toLowerCase();
    if (/\/cdn-cgi\//i.test(url) || /email-protection/i.test(url)) return true;
    const title = (data.title || '').toLowerCase();
    const h1 = (data.h1 || '').toLowerCase();
    if (title.includes('email protection') || h1.includes('email protection')) return true;
    if (/cloudflare/i.test(title) && /unable to access/i.test(h1)) return true;
    if (data.robots_content?.toLowerCase().includes('noindex') && h1.includes('email protection')) {
        return true;
    }
    return false;
}

/** Soft 404 / placeholder pages (pricing links that 404, etc.). */
export function isThinOrErrorPage(data: {
    title: string | null;
    h1: string | null;
    main_content_text: string;
    word_count: number;
}): boolean {
    const blob = `${data.title || ''} ${data.h1 || ''} ${data.main_content_text || ''}`.toLowerCase();
    if ((data.word_count || 0) < 80 && /404|page not found|not found|error/i.test(blob)) {
        return true;
    }
    if ((data.word_count || 0) < 40) return true;
    return false;
}