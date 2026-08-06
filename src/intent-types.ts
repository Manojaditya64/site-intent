import type { UrlRole } from './domains.js';

export interface IntentUserData {
    crawl_profile: 'intent' | 'zelitho';
    domain: string;
    url_role: UrlRole;
    is_seed: boolean;
    mode: 'auto' | 'fast' | 'headless';
    is_dynamic?: boolean;
    max_post_pages?: number;
    max_urls_per_domain?: number;
    same_domain_only?: boolean;
    www_home_retried?: boolean;
    discover_from_home?: boolean;
    parse_rss?: boolean;
    fetch_sitemap?: boolean;
    include_careers?: boolean;
}
