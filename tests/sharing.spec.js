const fs = require('fs');
const { test, expect, addSong, addChorus, songRow } = require('./app');

const dialog = (page) => page.getByRole('dialog', { name: 'Shared song' });
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('songtracker.v1')).songs);

/** Opens Share on the song that is showing and returns its link, pointed at the test's own server. */
async function shareLink(page, server) {
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const field = page.getByLabel('Link to this song');
  await expect(field).toHaveValue(/#song=/);
  // A copy of the app on this computer hands out links to the website, since friends can't reach it.
  expect(await field.inputValue()).toMatch(/^https:\/\/ethanbrownecon\.github\.io\/six-string-notebook\/#song=/);
  return server.url + '#song=' + (await field.inputValue()).split('#song=')[1];
}

/** Someone else's browser: same app, separate storage. */
async function friend(browser, url) {
  const context = await browser.newContext();
  await context.route(/^https:/, (route) => route.abort());
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

test('a shared link shows the song first and adds it only when asked', async ({ app, server, browser }) => {
  await addSong(app, 'Porch Song');
  await addChorus(app, 'G | D | Em | C');
  await app.locator('.notes').fill('Private idea');
  const link = await shareLink(app, server);

  const other = await friend(browser, link);
  await expect(dialog(other)).toContainText('Porch Song');
  await expect(dialog(other).locator('.bar-chord')).toHaveText(['G', 'D', 'Em', 'C']);
  expect(other.url()).toBe(server.url);
  // The welcome tour must not cover or close the question.
  await other.waitForTimeout(700);
  await expect(dialog(other)).toBeVisible();
  await expect(songRow(other, 'Porch Song')).toHaveCount(0);

  await dialog(other).getByRole('button', { name: 'Add to Song library' }).click();
  await expect(songRow(other, 'Porch Song')).toBeVisible();
  await other.reload();
  const song = (await stored(other)).find((s) => s.title === 'Porch Song');
  expect(song.sections.map((s) => s.progression)).toContain('G | D | Em | C');
  expect(song.notes).toBe('');
  expect(song.kind).toBe('library');
});

test('a shared version fills in a song that has no chords, and keeps what was there', async ({ app, server, browser }) => {
  await songRow(app, 'Jolene').click();
  const link = await shareLink(app, server);
  const other = await friend(browser, server.url);
  await other.evaluate(() => {
    localStorage.setItem('songtracker.prefs', '{"tourDone":true,"seeded":["starter-jolene"]}');
    localStorage.setItem('songtracker.v1', JSON.stringify({ currentId: 'x', songs: [{ id: 'x', title: 'jolene', artist: 'Dolly Parton', kind: 'library', notes: 'my note', sections: [] }] }));
  });
  await other.reload();
  await other.evaluate((hash) => { location.hash = hash; }, new URL(link).hash);
  await dialog(other).getByRole('button', { name: 'Fill in my song' }).click();
  await expect(other.locator('.sheet-section').first()).toBeVisible();
  const mine = (await stored(other)).filter((s) => s.title.toLowerCase() === 'jolene' && s.id === 'x');
  expect(mine).toHaveLength(1);
  expect(mine[0].notes).toBe('my note');
  expect(mine[0].sections.length).toBeGreaterThan(0);
});

test('lyrics are left out of a song that is not your own, but its chords are kept', async ({ app, server, browser }) => {
  await songRow(app, 'Jolene').click();
  await app.getByRole('button', { name: 'Edit', exact: true }).click();
  await addChorus(app, '');
  await app.locator('#sections-card .section').last().locator('textarea').last().fill('[Am]secret [C]words\n[G]here');
  const link = await shareLink(app, server);
  const other = await friend(browser, link);
  await expect(dialog(other)).toBeVisible();
  await expect(dialog(other)).not.toContainText('secret');
  await expect(dialog(other).locator('.bars').last().locator('.bar-chord')).toHaveText(['Am', 'C', 'G']);
});

test('a downloaded song file opens through Restore from file', async ({ app }) => {
  await addSong(app, 'Porch Song');
  await addChorus(app, 'G | D');
  await app.getByRole('button', { name: 'Share', exact: true }).click();
  const [download] = await Promise.all([app.waitForEvent('download'), app.getByRole('button', { name: 'Download file' }).click()]);
  expect(download.suggestedFilename()).toBe('porch-song.song.json');
  await app.keyboard.press('Escape');
  await app.locator('#restore-file').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: fs.readFileSync(await download.path()) });
  await expect(dialog(app)).toContainText('You already have a song with this name');
});

test('broken and hostile links do no harm', async ({ app, server }) => {
  await app.goto(server.url + '#song=abcdef');
  await expect(app.getByRole('status')).toContainText('does not hold a whole song');
  const code = await app.evaluate(() => SongShare.encode({
    app: 'six-string-notebook', type: 'song', version: 1, by: '<img src=x onerror="window.hacked=1">',
    song: {
      id: 'starter-jolene', title: '<img src=x onerror="window.hacked=1">', capo: 1e9, bpm: 1e9, key: '<svg onload="window.hacked=1">',
      links: [{ id: 'l', url: 'javascript:window.hacked=1', label: 'x' }],
      chords: { G: { frets: [3, 2, 0, 0, 0, '"><img src=x onerror="window.hacked=1">'], baseFret: '1"><script>', roots: ['"><img src=x onerror="window.hacked=1">'] } },
      sections: [{ id: '"]', name: 'A', progression: 'G | <b>x</b>', repeat: 1e9 }],
    },
  }));
  await app.evaluate((c) => { location.hash = 'song=' + c; }, code);
  await dialog(app).getByRole('button', { name: 'Add to Song library' }).click();
  await expect(app.locator('.sheet-section')).toBeVisible();
  await app.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(app.locator('.capo-in')).toHaveValue('12');
  expect(await app.evaluate(() => window.hacked)).toBeUndefined();
  expect(await app.locator('a[href^="javascript"]').count()).toBe(0);
  expect((await stored(app)).filter((s) => s.id === 'starter-jolene')).toHaveLength(1);
});
