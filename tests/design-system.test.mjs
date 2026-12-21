import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const site = new URL('../website/', import.meta.url);
const { pages } = JSON.parse(await fs.readFile(new URL('assets/tsl/pages.json', site), 'utf8'));
const css = await fs.readFile(new URL('assets/tsl/tsl.css', site), 'utf8');

test('every rebuilt page uses only the shared design system', async () => {
  assert.ok(pages.length > 0);
  for (const page of pages) {
    const html = await fs.readFile(new URL(page, site), 'utf8');
    const stylesheets = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]*>/g)].map(m => m[0].match(/href="([^"]+)"/)?.[1]);
    const local = stylesheets.filter(href => !href.startsWith('https://fonts.googleapis.com/'));
    assert.deepEqual(local, ['/assets/tsl/tsl.css'], `${page}: only the shared stylesheet`);
    assert.doesNotMatch(html, /<style[\s>]/i, `${page}: no <style> blocks`);
    assert.doesNotMatch(html, /\sstyle\s*=/i, `${page}: no style="" attributes`);
    assert.match(html, /<script type="module" src="\/assets\/tsl\/shell\.js"><\/script>/, `${page}: loads the shared shell`);
    assert.match(html, /<html lang="en">/, `${page}: language set`);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/, `${page}: phone-ready`);
    assert.match(html, /<title>[^<]+ · The Slip Lab<\/title>/, `${page}: consistent title`);
    assert.match(html, /<tsl-(sidebar|topbar)[\s>]/, `${page}: shared navigation`);
    assert.match(html, /<tsl-footer><\/tsl-footer>/, `${page}: shared footer with the gambling-help line`);
    const classes = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap(m => m[1].split(/\s+/)));
    for (const name of classes) assert.ok(css.includes(`.${name}`), `${page}: class "${name}" is not defined in tsl.css`);
  }
});

test('no edge or value language on rebuilt pages', async () => {
  // The disclaimer is the one page whose job is to deny guarantees ("No guaranteed outcomes").
  for (const page of pages.filter(page => page !== 'disclaimer.html')) {
    const text = (await fs.readFile(new URL(page, site), 'utf8')).replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(text, /\b(edge|edges|\+EV|positive EV|value bet|best value|lock of the day|guaranteed)\b/i, page);
  }
});

// WCAG contrast for the token pairs the components actually use.
const hex = name => css.match(new RegExp(`--tsl-${name}:\\s*(#[0-9A-Fa-f]{6})`))?.[1];
const luminance = color => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('text colors meet WCAG AA (4.5:1) on the surfaces they sit on', () => {
  const pairs = [
    ['ink', 'surface'], ['ink-2', 'surface'], ['ink-3', 'surface'], ['ink-3', 'bg'], ['ink-2', 'surface-muted'],
    ['accent', 'surface'], ['accent', 'accent-soft'], ['on-dark-2', 'dark'], ['on-dark-3', 'dark'], ['on-dark-link', 'dark'],
    ['good', 'good-soft'], ['warn', 'warn-soft'], ['bad', 'bad-soft']
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrast(hex(fg), hex(bg));
    assert.ok(ratio >= 4.5, `${fg} on ${bg}: ${ratio.toFixed(2)}:1`);
  }
  assert.ok(contrast('#FFFFFF', hex('accent')) >= 4.5, 'white on accent buttons');
});
