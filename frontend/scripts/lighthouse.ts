// Lighthouse report for every page in the site's sitemap.xml. Writes an HTML and
// JSON report per page to lighthouse-reports/<timestamp>/ and prints a score table.
// Exits 1 if any page fails to audit.
//
//   pnpm lighthouse                          # every page on production, desktop
//   pnpm lighthouse --mobile                 # mobile (default Lighthouse) settings instead
//   pnpm lighthouse /about /projects         # only these paths
//   LIGHTHOUSE_BASE_URL=http://localhost:4173 pnpm lighthouse
//
// Audits production by default: the dev server is unbundled and vite preview lacks
// Nginx's compression, caching, and CSP headers, so neither scores like the real site.
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { SITE_ORIGIN } from '../src/lib/site.ts';

// Run through pnpm dlx rather than a devDependency, to keep its large dependency tree
// out of every install. Pinned so scores stay comparable between runs.
const LIGHTHOUSE = 'lighthouse@13.7.0';
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'] as const;

const BASE_URL = (process.env.LIGHTHOUSE_BASE_URL ?? SITE_ORIGIN).replace(/\/$/, '');
const REPORTS_DIR = resolve(import.meta.dirname, '../lighthouse-reports');

type Scores = Record<(typeof CATEGORIES)[number], number | null>;
type LighthouseResult = { categories: Record<string, { score: number | null }> };

const run = promisify(execFile);

/** Paths from the target's sitemap, which lists every public page. */
async function sitemapPaths(): Promise<string[]> {
  let xml: string;
  try {
    const response = await fetch(`${BASE_URL}/sitemap.xml`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    xml = await response.text();
  } catch (error) {
    console.error(`Can't load ${BASE_URL}/sitemap.xml (${(error as Error).message}).`);
    console.error('The dev server has no sitemap; audit production or a vite preview build.');
    process.exit(2);
  }
  // Locs carry the canonical origin, which differs from BASE_URL when auditing locally.
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]).pathname);
}

function reportName(path: string): string {
  return path === '/' ? 'home' : path.replace(/^\/|\/$/g, '').replaceAll('/', '-');
}

async function audit(path: string, outBase: string, desktop: boolean): Promise<Scores> {
  const args = [
    'dlx',
    LIGHTHOUSE,
    `${BASE_URL}${path}`,
    '--quiet',
    '--chrome-flags=--headless=new',
    `--only-categories=${CATEGORIES.join(',')}`,
    '--output=html',
    '--output=json',
    `--output-path=${outBase}`,
    ...(desktop ? ['--preset=desktop'] : []),
  ];
  await run('pnpm', args, { maxBuffer: 64 * 1024 * 1024 });

  const result = JSON.parse(readFileSync(`${outBase}.report.json`, 'utf8')) as LighthouseResult;
  return Object.fromEntries(
    CATEGORIES.map((id) => {
      const score = result.categories[id]?.score;
      return [id, score == null ? null : Math.round(score * 100)];
    }),
  ) as Scores;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const desktop = !args.includes('--mobile');
  const only = args.filter((arg) => !arg.startsWith('--'));
  const paths = only.length > 0 ? only : await sitemapPaths();

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = resolve(REPORTS_DIR, `${stamp}-${desktop ? 'desktop' : 'mobile'}`);
  mkdirSync(outDir, { recursive: true });

  console.log(
    `Auditing ${paths.length} page(s) on ${BASE_URL} (${desktop ? 'desktop' : 'mobile'}).`,
  );
  const rows: { path: string; scores: Scores | null }[] = [];
  // One at a time: parallel runs compete for CPU and skew the performance scores.
  for (const [index, path] of paths.entries()) {
    process.stdout.write(`  [${index + 1}/${paths.length}] ${path} ... `);
    try {
      const scores = await audit(path, resolve(outDir, reportName(path)), desktop);
      rows.push({ path, scores });
      console.log(CATEGORIES.map((id) => scores[id] ?? '-').join(' / '));
    } catch (error) {
      rows.push({ path, scores: null });
      console.log('FAILED');
      console.error((error as { stderr?: string }).stderr?.trim() || (error as Error).message);
    }
  }

  const width = Math.max(...paths.map((path) => path.length), 4);
  console.log(`\n${'Page'.padEnd(width)}  Perf  A11y  Best  SEO`);
  for (const { path, scores } of rows) {
    const cells = CATEGORIES.map((id) => String(scores?.[id] ?? '-').padStart(4));
    console.log(`${path.padEnd(width)}  ${cells.join('  ')}`);
  }
  console.log(`\nReports: ${outDir}`);

  if (rows.some((row) => row.scores === null)) {
    process.exitCode = 1;
  }
}

await main();
