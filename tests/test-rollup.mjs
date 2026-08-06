/** Sanity checks for intent-rollup (no network). */
import { buildCompanyRecord } from '../dist/intent-rollup.js';

const basePage = {
    page_type: 'other',
    title_length: 0,
    meta_description_length: 0,
    h1_count: 1,
    h2_count: 0,
    h3_count: 0,
    heading_list: [],
    canonical: null,
    viewport_present: true,
    robots_content: null,
    has_faq_schema: false,
    has_json_ld: false,
    og_title: null,
    og_description: null,
    og_image: null,
    internal_links: [],
    quotable_sentence_count: 0,
    definition_like_count: 0,
    question_heading_count: 0,
    table_count: 0,
    last_modified_at: null,
    published_at: null,
    date_source: 'none',
    raw_last_modified_header: null,
};

const auxNone = {
    blog_discovery_source: 'nav_link',
    rss: null,
    sitemap: null,
    posts_detected_on_index: 0,
};

const record = buildCompanyRecord(
    'example.com',
    [
        {
            url_role: 'home',
            data: {
                ...basePage,
                url: 'https://example.com/',
                title: 'Example',
                h1: 'Grow with content',
                meta_description: 'B2B SaaS for AI search visibility',
                word_count: 400,
                main_content_text: 'We help marketing teams publish SEO content faster.',
                internal_links: ['https://example.com/blog', 'https://example.com/pricing'],
                og_image: 'https://example.com/wp-content/uploads/x.png',
            },
        },
        {
            url_role: 'pricing',
            data: {
                ...basePage,
                url: 'https://example.com/pricing',
                page_type: 'pricing',
                title: 'Pricing',
                h1: 'Plans',
                word_count: 200,
                main_content_text: 'Start free trial. Enterprise plan available.',
            },
        },
    ],
    auxNone,
);

if (!record.qualify_ready) {
    console.error('FAIL: basic qualify_ready');
    process.exit(1);
}

const oldRssDate = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
const nested = buildCompanyRecord(
    'nested.io',
    [
        {
            url_role: 'home',
            data: {
                ...basePage,
                url: 'https://nested.io/',
                title: 'Nested',
                h1: 'Platform',
                word_count: 300,
                main_content_text: 'SaaS platform.',
                internal_links: ['https://nested.io/learn/blog'],
            },
        },
        {
            url_role: 'blog',
            data: {
                ...basePage,
                url: 'https://nested.io/learn/blog',
                title: 'Blog',
                h1: 'Insights',
                word_count: 500,
                main_content_text: 'Latest articles.',
                internal_links: ['https://nested.io/learn/blog/post-one'],
            },
        },
        {
            url_role: 'post',
            data: {
                ...basePage,
                url: 'https://nested.io/learn/blog/post-one',
                title: 'Post',
                h1: 'Hello',
                word_count: 800,
                main_content_text: 'Article body.',
                published_at: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString(),
            },
        },
    ],
    {
        blog_discovery_source: 'nav_link',
        rss: { feed_url: 'https://nested.io/feed', last_post_date: oldRssDate, posts_last_90d: 3 },
        sitemap: {
            last_blog_mod: oldRssDate,
            blog_urls_found: 12,
            blog_index_url: null,
            child_sitemaps_fetched: 0,
            sample_post_urls: [],
        },
        posts_detected_on_index: 5,
    },
);

if (nested.blog_url !== 'https://nested.io/learn/blog') {
    console.error('FAIL: nested blog_url', nested.blog_url);
    process.exit(1);
}
if (nested.blog_cadence_band !== 'active') {
    console.error('FAIL: expected active cadence from RSS', nested.blog_cadence_band);
    process.exit(1);
}

const sitemapOnly = buildCompanyRecord(
    'spotlight.ai',
    [],
    {
        blog_discovery_source: 'sitemap',
        rss: null,
        sitemap: {
            last_blog_mod: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString(),
            blog_urls_found: 5,
            blog_index_url: 'https://www.spotlight.ai/spot-blog',
            child_sitemaps_fetched: 1,
            sample_post_urls: [
                'https://www.spotlight.ai/spot-blog/post-a',
                'https://www.spotlight.ai/spot-blog/post-b',
            ],
        },
        posts_detected_on_index: 0,
    },
);

if (!sitemapOnly.has_blog) {
    console.error('FAIL: sitemap-only should set has_blog', sitemapOnly);
    process.exit(1);
}
if (sitemapOnly.pre_segment !== 'blog_stall') {
    console.error('FAIL: expected blog_stall from sitemap dates', sitemapOnly.pre_segment);
    process.exit(1);
}
if (sitemapOnly.blog_url !== 'https://www.spotlight.ai/spot-blog') {
    console.error('FAIL: sitemap blog_url', sitemapOnly.blog_url);
    process.exit(1);
}

