import assert from 'node:assert/strict';
import { afterEach, describe, test, vi } from 'vitest';

import {
  ApiError,
  apiFetch,
  apiJson,
  apiPostJsonWithProgress,
  errorMessage,
} from '../../src/lib/api.ts';
import { postWithProgress } from '../../src/lib/postWithProgress.ts';

// Upload progress has its own tests; here it only needs to hand back a response.
vi.mock('../../src/lib/postWithProgress.ts', () => ({ postWithProgress: vi.fn() }));

function respond(status: number, body: string, contentType?: string): void {
  const headers = contentType ? { 'content-type': contentType } : undefined;
  vi.stubGlobal('fetch', async () => new Response(body, { status, headers }));
}

/** The ApiError a request rejects with. */
async function apiErrorOf(request: Promise<unknown>): Promise<ApiError> {
  const error = await request.then(
    () => assert.fail('expected the request to fail'),
    (error: unknown) => error,
  );
  assert.ok(error instanceof ApiError);
  return error;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiFetch', () => {
  test('returns 2xx responses as they are', async () => {
    respond(200, 'ok');
    assert.equal(await (await apiFetch('/api/x')).text(), 'ok');
  });

  test("uses the backend's JSON error text", async () => {
    respond(400, '{"error":"Bad key."}', 'application/json; charset=utf-8');
    const error = await apiErrorOf(apiFetch('/api/x'));
    assert.equal(error.status, 400);
    assert.equal(error.message, 'Bad key.');
  });

  test('falls back when a JSON error has no text or is malformed', async () => {
    respond(400, '{}', 'application/json');
    assert.equal((await apiErrorOf(apiFetch('/api/x'))).message, 'Request failed.');

    respond(500, '{not json', 'application/json');
    assert.equal((await apiErrorOf(apiFetch('/api/x'))).message, 'Request failed.');
  });

  test('uses short plain-text errors, trimmed and capped', async () => {
    respond(429, '  Slow down.\n', 'text/plain');
    assert.equal((await apiErrorOf(apiFetch('/api/x'))).message, 'Slow down.');

    respond(500, 'x'.repeat(500), 'Text/Plain');
    assert.equal((await apiErrorOf(apiFetch('/api/x'))).message.length, 160);
  });

  test('hides HTML and empty bodies behind a status message', async () => {
    respond(413, '<html>Nginx</html>', 'text/html');
    assert.equal((await apiErrorOf(apiFetch('/api/x'))).message, 'The upload is too large.');

    respond(503, '   ', 'text/plain');
    assert.equal(
      (await apiErrorOf(apiFetch('/api/x'))).message,
      'The service is temporarily unavailable. Please try again shortly.',
    );

    respond(418, '');
    assert.equal((await apiErrorOf(apiFetch('/api/x'))).message, 'Request failed (418).');
  });
});

describe('apiJson', () => {
  test('parses JSON bodies', async () => {
    respond(200, '{"posts":[1,2]}', 'application/json');
    assert.deepEqual(await apiJson('/api/x'), { posts: [1, 2] });
  });

  test('names the path and shows the start of a non-JSON body', async () => {
    respond(200, '<!doctype html>\n<html>\n  <head>', 'text/html');
    await assert.rejects(apiJson('/api/x'), {
      message:
        "Expected JSON from /api/x, got 'text/html'. Response starts with: <!doctype html> <html> <head>",
    });

    respond(200, 'hi');
    await assert.rejects(apiJson('/api/x'), /got 'text\/plain;charset=utf-8'/);
  });

  test('reports a missing content type as unknown', async () => {
    vi.stubGlobal('fetch', async () => {
      const response = new Response('hi');
      response.headers.delete('content-type');
      return response;
    });
    await assert.rejects(apiJson('/api/x'), /got 'unknown'/);
  });
});

describe('apiPostJsonWithProgress', () => {
  test('parses the JSON reply, and throws ApiError on a failed upload', async () => {
    const post = vi.mocked(postWithProgress);
    post.mockResolvedValueOnce(
      new Response('{"id":"abc"}', { headers: { 'content-type': 'application/json' } }),
    );
    assert.deepEqual(await apiPostJsonWithProgress('/api/files', { body: 'data' }), { id: 'abc' });

    post.mockResolvedValueOnce(
      new Response('{"error":"Too big."}', {
        status: 413,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const error = await apiErrorOf(apiPostJsonWithProgress('/api/files', { body: 'data' }));
    assert.equal(error.status, 413);
    assert.equal(error.message, 'Too big.');
  });
});

describe('errorMessage', () => {
  test("uses an Error's message and the fallback for anything else", () => {
    assert.equal(errorMessage(new ApiError(500, 'Broke.'), 'fallback'), 'Broke.');
    assert.equal(errorMessage('a string', 'fallback'), 'fallback');
  });
});
