const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../../assets/css/app.css'), 'utf8');

test('defines fluid sizing and responsive mobile/tablet breakpoints', () => {
  assert.match(css, /width:\s*min\(100%\s*-\s*2rem,\s*1180px\)/);
  assert.match(css, /@media\s*\(max-width:\s*782px\)/);
  assert.match(css, /@media\s*\(max-width:\s*420px\)/);
  assert.match(css, /@media\s*\(min-width:\s*783px\)\s*and\s*\(max-width:\s*1024px\)/);
  assert.match(css, /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test('uses touch-friendly controls and avoids mobile input zoom', () => {
  assert.match(css, /min-height:\s*48px/);
  assert.match(css, /touch-action:\s*manipulation/);
  assert.match(css, /font-size:\s*16px/);
});

test('supports safe-area insets, keyboard focus and reduced motion', () => {
  assert.match(css, /env\(safe-area-inset-left\)/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test('uses scalable vector rendering for high-density screens', () => {
  assert.match(css, /min-resolution:\s*2dppx/);
  assert.match(css, /shape-rendering:\s*geometricPrecision/);
  assert.match(css, /\.pfcc-app svg/);
});

test('provides a compact dashboard variant without reducing mobile touch targets', () => {
  assert.match(css, /\.pfcc-chat-compact\s*\{/);
  assert.match(css, /\.pfcc-chat-compact \.pfcc-header\s*\{/);
  assert.match(css, /\.pfcc-chat-compact \.pfcc-card\s*\{/);
  assert.match(css, /\.pfcc-chat-compact[\s\S]*?max-width:\s*960px/);
  assert.match(css, /\.pfcc-chat-compact[\s\S]*?@media \(max-width: 782px\)/);
});
