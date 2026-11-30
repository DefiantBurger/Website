import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { pastedFileNames } from '../../src/lib/fileshare/pasteNames.ts';

describe('pastedFileNames', () => {
  test('numbers clipboard images, keeping their extension', () => {
    assert.deepEqual(pastedFileNames(['image.png', 'image.PNG', 'image.jpeg'], []), [
      'pasted-1.png',
      'pasted-1.PNG',
      'pasted-1.jpeg',
    ]);
    assert.deepEqual(pastedFileNames(['image.png', 'image.png'], []), [
      'pasted-1.png',
      'pasted-2.png',
    ]);
  });

  test('continues numbering past names already selected', () => {
    assert.deepEqual(pastedFileNames(['image.png'], ['pasted-1.png', 'pasted-2.png']), [
      'pasted-3.png',
    ]);
  });

  test('keeps real names unless they clash', () => {
    assert.deepEqual(pastedFileNames(['report.pdf', 'my image.png'], ['other.txt']), [
      'report.pdf',
      'my image.png',
    ]);
    assert.deepEqual(pastedFileNames(['report.pdf', 'report.pdf'], ['report.pdf']), [
      'report (2).pdf',
      'report (3).pdf',
    ]);
  });

  test('suffixes names without an extension, or with only a leading dot', () => {
    assert.deepEqual(pastedFileNames(['Makefile', '.env'], ['Makefile', '.env']), [
      'Makefile (2)',
      '.env (2)',
    ]);
  });
});
