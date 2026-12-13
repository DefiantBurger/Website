import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';
import { cspHashes } from './plugins/cspHashes.ts';
import { devServerTiming } from './plugins/devServerTiming.ts';
import { ogImages } from './plugins/ogImages.ts';
import { precompress } from './plugins/precompress.ts';
import { projectsPlugin, readPublishedProjects } from './plugins/projects.ts';
import { routeHtml } from './plugins/routeHtml.ts';
import { SITE_ORIGIN } from './src/lib/site.ts';

const PROJECTS_DIR = resolve(import.meta.dirname, 'src/content/projects');
const NGINX_CONF = resolve(import.meta.dirname, '../infrastructure/vm/nginx.conf.tftpl');

// CI sets GITHUB_SHA; local builds ask git, and a missing repo just leaves no link.
function buildSha(): string {
  if (process.env.GITHUB_SHA) {
    return process.env.GITHUB_SHA;
  }
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

// The browser only ever calls its own origin: Nginx forwards /api to Flask in production,
// and these servers do it locally. PORT is the backend's port, as in scripts/dev.sh.
const apiProxy = { '/api': `http://localhost:${process.env.PORT ?? 5000}` };

const define = {
  __BUILD_SHA__: JSON.stringify(buildSha()),
  __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
};

// https://vite.dev/config/
export default defineConfig({
  server: { proxy: apiProxy },
  preview: { proxy: apiProxy },
  define,
  plugins: [
    svelte(),
    projectsPlugin(PROJECTS_DIR),
    routeHtml(SITE_ORIGIN, () => readPublishedProjects(PROJECTS_DIR)),
    ogImages(() => readPublishedProjects(PROJECTS_DIR)),
    cspHashes(NGINX_CONF),
    precompress(),
    devServerTiming(),
  ],
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      {
        // The HTML and asset plugins would rewrite Vitest's own test page.
        extends: false,
        define,
        plugins: [svelte(), projectsPlugin(PROJECTS_DIR)],
        test: {
          name: 'component',
          include: ['tests/component/**/*.test.ts'],
          browser: {
            enabled: true,
            headless: true,
            // The installed Chrome, as the smoke test uses; CI runners come with it.
            provider: playwright({ launchOptions: { channel: 'chrome' } }),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,svelte}', 'plugins/**/*.ts'],
      // lcov is what CI uploads to Codecov.
      reporter: ['text-summary', 'lcov'],
    },
  },
});
