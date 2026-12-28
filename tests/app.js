// Shared set-up: every test gets its own copy of the app on its own port, with empty storage.
const base = require('@playwright/test');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

function startServer() {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.join(ROOT, name.endsWith('/') ? name + 'index.html' : name);
    fs.readFile(file, (err, data) => {
      // no-store: offline, a file can only come from the service worker, never the browser's own cache.
      res.writeHead(err ? 404 : 200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(err ? 'Not found' : data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const test = base.test.extend({
  /** The app's server: { url, stop() }. stop() is how a test goes offline. */
  server: async ({}, use) => {
    const server = await startServer();
    const stop = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    await use({ url: `http://127.0.0.1:${server.address().port}/`, stop });
    if (server.listening) await stop();
  },
  context: async ({ context }, use) => {
    // Google Fonts, YouTube and Spotify can't slow a test down or change its result.
    await context.route(/^https:/, (route) => route.abort());
    // Skip the welcome tour, which would cover the page.
    await context.addInitScript(() => {
      if (!localStorage.getItem('songtracker.prefs')) localStorage.setItem('songtracker.prefs', '{"tourDone":true}');
    });
    await use(context);
  },
  /** A page with the app open. */
  app: async ({ page, server }, use) => {
    await page.goto(server.url);
    await use(page);
  },
});

/** Adds one of the user's own songs through the Add song window. It opens in Edit. */
async function addSong(page, title) {
  await page.getByRole('button', { name: '+ Add song' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add song' });
  await dialog.getByRole('button', { name: 'My own song' }).click();
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('button', { name: 'Add song' }).click();
  await base.expect(page.locator('.title-input')).toHaveValue(title);
}

/** Adds a chorus with these chords to the song open in Edit, whether or not it already has sections. */
async function addChorus(page, chords) {
  await page.getByRole('button', { name: '+ Chorus', exact: true }).click();
  await chorusChords(page).fill(chords);
}

/** The chords box of the chorus added by addChorus. */
const chorusChords = (page) => page.locator('#sections-card .progression').last();

/** The song's row in the sidebar. */
const songRow = (page, title) => page.locator('#song-list .song-item').filter({ has: page.getByText(title, { exact: true }) });

module.exports = { test, expect: base.expect, addSong, addChorus, chorusChords, songRow };