const hubOnly = buildCompanyRecord(
    'voapps.com',
    [
        {
            url_role: 'home',
            data: {
                ...basePage,
                url: 'https://www.voapps.com/',
                title: 'VoApps',
                h1: 'Transform customer communication with DirectDrop Voicemail',
                meta_description: 'Ringless voicemail platform for call centers.',
                word_count: 400,
                main_content_text:
                    'DirectDrop Voicemail platform for call centers. Our clients see more callbacks.',
                internal_links: ['https://www.voapps.com/resources'],
            },
        },
        {
            url_role: 'blog',
            data: {
                ...basePage,
                url: 'https://www.voapps.com/resources',
                title: 'Resources',
                h1: 'Resources',
                word_count: 350,
                main_content_text: 'Case studies and product guides.',
                internal_links: [
                    'https://www.voapps.com/resources',
                    'https://www.voapps.com/pricing',
                ],
                last_modified_at: new Date().toISOString(),
                date_source: 'http_header',
            },
        },
    ],
    { ...auxNone, blog_discovery_source: 'nav_link', posts_detected_on_index: 0 },
);

if (hubOnly.has_blog) {
    console.error('FAIL: hub-only should not set has_blog', hubOnly);
    process.exit(1);
}
if (hubOnly.pre_segment !== 'no_blog') {
    console.error('FAIL: expected no_blog segment', hubOnly.pre_segment);
    process.exit(1);
}

const staleRssOnly = buildCompanyRecord(
    'everlogic.com',
    [],
    {
        blog_discovery_source: 'rss',
        rss: {
            feed_url: 'https://blog.everlogic.com/feed',
            last_post_date: new Date('2022-02-28T15:08:32.000Z').toISOString(),
            posts_last_90d: 0,
        },
        sitemap: null,
        posts_detected_on_index: 0,
    },
);

if (!staleRssOnly.has_blog) {
    console.error('FAIL: stale RSS should still set has_blog', staleRssOnly);
    process.exit(1);
}
if (!staleRssOnly.blog_url?.startsWith('https://blog.everlogic.com')) {
    console.error('FAIL: RSS blog_url', staleRssOnly.blog_url);
    process.exit(1);
}
if (staleRssOnly.pre_segment !== 'blog_stall') {
    console.error('FAIL: expected blog_stall from stale RSS', staleRssOnly.pre_segment);
    process.exit(1);
}

const spinnsolPost = buildCompanyRecord(
    'spinnsol.com',
    [
        {
            url_role: 'blog',
            data: {
                ...basePage,
                url: 'https://spinnsol.com/news/lifting-equipment-engineers-association-leea/',
                title: 'LEEA',
                h1: 'LEEA',
                word_count: 400,
                main_content_text: 'Association article body.',
                internal_links: [],
            },
        },
    ],
    {
        blog_discovery_source: 'nav_link',
        rss: {
            feed_url: 'https://spinnsol.com/feed',
            last_post_date: '2022-01-31T15:28:00.000Z',
            posts_last_90d: 0,
        },
        sitemap: null,
        posts_detected_on_index: 16,
    },
);

if (spinnsolPost.blog_url !== 'https://spinnsol.com/news') {
    console.error('FAIL: spinnsol blog_url should be index', spinnsolPost.blog_url);
    process.exit(1);
}

const runloyalBlog = buildCompanyRecord(
    'runloyal.com',
    [
        {
            url_role: 'home',
            data: {
                ...basePage,
                url: 'https://runloyal.com/',
                title: 'RunLoyal',
                h1: 'Pet software',
                word_count: 300,
                main_content_text: 'Pet business software platform.',
                internal_links: ['https://www.runloyal.com/petcare/blog/'],
            },
        },
        {
            url_role: 'blog',
            data: {
                ...basePage,
                url: 'https://www.runloyal.com/petcare/blog/',
                title: 'Blog',
                h1: 'Blog',
                word_count: 250,
                main_content_text:
                    'How Pet Care Facilities Predict Busy Seasons. June 11, 2026 What Pet Parents Expect.',
                internal_links: [],
            },
        },
    ],
    { ...auxNone, posts_detected_on_index: 0 },
);

if (!runloyalBlog.has_blog) {
    console.error('FAIL: runloyal should detect blog from dated index', runloyalBlog);
    process.exit(1);
}

const runloyalHomeOnly = buildCompanyRecord(
    'runloyal.com',
    [
        {
            url_role: 'home',
            data: {
                ...basePage,
                url: 'https://runloyal.com/',
                title: 'RunLoyal',
                h1: 'Pet software',
                word_count: 400,
                main_content_text:
                    'How Pet Care Facilities Predict Busy Seasons Using Data. June 11, 2026 What Pet Parents Expect.',
                internal_links: ['https://www.runloyal.com/petcare/blog/'],
            },
        },
    ],
    { ...auxNone, blog_discovery_source: 'nav_link', posts_detected_on_index: 0 },
);

