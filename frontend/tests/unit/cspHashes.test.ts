import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { allowedScriptHashes, cspHashProblems, inlineScriptHashes } from '../../plugins/cspHashes';

const hashOf = (body: string) =>
  `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`;

const SCRIPT = "\n      document.documentElement.dataset.theme = 'dark';\n    ";
const HTML = `<head><script>${SCRIPT}</script></head>`;

const nginxConf = (scriptSrc: string) =>
  `# script-src mentioned in a comment\n\tadd_header Content-Security-Policy "default-src 'self'; script-src ${scriptSrc}; object-src 'none'" always;`;

test('hashes inline scripts byte for byte, whitespace included', () => {
  assert.deepEqual(inlineScriptHashes(HTML), [hashOf(SCRIPT)]);
  assert.notDeepEqual(inlineScriptHashes(`<script>${SCRIPT.trim()}</script>`), [hashOf(SCRIPT)]);
});

test('skips scripts that never run inline', () => {
  const html = [
    '<script type="module" crossorigin src="/assets/index.js"></script>',
    '<script type="application/ld+json">{"@context":"https://schema.org"}</script>',
  ].join('\n');
  assert.deepEqual(inlineScriptHashes(html), []);
  assert.deepEqual(inlineScriptHashes('<script type="module">run()</script>'), [hashOf('run()')]);
});

test("reads hashes from the CSP header's script-src only", () => {
  const hash = hashOf('a');
  assert.deepEqual(allowedScriptHashes(nginxConf(`'self' ${hash}`)), [hash]);
  assert.deepEqual(allowedScriptHashes(nginxConf("'self'")), []);
  assert.throws(() => allowedScriptHashes('add_header X-Frame-Options "DENY";'), /script-src/);
});

test('reports missing and stale hashes', () => {
  assert.deepEqual(cspHashProblems(HTML, nginxConf(`'self' ${hashOf(SCRIPT)}`)), []);

  const [missing] = cspHashProblems(HTML, nginxConf("'self'"));
  assert.match(missing, /needs 'sha256-/);

  const stale = hashOf('old');
  assert.deepEqual(cspHashProblems('<head></head>', nginxConf(`'self' ${stale}`)), [
    `script-src allows ${stale}, which no inline script has`,
  ]);
});
