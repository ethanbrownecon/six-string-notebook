const http = require('http');
const fs = require('fs');
const path = require('path');
const { test, expect } = require('./app');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

test('a returning visitor gets a new release on the next visit', async ({ browser }) => {
  // Its own context: the shared one intercepts requests, and that turns the browser's cache off.
  const context = await browser.newContext();
  const page = await context.newPage();
  // GitHub Pages lets browsers reuse a file for 10 minutes without asking, so this server does too.
  let release = 1;
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname;
    const file = path.join(ROOT, name === '/' ? 'index.html' : name);
    if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'max-age=600' });
    res.end(Buffer.concat([fs.readFileSync(file), Buffer.from(
      name === '/' ? `<meta name="release" content="${release}">` : name === '/app.js' ? `\nwindow.release = ${release};` : '')]));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const seen = () => page.evaluate(() => [document.querySelector('meta[name="release"]').content, String(window.release)]);
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller
      || new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve))));
    expect(await seen()).toEqual(['1', '1']);
    release = 2;
    await page.goto('about:blank');
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    expect(await seen()).toEqual(['2', '2']);
  } finally {
    await context.close();
    server.closeAllConnections();
    server.close();
  }
});
