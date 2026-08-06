import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractPageDataCheerio } from '../dist/extractors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(__dirname, '../scratch/spotlight.html');

if (!fs.existsSync(fixture)) {
    console.log('skip test-extractors: scratch/spotlight.html missing');
    process.exit(0);
}

const html = fs.readFileSync(fixture, 'utf8');
const data = await extractPageDataCheerio(html, 'https://www.spotlight.ai/');

assert.ok(data.title, 'expected title');
assert.ok(data.h1, 'expected h1');
assert.ok(data.word_count > 100, `expected word_count > 100, got ${data.word_count}`);
assert.ok(data.main_content_text.length > 100, 'expected main_content_text');
assert.ok(data.internal_links.length > 0, 'expected internal links');

console.log('test-extractors: spotlight.ai OK', {
    title: data.title?.slice(0, 60),
    h1: data.h1,
    word_count: data.word_count,
    links: data.internal_links.length,
});