if (!runloyalHomeOnly.has_blog) {
    console.error('FAIL: runloyal home-only should detect blog', runloyalHomeOnly);
    process.exit(1);
}
if (!runloyalHomeOnly.blog_url?.includes('/petcare/blog')) {
    console.error('FAIL: runloyal home-only blog_url', runloyalHomeOnly.blog_url);
    process.exit(1);
}

const touchpointApexFeed = buildCompanyRecord(
    'touchpointsoftware.com',
    [
        {
            url_role: 'home',
            data: {
                ...basePage,
                url: 'https://www.touchpointsoftware.com/',
                title: 'TouchPoint',
                h1: 'Church software',
                word_count: 400,
                main_content_text: 'Enterprise church management software.',
                internal_links: ['https://www.touchpointsoftware.com/blog/'],
            },
        },
    ],
    {
        blog_discovery_source: 'rss',
        rss: {
            feed_url: 'https://www.touchpointsoftware.com/feed',
            last_post_date: new Date('2026-06-04T17:04:30.000Z').toISOString(),
            posts_last_90d: 3,
        },
        sitemap: null,
        posts_detected_on_index: 0,
    },
);

if (!touchpointApexFeed.blog_url?.includes('/blog')) {
    console.error('FAIL: touchpoint should prefer /blog over apex feed', touchpointApexFeed.blog_url);
    process.exit(1);
}

const touchpointResourcesBlog = buildCompanyRecord(
    'touchpointsoftware.com',
    [
        {
            url_role: 'blog',
            data: {
                ...basePage,
                url: 'https://www.touchpointsoftware.com/church-management-resources/',
                title: 'Resources',
                h1: 'Church management resources',
                word_count: 400,
                main_content_text: 'Articles and guides for church leaders.',
                internal_links: [],
            },
        },
    ],
    {
        blog_discovery_source: 'nav_link',
        rss: {
            feed_url: 'https://www.touchpointsoftware.com/feed',
            last_post_date: new Date('2026-06-04T17:04:30.000Z').toISOString(),
            posts_last_90d: 3,
        },
        sitemap: null,
        posts_detected_on_index: 0,
    },
);

if (!touchpointResourcesBlog.blog_url?.includes('church-management-resources')) {
    console.error('FAIL: touchpoint resources blog_url', touchpointResourcesBlog.blog_url);
    process.exit(1);
}

const touchpointProbeOnly = buildCompanyRecord(
    'touchpointsoftware.com',
    [],
    {
        blog_discovery_source: 'nav_link',
        rss: {
            feed_url: 'https://www.touchpointsoftware.com/feed',
            last_post_date: new Date('2026-06-04T17:04:30.000Z').toISOString(),
            posts_last_90d: 3,
        },
        sitemap: null,
        posts_detected_on_index: 0,
        blog_probe_urls: ['https://www.touchpointsoftware.com/church-management-resources'],
    },
);

if (!touchpointProbeOnly.blog_url?.includes('church-management-resources')) {
    console.error('FAIL: touchpoint probe-only blog_url', touchpointProbeOnly.blog_url);
    process.exit(1);
}

console.log(
    JSON.stringify(
        {
            basic: { qualify_ready: record.qualify_ready, segment: record.pre_segment },
            nested: { blog_url: nested.blog_url, cadence: nested.blog_cadence_band },
            sitemapOnly: {
                has_blog: sitemapOnly.has_blog,
                pre_segment: sitemapOnly.pre_segment,
                blog_url: sitemapOnly.blog_url,
            },
            hubOnly: { has_blog: hubOnly.has_blog, segment: hubOnly.pre_segment },
            staleRssOnly: {
                has_blog: staleRssOnly.has_blog,
                blog_url: staleRssOnly.blog_url,
                pre_segment: staleRssOnly.pre_segment,
            },
            spinnsolPost: { blog_url: spinnsolPost.blog_url },
            runloyalBlog: { has_blog: runloyalBlog.has_blog, segment: runloyalBlog.pre_segment },
            runloyalHomeOnly: {
                has_blog: runloyalHomeOnly.has_blog,
                blog_url: runloyalHomeOnly.blog_url,
            },
            touchpointApexFeed: { blog_url: touchpointApexFeed.blog_url },
            touchpointResourcesBlog: { blog_url: touchpointResourcesBlog.blog_url },
            touchpointProbeOnly: { blog_url: touchpointProbeOnly.blog_url },
        },
        null,
        2,
    ),
);
