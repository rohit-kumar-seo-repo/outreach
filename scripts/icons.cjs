// Draws the app icon, the favicon and the iPhone launch screens from one mark (src/components/logo-paths.json).
// Run it only when the mark changes: `node scripts/icons.cjs` (needs Playwright with Chromium on this machine).
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const m = JSON.parse(fs.readFileSync(path.join(root, 'src/components/logo-paths.json'), 'utf8'));
const { phones } = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/launch-screens.json'), 'utf8'));
const MIDNIGHT = '#0b1020';

const defs = `<linearGradient id="gold" gradientUnits="userSpaceOnUse" x1="250" y1="262" x2="396" y2="116"><stop offset="0" stop-color="${m.gold[0]}"/><stop offset="1" stop-color="${m.gold[1]}"/></linearGradient><linearGradient id="ring" gradientUnits="userSpaceOnUse" x1="0" y1="120" x2="0" y2="430"><stop offset="0" stop-color="${m.white[0]}"/><stop offset="1" stop-color="${m.white[1]}"/></linearGradient><radialGradient id="glow" cx="0" cy="0" r="1.05"><stop offset="0" stop-color="#4f46e5"/><stop offset="1" stop-color="#4f46e5" stop-opacity="0"/></radialGradient><radialGradient id="glow2" cx="1" cy="1.05" r=".8"><stop offset="0" stop-color="#6d28d9" stop-opacity=".6"/><stop offset="1" stop-color="#6d28d9" stop-opacity="0"/></radialGradient>`;
const stroke = (d, c, w) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const mark = stroke(m.ring, 'url(#ring)', m.ringWidth) + stroke(m.arrow, 'url(#gold)', m.arrowWidth);
const field = `<rect width="512" height="512" fill="${MIDNIGHT}"/><rect width="512" height="512" fill="url(#glow)" opacity=".85"/><rect width="512" height="512" fill="url(#glow2)"/>`;
// `scale` shrinks the mark towards the middle (Android's maskable icon crops to a circle).
const icon = ({ radius = 0, scale = 1 } = {}) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>${defs}<clipPath id="c"><rect width="512" height="512" rx="${radius}"/></clipPath></defs><g clip-path="url(#c)">${field}<g transform="translate(${256 * (1 - scale)} ${256 * (1 - scale)}) scale(${scale})">${mark}</g></g></svg>`;

async function main() {
  const pub = (f) => path.join(root, 'public', f);
  fs.writeFileSync(pub('favicon.svg'), icon({ radius: 116 }));
  const browser = await chromium.launch();
  const shoot = async (file, html, width, height, dpr = 1, transparent = false) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
    await page.setContent(`<style>*{margin:0}svg{display:block}body{background:${transparent ? 'transparent' : MIDNIGHT}}</style>${html}`);
    await page.screenshot({ path: pub(file), omitBackground: transparent });
    await page.close();
  };
  const sized = (svg, px) => svg.replace('<svg ', `<svg width="${px}" height="${px}" `);
  // iPhones round the corners themselves, so their icon is a full square without see-through corners.
  await shoot('apple-touch-icon.png', sized(icon(), 180), 180, 180);
  await shoot('icon-192.png', sized(icon({ radius: 116 }), 192), 192, 192, 1, true);
  await shoot('icon-512.png', sized(icon({ radius: 116 }), 512), 512, 512, 1, true);
  await shoot('icon-maskable-512.png', sized(icon({ scale: 0.82 }), 512), 512, 512);
  // The launch screen is the first frame of the opening animation, so one runs into the other.
  const still = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${m.openingSize}" height="${m.openingSize}"><defs>${defs}</defs>${mark}</svg>`;
  for (const [w, h, dpr] of phones) {
    await shoot(`splash/${w}x${h}@${dpr}.png`, `<div style="height:${h}px;display:grid;place-items:center">${still}</div>`, w, h, dpr);
  }
  await browser.close();
}
main();
