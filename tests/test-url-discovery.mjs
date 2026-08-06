/** Offline tests for url-discovery and blog-posts. */
import { discoverQualificationUrls } from '../dist/url-discovery.js';
import { discoverBlogPostUrls, isBlogIndexUrl } from '../dist/blog-posts.js';
import { isBlogSitemapLoc } from '../dist/blog-paths.js';

const homeLinks = [
    'https://acme.com/pricing',
    'https://acme.com/learn/blog',
    'https://acme.com/learn/blog/my-post',
    'https://acme.com/careers',
    'https://acme.com/tag/foo',
];

const discovered = discoverQualificationUrls(
    'acme.com',
    {
        url: 'https://acme.com/',
        main_content_text: 'We are an agency for clients.',
        h1: 'Agency',
        internal_links: homeLinks,
    },
    { includeCareers: true },
);

const blog = discovered.find((d) => d.url_role === 'blog');
if (!blog || !blog.url.includes('/learn/blog')) {
    console.error('FAIL: expected nested blog discovery', discovered);
    process.exit(1);
}

if (!isBlogIndexUrl('https://acme.com/learn/blog')) {
    console.error('FAIL: isBlogIndexUrl nested path');
    process.exit(1);
}

const posts = discoverBlogPostUrls(homeLinks, 'acme.com', 2, 'https://acme.com/learn/blog');
if (!posts.some((u) => u.includes('my-post'))) {
    console.error('FAIL: nested post discovery', posts);
    process.exit(1);
}

const spotLinks = ['https://spotlight.ai/spot-blog', 'https://spotlight.ai/spot-blog/article-one'];
const spotDisc = discoverQualificationUrls(
    'spotlight.ai',
    {
        url: 'https://spotlight.ai/',
        main_content_text: 'B2B SaaS',
        h1: 'Spotlight',
        internal_links: spotLinks,
    },
    { includeCareers: false },
);
const spotBlog = spotDisc.find((d) => d.url_role === 'blog');
if (!spotBlog || !spotBlog.url.includes('/spot-blog')) {
    console.error('FAIL: spot-blog discovery', spotDisc);
    process.exit(1);
}

if (!isBlogIndexUrl('https://spotlight.ai/spot-blog')) {
    console.error('FAIL: isBlogIndexUrl spot-blog');
    process.exit(1);
}

if (isBlogIndexUrl('https://totalpartyplanner.com/catering-blog')) {
    console.error('FAIL: catering-blog should not be blog index');
    process.exit(1);
}

const subdomainDisc = discoverQualificationUrls(
    'everlogic.com',
    {
        url: 'https://everlogic.com/',
        main_content_text: 'Dealership software',
        h1: 'EverLogic',
        internal_links: ['https://blog.everlogic.com/', 'https://everlogic.com/pricing'],
    },
    { includeCareers: false },
);
const subBlog = subdomainDisc.find((d) => d.url_role === 'blog');
if (!subBlog || !subBlog.url.includes('blog.everlogic.com')) {
    console.error('FAIL: subdomain blog discovery', subdomainDisc);
    process.exit(1);
}

if (!isBlogIndexUrl('https://blog.everlogic.com/', 'everlogic.com')) {
    console.error('FAIL: blog subdomain root should be index');
    process.exit(1);
}

const cateringDisc = discoverQualificationUrls(
    'totalpartyplanner.com',
    {
        url: 'https://totalpartyplanner.com/',
        main_content_text: 'Party planning software',
        h1: 'TPP',
        internal_links: ['https://totalpartyplanner.com/catering-blog', 'https://totalpartyplanner.com/pricing'],
    },
    { includeCareers: false },
);
if (cateringDisc.some((d) => d.url_role === 'blog' && d.url.includes('catering-blog'))) {
    console.error('FAIL: catering-blog should not be discovered as blog', cateringDisc);
    process.exit(1);
}

if (!isBlogSitemapLoc('https://www.spotlight.ai/blog-posts-sitemap.xml')) {
    console.error('FAIL: blog-posts-sitemap.xml should be a blog sitemap loc');
    process.exit(1);
}
if (isBlogSitemapLoc('https://www.spotlight.ai/pages-sitemap.xml')) {
    console.error('FAIL: pages-sitemap.xml should not be a blog sitemap loc');
    process.exit(1);
}

console.log(JSON.stringify({ ok: true, blog: blog.url, spotBlog: spotBlog.url, subBlog: subBlog.url, posts }, null, 2));
