// Runs public/fileshare.sh against a mock API serving files encrypted by crypto.ts, so the
// script and the browser can't drift apart on the format.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';

import { deriveKey, encryptFile } from '../../src/lib/fileshare/crypto.ts';

const SCRIPT = resolve(import.meta.dirname, '../../public/fileshare.sh');
const ACCESS_KEY = 'apple-tiger-lemon-ocean-pilot-brick';

function which(tool: string): string | null {
  try {
    return execFileSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

const [curl, openssl] = [which('curl'), which('openssl')];
// dash is the strictest common /bin/sh, so it catches bashisms.
const shell = which('dash') ?? 'sh';
const hasTools = Boolean(curl && openssl);

interface Stored {
  record: Record<string, string | number>;
  body: Buffer;
}

function formField(body: string, name: string): string | undefined {
  return new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)\\r\\n`).exec(body)?.[1];
}

/** Just enough of /api/fileshare/ to download from. */
function mockApi(token: string, files: Stored[]): Server {
  return createServer((request, response) => {
    let body = '';
    request.setEncoding('latin1');
    request.on('data', (chunk: string) => (body += chunk));
    request.on('end', () => {
      const send = (status: number, payload: string | Buffer) => {
        response.writeHead(status).end(payload);
      };
      if (formField(body, 'token') !== token) {
        send(404, JSON.stringify({ error: 'No active files matched that access key.' }));
      } else if (request.url === '/api/fileshare/list/') {
        // Pretty-printed like Flask in debug mode; the errors are compact, as in production.
        send(200, JSON.stringify({ files: files.map((file) => file.record) }, null, 2));
      } else if (request.url === '/api/fileshare/access/') {
        const file = files.find((f) => f.record.id === formField(body, 'id'));
        if (file) {
          send(200, file.body);
        } else {
          send(404, JSON.stringify({ error: 'No active file matched that access key.' }));
        }
      } else {
        send(404, '{"error":"Not Found"}');
      }
    });
  });
}

// Needs curl and openssl.
describe.skipIf(!hasTools)('fileshare.sh', () => {
  const contents = new Map<string, Buffer>([
    ['empty.txt', Buffer.alloc(0)],
    ['résumé 日本.pdf', randomBytes(1000)],
    ['exactly one chunk.bin', randomBytes(1024 * 1024)],
    ['several chunks.bin', randomBytes(2.5 * 1024 * 1024)],
    ['taken.txt', Buffer.from('new\n')],
  ]);
  let server: Server;
  let baseUrl: string;
  let token: string;
  let work: string;
  let shims: string;

  beforeAll(async () => {
    const key = await deriveKey(ACCESS_KEY);
    token = key.token;
    const files: Stored[] = [];
    for (const [name, data] of contents) {
      const encrypted = await encryptFile(key, new Blob([new Uint8Array(data)]), name);
      files.push({
        record: {
          id: randomBytes(16).toString('hex'),
          salt: encrypted.salt,
          encryptedName: encrypted.encryptedName,
          sizeBytes: data.length,
          uploadedAt: '2026-01-01T00:00:00Z',
          expiresAt: '2026-01-01T00:10:00Z',
        },
        body: Buffer.from(await encrypted.body.arrayBuffer()),
      });
    }
    server = mockApi(token, files);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // Wrappers that log every curl and openssl argument list, to check no secret is in one.
    work = await mkdtemp(join(tmpdir(), 'fileshare-script-'));
    shims = join(work, 'bin');
    await mkdir(shims);
    for (const [tool, path] of [
      ['curl', curl],
      ['openssl', openssl],
    ] as const) {
      const shim = join(shims, tool);
      await writeFile(shim, `#!/bin/sh\nprintf '%s\\n' "$*" >>"$ARGV_LOG"\nexec ${path} "$@"\n`);
      await chmod(shim, 0o755);
    }
  });

  afterAll(async () => {
    server?.close();
    if (work) {
      await rm(work, { recursive: true, force: true });
    }
  });

  async function run(env: Record<string, string>, args: string[] = []) {
    const cwd = await mkdtemp(join(work, 'out-'));
    const argvLog = join(work, `argv-${Date.now()}.log`);
    await writeFile(argvLog, '');
    await writeFile(join(cwd, 'taken.txt'), 'old\n');
    const result = await new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
      execFile(
        shell,
        [SCRIPT, ...args],
        {
          cwd,
          env: {
            PATH: `${shims}:${process.env.PATH}`,
            FILESHARE_URL: baseUrl,
            ARGV_LOG: argvLog,
            ...env,
          },
        },
        (error, stdout, stderr) =>
          done({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr }),
      );
    });
    return { ...result, cwd, argv: await readFile(argvLog, 'utf8') };
  }

  test('downloads and decrypts every file without putting secrets in arguments', async () => {
    const { code, stderr, stdout, cwd, argv } = await run({ FILESHARE_KEY: ` ${ACCESS_KEY}\t` });
    assert.equal(code, 0, stderr);

    for (const [name, data] of contents) {
      const saved = name === 'taken.txt' ? 'taken (2).txt' : name;
      assert.deepEqual(await readFile(join(cwd, saved)), data, saved);
      assert.match(stdout, new RegExp(`saved ${saved.replace(/[()]/g, '\\$&')} \\(`));
    }
    assert.match(stdout, /saved empty\.txt \(0 B\)/);
    assert.match(stdout, /saved résumé 日本\.pdf \(1\.0 KB\)/);
    assert.equal(await readFile(join(cwd, 'taken.txt'), 'utf8'), 'old\n');
    // Nothing else, so the temporary directory was cleaned up.
    assert.equal((await readdir(cwd)).length, contents.size + 1);

    assert.ok(argv.includes('enc'), 'the argument log works');
    assert.ok(!argv.includes(ACCESS_KEY), 'access key in an argument');
    assert.ok(!argv.includes(token), 'token in an argument');
    assert.doesNotMatch(argv, /[0-9a-f]{64}/i, 'a 32-byte secret in an argument');
  });

  test('reports a wrong key', async () => {
    const { code, stderr } = await run({ FILESHARE_KEY: 'not the key' });
    assert.equal(code, 1);
    assert.match(stderr, /No files found for that key/);
  });

  test('refuses a key passed as an argument', async () => {
    const { code, stderr } = await run({}, [ACCESS_KEY]);
    assert.equal(code, 1);
    assert.match(stderr, /without arguments/);
  });
});
