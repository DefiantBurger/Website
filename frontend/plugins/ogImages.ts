// Open Graph images: a 1200x630 card per route (dark, CRT-style title), so link previews
// show which page they point to. Rendered with resvg from the fonts in og-fonts/ only,
// never system fonts, so every machine builds the same images.
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';
import type { ProjectSummary } from '../src/lib/projects/types.ts';
import { pathFor } from '../src/lib/routeDefinitions.ts';
import { encodeRgbPng } from './png.ts';
import { OWNER_NAME } from '../src/lib/site.ts';
import { OG_HEIGHT, OG_WIDTH, ogImagePath, pageHeads } from './routeHtml.ts';

const FONT_DIR = resolve(import.meta.dirname, 'og-fonts');
const FONT_FAMILY = 'IBM Plex Mono';
// Advance width of every IBM Plex Mono glyph, in em; monospace makes wrapping a character count.
const ADVANCE = 0.6;

// app.css's dark theme, always: the glow and scanlines read best on dark. icon is favicon.svg's fill.
const COLORS = {
  bg: '#0d111c',
  text: '#b8d8c5',
  muted: '#8fa89a',
  accent: '#2ebdff',
  icon: '#abaeff',
};
const FAVICON = resolve(import.meta.dirname, '../public/favicon.svg');

/** The favicon's shape (960-unit viewBox), read from its source so the card follows edits to it. */
function iconPath(): string {
  const d = /<path[^>]*\sd="([^"]+)"/.exec(readFileSync(FAVICON, 'utf8'))?.[1];
  if (!d) {
    throw new Error('og-images: no <path d="..."> in favicon.svg');
  }
  return d;
}

const MARGIN = 96;
const TEXT_WIDTH = OG_WIDTH - 2 * MARGIN;

export type OgCard = { path: string; title: string; tags: readonly string[] };

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Characters of `size`px text that fit in `width`px. */
const columns = (width: number, size: number) => Math.floor(width / (size * ADVANCE));

/** Greedy word wrap to `cols` characters and at most `maxLines`, ending in `…` if cut. */
export function wrapText(text: string, cols: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= cols || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) {
    lines.push(line);
  }
  // A single word longer than a line is cut too.
  const clip = (l: string) => (l.length > cols ? `${l.slice(0, cols - 1)}…` : l);
  if (lines.length <= maxLines) {
    return lines.map(clip);
  }
  const kept = lines.slice(0, maxLines).map(clip);
  const last = lines[maxLines - 1].slice(0, cols - 1).replace(/[\s,.;:–-]+$/, '');
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

/** As many tags as fit on one line of `cols` characters, joined by dots. */
export function tagLine(tags: readonly string[], cols: number): string {
  let line = '';
  for (const tag of tags) {
    const next = line ? `${line}  ·  ${tag}` : tag;
    if (next.length > cols) {
      break;
    }
    line = next;
  }
  return line;
}

/** Title lines and font size: large when it fits in two lines, smaller (up to three) when not. */
function titleLayout(title: string): { size: number; lines: string[] } {
  const large = wrapText(title, columns(TEXT_WIDTH, 84), 3);
  if (large.length <= 2) {
    return { size: 84, lines: large };
  }
  return { size: 68, lines: wrapText(title, columns(TEXT_WIDTH, 68), 3) };
}

