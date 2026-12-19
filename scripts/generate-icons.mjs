// Renders the PWA icons from public/favicon.svg. Run with: npm run icons
// The PNGs are committed, so this only needs running again when the favicon changes.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(resolve(root, 'public/favicon.svg'), 'utf8');

// The favicon is a rounded night-blue tile with the artwork on top. Platforms that
// crop the icon themselves (Android maskable, iOS home screen) need a square,
// full-bleed tile instead, with the artwork pulled in from the edges.
const tile = source.match(/<rect[^>]*\/>/);
const inner = source.match(/<svg[^>]*>([\s\S]*)<\/svg>/);
const fill = tile?.[0].match(/fill="([^"]+)"/)?.[1];
if (!tile || !inner?.[1] || !fill) throw new Error('favicon.svg no longer has the expected <rect> tile; update this script.');
const artwork = inner[1].replace(tile[0], '');

/** A square tile with the artwork scaled about the centre of the 32-unit canvas. */
const fullBleed = (scale) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${fill}"/>` +
  `<g transform="translate(16 16) scale(${scale}) translate(-16 -16)">${artwork}</g></svg>`;

const icons = [
  { file: 'icon-192.png', size: 192, svg: source },
  { file: 'icon-512.png', size: 512, svg: source },
  // Maskable: everything important stays inside the central 80% circle.
  { file: 'icon-maskable-512.png', size: 512, svg: fullBleed(0.68) },
  // iOS rounds the corners itself and paints transparency black.
  { file: 'apple-touch-icon.png', size: 180, svg: fullBleed(0.86) },
];

for (const { file, size, svg } of icons) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(resolve(root, 'public', file), png);
  console.log(`${file}  ${size}x${size}  ${png.length} bytes`);
}
