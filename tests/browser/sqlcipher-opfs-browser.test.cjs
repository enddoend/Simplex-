'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
const ENGINE = path.resolve(process.env.SQLCIPHER_ENGINE_DIR || 'build-artifacts/sqlcipher-wasm');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8'
};

function createServer() {
  return http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    let base = ROOT;
    let relative = pathname.replace(/^\/+/, '');
    if (pathname.startsWith('/engine/')) {
      base = ENGINE;
      relative = pathname.slice('/engine/'.length);
    }
    const filename = path.resolve(base, relative);
    if (!filename.startsWith(base + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    response.writeHead(200, {
      'content-type': MIME[path.extname(filename)] || 'application/octet-stream',
      'cache-control': 'no-store',
      'cross-origin-resource-policy': 'same-origin'
    });
    fs.createReadStream(filename).pipe(response);
  });
}

test('real Chromium Worker encrypts SQLCipher data in OPFS and rejects a wrong key', async (t) => {
  for (const file of ['sqlite3.mjs', 'sqlite3.wasm']) {
    assert.ok(fs.existsSync(path.join(ENGINE, file)), 'missing SQLCipher engine file: ' + file);
  }
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const origin = 'http://127.0.0.1:' + address.port;
  let browser;
  t.after(async () => {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  });

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(origin + '/tests/browser/blank.html');
  const outcome = await page.evaluate(() => new Promise((resolve, reject) => {
    const worker = new Worker('/tests/browser/sqlcipher-opfs-worker.js');
    const timeout = setTimeout(() => {
      worker.terminate();
      reject(new Error('SQLCipher OPFS Worker fixture timed out.'));
    }, 120000);
    worker.onmessage = (event) => {
      clearTimeout(timeout);
      worker.terminate();
      if (!event.data || event.data.ok !== true) {
        reject(new Error('SQLCipher OPFS fixture failed: ' + (event.data && event.data.error || 'unknown error') +
          '\n' + (event.data && event.data.stack || '')));
        return;
      }
      resolve(event.data);
    };
    worker.onerror = (event) => {
      clearTimeout(timeout);
      worker.terminate();
      reject(new Error('SQLCipher OPFS Worker error: ' + event.message));
    };
  }));
  assert.deepEqual(outcome.result.checks, {
    databaseCreatedAndClosed: true,
    ciphertextHasNoPlaintextMarker: true,
    wrongKeyRejected: true,
    correctKeyReopened: true,
    persistedFixtureCleaned: true
  });
  assert.equal(outcome.admission.admitted, true);
  assert.deepEqual(pageErrors, []);
});