/** The card's SVG. */
export function cardSvg(card: OgCard): string {
  const { size, lines } = titleLayout(card.title);
  const lineHeight = size * 1.15;
  const blockHeight = lines.length * lineHeight;
  const firstBaseline = OG_HEIGHT / 2 - blockHeight / 2 + size * 0.8;
  const title = lines
    .map(
      (l, i) =>
        `<tspan x="${MARGIN}" y="${firstBaseline + i * lineHeight}">${escapeXml(l)}</tspan>`,
    )
    .join('');
  const tags = tagLine(card.tags, columns(TEXT_WIDTH, 24));
  const breadcrumb = wrapText(`~${card.path}`, columns(TEXT_WIDTH, 26), 1)[0];
  const iconScale = 44 / 960;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" font-family="${FONT_FAMILY}">
  <defs>
    <!-- Phosphor glow: a blurred copy under the text. -->
    <filter id="glow" x="-10%" y="-30%" width="120%" height="160%">
      <feGaussianBlur stdDeviation="6" result="wide"/>
      <!-- A faint tight glow: at full strength it blurs the letters' edges. -->
      <feGaussianBlur in="SourceGraphic" stdDeviation="1.5"/>
      <feComponentTransfer result="tight"><feFuncA type="linear" slope="0.5"/></feComponentTransfer>
      <feMerge><feMergeNode in="wide"/><feMergeNode in="tight"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="glow-small" x="-5%" y="-50%" width="110%" height="200%">
      <feGaussianBlur stdDeviation="2.5"/>
      <feComponentTransfer result="blur"><feFuncA type="linear" slope="0.7"/></feComponentTransfer>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <pattern id="scanlines" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="2" fill="#000" fill-opacity="0.35"/>
    </pattern>
    <radialGradient id="vignette" cx="50%" cy="50%" r="75%">
      <stop offset="60%" stop-color="#000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000" stop-opacity="0.55"/>
    </radialGradient>
  </defs>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="${COLORS.bg}"/>
  <rect x="${MARGIN - 40}" y="${firstBaseline - size * 0.8}" width="6" height="${blockHeight}" fill="${COLORS.accent}" filter="url(#glow-small)"/>
  <text x="${MARGIN}" y="96" font-size="26" fill="${COLORS.muted}" filter="url(#glow-small)">${escapeXml(breadcrumb)}</text>
  <text font-size="${size}" font-weight="bold" letter-spacing="-1" fill="${COLORS.text}" filter="url(#glow)">${title}</text>
  <text x="${MARGIN}" y="${firstBaseline + blockHeight + 20}" font-size="24" fill="${COLORS.accent}" filter="url(#glow-small)">${escapeXml(tags)}</text>
  <g transform="translate(${MARGIN} ${OG_HEIGHT - 100}) scale(${iconScale}) translate(0 960)" filter="url(#glow-small)"><path fill="${COLORS.icon}" d="${iconPath()}"/></g>
  <text x="${MARGIN + 60}" y="${OG_HEIGHT - 68}" font-size="26" fill="${COLORS.text}" filter="url(#glow-small)">josephcicalese.com</text>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#scanlines)"/>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#vignette)"/>
</svg>`;
}

/** One card per page with a canonical URL; projects carry their tags, home is titled with the owner's name. */
export function ogCards(projects: readonly ProjectSummary[]): OgCard[] {
  const tagsByPath = new Map(
    projects.map((p) => [pathFor('projectDetail', { slug: p.slug }), p.tags]),
  );
  return pageHeads(projects).map((page) => ({
    path: page.path,
    title: page.title ?? OWNER_NAME,
    tags: tagsByPath.get(page.path) ?? [],
  }));
}

function fontFiles(): string[] {
  return readdirSync(FONT_DIR)
    .filter((f) => f.endsWith('.ttf'))
    .map((f) => resolve(FONT_DIR, f));
}

export function renderCard(card: OgCard): Buffer {
  const image = new Resvg(cardSvg(card), {
    font: { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: FONT_FAMILY },
  }).render();
  return encodeRgbPng(image.pixels, image.width, image.height);
}

/** Dev-only index of every card, full size and at roughly the width chat apps show them. */
function previewPage(cards: readonly OgCard[]): string {
  const items = cards
    .map((card) => {
      const src = escapeXml(ogImagePath(card.path));
      return `<section><h2>${escapeXml(card.path)}</h2>
      <div><img src="${src}" width="${OG_WIDTH}" height="${OG_HEIGHT}" alt="" />
      <img class="small" src="${src}" alt="" /></div></section>`;
    })
    .join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>OG cards</title>
  <style>
    body { background: #222; color: #ddd; font: 14px monospace; margin: 24px; }
    div { display: flex; gap: 24px; align-items: flex-start; flex-wrap: wrap; }
    img { max-width: 100%; height: auto; outline: 1px solid #555; }
    .small { width: 400px; }
  </style></head><body><h1>OG cards (rendered on each request)</h1>${items}</body></html>`;
}

/** Writes dist/og/<route>.png for every page; the dev server renders them on request, with an index at /og/. */
export function ogImages(readProjects: () => ProjectSummary[]): Plugin {
  return {
    name: 'og-images',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = new URL(req.url ?? '/', 'http://dev').pathname;
        if (!path.startsWith('/og/')) {
          return next();
        }
        const cards = ogCards(readProjects());
        if (path === '/og/') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(previewPage(cards));
          return;
        }
        const card = cards.find((c) => ogImagePath(c.path) === path);
        if (!card) {
          return next();
        }
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'no-store');
        res.end(renderCard(card));
      });
    },
    writeBundle(options) {
      const dist = options.dir ?? resolve(import.meta.dirname, '..', 'dist');
      for (const card of ogCards(readProjects())) {
        const file = resolve(dist, `.${ogImagePath(card.path)}`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, renderCard(card));
      }
    },
  };
}
