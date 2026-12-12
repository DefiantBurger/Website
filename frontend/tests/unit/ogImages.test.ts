import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { cardSvg, ogCards, renderCard, tagLine, wrapText } from '../../plugins/ogImages.ts';
import { ogImagePath, pageHeads } from '../../plugins/routeHtml.ts';
import type { ProjectSummary } from '../../src/lib/projects/types.ts';
import { OWNER_NAME } from '../../src/lib/site.ts';

const project: ProjectSummary = {
  slug: 'demo',
  title: 'Demo',
  summary: 's',
  tags: ['Svelte', 'Flask'],
  repo: '',
  demo: '',
};

describe('wrapText', () => {
  test('wraps on word boundaries', () => {
    assert.deepEqual(wrapText('aaa bbb ccc', 7, 3), ['aaa bbb', 'ccc']);
  });

  test('ends a cut line with an ellipsis, dropping trailing punctuation', () => {
    assert.deepEqual(wrapText('aaa, bbb ccc ddd', 4, 1), ['aaa…']);
  });

  test('cuts a word longer than a line', () => {
    assert.deepEqual(wrapText('abcdefghij', 5, 2), ['abcd…']);
  });
});

describe('tagLine', () => {
  test('keeps only the tags that fit', () => {
    assert.equal(tagLine(['ab', 'cd', 'ef'], 9), 'ab  ·  cd');
    assert.equal(tagLine(['toolong'], 3), '');
  });
});

describe('ogImagePath', () => {
  test('maps routes to card files', () => {
    assert.equal(ogImagePath('/'), '/og/home.png');
    assert.equal(ogImagePath('/projects/demo'), '/og/projects/demo.png');
  });
});

describe('ogCards', () => {
  const cards = ogCards([project]);

  test('makes one card per page', () => {
    assert.deepEqual(
      cards.map((card) => card.path),
      pageHeads([project]).map((page) => page.path),
    );
  });

  test("titles home with the owner's name and gives projects their tags", () => {
    assert.equal(cards.find((card) => card.path === '/')?.title, OWNER_NAME);
    assert.deepEqual(cards.find((card) => card.path === '/projects/demo')?.tags, project.tags);
  });
});

describe('cardSvg', () => {
  test('escapes text', () => {
    const svg = cardSvg({ path: '/x', title: 'A & <B>', tags: ['C"D'] });
    assert.ok(svg.includes('A &amp; &lt;B&gt;'));
    assert.ok(svg.includes('C&quot;D'));
  });

  test('shrinks a title that needs more than two lines', () => {
    const short = cardSvg({ path: '/x', title: 'Short', tags: [] });
    const long = cardSvg({ path: '/x', title: 'word '.repeat(12), tags: [] });
    assert.match(short, /font-size="84"/);
    assert.match(long, /font-size="68"/);
  });
});

test('renderCard produces a 1200x630 RGB PNG', () => {
  const png = renderCard({ path: '/', title: 'Test', tags: [] });
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  // IHDR: width, height, bit depth, and color type follow the 16-byte header.
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.equal(png[25], 2);
});
