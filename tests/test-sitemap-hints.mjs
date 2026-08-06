/** Offline tests for sitemap-hints v2 (sitemap index + spot-blog paths). */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { parseSitemapHints } from '../dist/sitemap-hints.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'fixtures');

const blogPostsXml = readFileSync(join(fixtures, 'spotlight-blog-posts-sitemap.xml'), 'utf8');

// Flat urlset with spot-blog paths
const flatHints = await parseSitemapHints(blogPostsXml, 'https://www.spotlight.ai/blog-posts-sitemap.xml');
if (flatHints.blog_urls_found < 3) {
    console.error('FAIL: expected 3 blog urls in flat sitemap', flatHints);
    process.exit(1);
}
if (!flatHints.blog_index_url?.includes('/spot-blog')) {
    console.error('FAIL: expected spot-blog index', flatHints.blog_index_url);
    process.exit(1);
}
if (!flatHints.last_blog_mod) {
    console.error('FAIL: expected last_blog_mod');
    process.exit(1);
}

// Mock fetch for child sitemap during index parse
const indexXml = readFileSync(join(fixtures, 'spotlight-sitemap-index.xml'), 'utf8');
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
    if (String(url).includes('blog-posts-sitemap')) {
        return new Response(blogPostsXml, { status: 200 });
    }
    return new Response('', { status: 404 });
};

const indexHints = await parseSitemapHints(indexXml, 'https://www.spotlight.ai/sitemap.xml');
globalThis.fetch = originalFetch;

if (indexHints.child_sitemaps_fetched !== 1) {
    console.error('FAIL: expected 1 child sitemap fetched', indexHints);
    process.exit(1);
}
if (!indexHints.blog_index_url?.includes('spot-blog')) {
    console.error('FAIL: index parse blog_index_url', indexHints.blog_index_url);
    process.exit(1);
}

console.log(
    JSON.stringify(
        {
            ok: true,
            flat: {
                blog_urls_found: flatHints.blog_urls_found,
                blog_index_url: flatHints.blog_index_url,
            },
            index: {
                child_sitemaps_fetched: indexHints.child_sitemaps_fetched,
                blog_index_url: indexHints.blog_index_url,
                last_blog_mod: indexHints.last_blog_mod,
            },
        },
        null,
        2,
    ),
);
