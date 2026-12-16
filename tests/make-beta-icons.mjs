// ============================================
// Draws the beta's home-screen icons (Beta B01, item i576): today's mark (icon-512.png), recoloured
// cyan on the dark ground, with a BETA band. The letters are drawn as blocks, so no font and no
// image is fetched. Colours read from css/tokens.css (Beta B05): ground --surface-0, cyan --accent,
// text on cyan --accent-ink.
// Writes icons/beta-192.png and icons/beta-512.png (the sizes the manifest and the Apple touch icon use).
// Run: node tests/make-beta-icons.mjs
// ============================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIZES = [192, 512];
const tokensCss = fs.readFileSync(path.join(ROOT, 'css', 'tokens.css'), 'utf8');
const token = name => {
    const m = tokensCss.match(new RegExp(`${name}:\\s*(\\S+);`));
    if (!m) throw new Error('token not found: ' + name);
    return m[1];
};
const rgbOf = v => [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16));
const COLOURS = { ground: rgbOf(token('--surface-0')), cyan: rgbOf(token('--accent')), onCyan: token('--accent-ink') };
const source = 'data:image/png;base64,' + fs.readFileSync(path.join(ROOT, 'icon-512.png')).toString('base64');

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage();
fs.mkdirSync(path.join(ROOT, 'icons'), { recursive: true });
for (const size of SIZES) {
    const dataUrl = await page.evaluate(async ({ source, size, COLOURS }) => {
        const GROUND = COLOURS.ground, CYAN = COLOURS.cyan, ON_CYAN = COLOURS.onCyan;
        const img = new Image();
        img.src = source;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const g = c.getContext('2d');
        g.fillStyle = `rgb(${GROUND.join(',')})`;
        g.fillRect(0, 0, size, size);

        // The mark, scaled into the space above the band, recoloured: dark stays ground, light becomes cyan
        const markSize = Math.round(size * 0.72);
        const mc = document.createElement('canvas');
        mc.width = mc.height = markSize;
        const mg = mc.getContext('2d');
        mg.imageSmoothingQuality = 'high';
        mg.drawImage(img, 0, 0, markSize, markSize);
        const px = mg.getImageData(0, 0, markSize, markSize);
        for (let i = 0; i < px.data.length; i += 4) {
            // the source ground is near-black, not black: anything at or below 48 counts as ground
            const v = Math.max(px.data[i], px.data[i + 1], px.data[i + 2]);
            const t = Math.max(0, Math.min(1, (v - 48) / (190 - 48))) * (px.data[i + 3] / 255);
            for (let k = 0; k < 3; k++) px.data[i + k] = Math.round(GROUND[k] * (1 - t) + CYAN[k] * t);
            px.data[i + 3] = 255;
        }
        mg.putImageData(px, 0, 0);
        g.drawImage(mc, Math.round((size - markSize) / 2), Math.round(size * 0.03));

        // The BETA band across the bottom
        const bandTop = Math.round(size * 0.77);
        g.fillStyle = `rgb(${CYAN.join(',')})`;
        g.fillRect(0, bandTop, size, size - bandTop);

        // Block letters on a 5 x 7 grid
        const GLYPHS = {
            B: ['1111.', '1...1', '1...1', '1111.', '1...1', '1...1', '1111.'],
            E: ['11111', '1....', '1....', '1111.', '1....', '1....', '11111'],
            T: ['11111', '..1..', '..1..', '..1..', '..1..', '..1..', '..1..'],
            A: ['.111.', '1...1', '1...1', '11111', '1...1', '1...1', '1...1']
        };
        const word = 'BETA';
        const cell = (size - bandTop) * 0.62 / 7;
        const gap = cell * 1.6;
        const width = word.length * 5 * cell + (word.length - 1) * gap;
        let x = (size - width) / 2;
        const y = bandTop + ((size - bandTop) - 7 * cell) / 2;
        g.fillStyle = ON_CYAN;
        for (const ch of word) {
            GLYPHS[ch].forEach((row, r) => [...row].forEach((on, col) => {
                if (on !== '1') return;
                // whole pixels, so neighbouring blocks meet with no seam
                const x0 = Math.floor(x + col * cell), y0 = Math.floor(y + r * cell);
                g.fillRect(x0, y0, Math.ceil(x + (col + 1) * cell) - x0, Math.ceil(y + (r + 1) * cell) - y0);
            }));
            x += 5 * cell + gap;
        }
        return c.toDataURL('image/png');
    }, { source, size, COLOURS });
    const out = path.join(ROOT, 'icons', `beta-${size}.png`);
    fs.writeFileSync(out, Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log(`wrote icons/beta-${size}.png (${size}x${size})`);
}
await browser.close();
