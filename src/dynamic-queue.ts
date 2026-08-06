import { Actor } from 'apify';
import type { RequestQueue } from 'crawlee';

let dynamicQueuePromise: Promise<RequestQueue> | null = null;

/**
 * Per-run Playwright handoff queue. Do NOT use a fixed name like "dynamic-queue" —
 * Apify persists named queues across runs and stale handled counts break maxRequestsPerCrawl.
 */
export async function openDynamicQueue(): Promise<RequestQueue> {
    if (!dynamicQueuePromise) {
        const runId = process.env.APIFY_ACTOR_RUN_ID || `local-${Date.now()}`;
        dynamicQueuePromise = Actor.openRequestQueue(`dynamic-${runId}`);
    }
    return dynamicQueuePromise;
}
