export type IntentCrawlProfile = 'intent' | 'zelitho' | 'audit';

/** Accept legacy `zelitho` as alias for `intent`. */
export function normalizeCrawlProfile(raw: string | undefined): 'intent' | 'audit' {
    if (raw === 'audit') return 'audit';
    return 'intent';
}

export function isIntentProfile(profile: string | undefined): boolean {
    return profile === 'intent' || profile === 'zelitho';
}
