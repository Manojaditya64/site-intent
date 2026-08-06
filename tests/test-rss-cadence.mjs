import { parseRssCadence } from '../dist/rss-cadence.js';

const sample = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Carrot Blog</title>
    <lastBuildDate>Thu, 12 Jun 2026 12:00:00 GMT</lastBuildDate>
    <item>
      <title>Future of Visual Field</title>
      <link>https://carrot.io/blog/future-of-visual-field-loss-staging/</link>
      <pubDate>Tue, 10 Jun 2026 08:00:00 GMT</pubDate>
      <description>Glaucoma staging article.</description>
    </item>
    <item>
      <title>Older Post</title>
      <link>https://carrot.io/blog/older/</link>
      <pubDate>Mon, 02 Jun 2026 08:00:00 GMT</pubDate>
      <description>Older article.</description>
    </item>
  </channel>
</rss>`;

const parsed = parseRssCadence(sample);
if (!parsed) {
    console.error('FAIL: parse returned null');
    process.exit(1);
}
if (parsed.last_post_date !== new Date('Tue, 10 Jun 2026 08:00:00 GMT').toISOString()) {
    console.error('FAIL: expected newest item date Jun 10, got', parsed.last_post_date);
    process.exit(1);
}
if (parsed.recent_items.length !== 2) {
    console.error('FAIL: expected 2 recent items', parsed.recent_items);
    process.exit(1);
}
if (!parsed.recent_items[0].title?.includes('Future')) {
    console.error('FAIL: newest item first', parsed.recent_items[0]);
    process.exit(1);
}
if (!parsed.recent_items[0].description) {
    console.error('FAIL: missing description');
    process.exit(1);
}

const emptyDates = parseRssCadence(`<rss><channel><lastBuildDate>Thu, 12 Jun 2026 12:00:00 GMT</lastBuildDate><item><title>X</title></item></channel></rss>`);
if (emptyDates?.last_post_date !== null) {
    console.error('FAIL: should not use channel date when items lack dates', emptyDates);
    process.exit(1);
}

console.log(JSON.stringify({ ok: true, last_post_date: parsed.last_post_date, items: parsed.recent_items.length }));
