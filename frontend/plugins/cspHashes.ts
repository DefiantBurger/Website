// Inline scripts run only if the CSP's script-src lists their hash. The CSP lives in the
// Nginx config, which ships through Terraform rather than with releases, so the build
// fails when the two disagree instead of shipping a script the browser would block.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const EXECUTABLE_TYPES = new Set(['', 'module', 'text/javascript']);

/** CSP hash sources (`'sha256-...'`) for the inline scripts a browser would run. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const [, attrs = '', body] of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
    const type = /\btype=["']?([^"'\s>]*)/.exec(attrs)?.[1].toLowerCase() ?? '';
    // Data blocks (JSON-LD) never run, and scripts with src are covered by 'self'.
    if (/\bsrc=/.test(attrs) || !EXECUTABLE_TYPES.has(type)) {
      continue;
    }
    hashes.push(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  }
  return hashes;
}

/** The hash sources in the script-src of the config's Content-Security-Policy header. */
export function allowedScriptHashes(nginxConf: string): string[] {
  const scriptSrc = /Content-Security-Policy\s+"[^"]*?script-src([^;"]*)/.exec(nginxConf)?.[1];
  if (scriptSrc === undefined) {
    throw new Error('csp-hashes: no Content-Security-Policy script-src in the Nginx config');
  }
  return scriptSrc.match(/'sha256-[A-Za-z0-9+/=]+'/g) ?? [];
}

/** Problems with `html`'s inline scripts against `nginxConf`'s CSP; empty when they match. */
export function cspHashProblems(html: string, nginxConf: string): string[] {
  const used = inlineScriptHashes(html);
  const allowed = allowedScriptHashes(nginxConf);
  return [
    ...used
      .filter((hash) => !allowed.includes(hash))
      .map((hash) => `an inline script needs ${hash} in script-src`),
    ...allowed
      .filter((hash) => !used.includes(hash))
      .map((hash) => `script-src allows ${hash}, which no inline script has`),
  ];
}

export function cspHashes(nginxConfPath: string): Plugin {
  return {
    name: 'csp-hashes',
    apply: 'build',
    transformIndexHtml: {
      // After Vite's own changes, so this checks the HTML that ships.
      order: 'post',
      handler(html) {
        const problems = cspHashProblems(html, readFileSync(nginxConfPath, 'utf8'));
        if (problems.length > 0) {
          throw new Error(
            `csp-hashes: index.html and ${nginxConfPath} disagree:\n  ${problems.join('\n  ')}\n` +
              'Update the CSP, then apply it alongside the deploy (RUNBOOK.md#apply-vm-config-changes).',
          );
        }
        return html;
      },
    },
  };
}
