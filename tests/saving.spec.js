const { test, expect, addSong, addChorus, chorusChords, songRow } = require('./app');

test('a new song and its edits are still there after a reload', async ({ app }) => {
  await addSong(app, 'Porch Song');
  await app.locator('.artist-input').fill('Test Band');
  await addChorus(app, 'G | D | Em | C');
  await app.locator('.notes').fill('Slow down in the bridge');

  await app.reload();
  await songRow(app, 'Porch Song').click();
  await app.getByRole('button', { name: 'Edit', exact: true }).click();

  await expect(app.locator('.title-input')).toHaveValue('Porch Song');
  await expect(app.locator('.artist-input')).toHaveValue('Test Band');
  await expect(chorusChords(app)).toHaveValue('G | D | Em | C');
  await expect(app.locator('.notes')).toHaveValue('Slow down in the bridge');
});

test('deleted songs stay deleted after a reload, preset songs too', async ({ app }) => {
  await addSong(app, 'Throwaway');
  for (const title of ['Throwaway', 'Wonderwall']) {
    await songRow(app, title).click();
    await app.getByRole('button', { name: 'Delete song' }).click();
    await app.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(songRow(app, title)).toHaveCount(0);
  }

  await app.reload();
  await expect(songRow(app, 'Jolene')).toBeVisible();
  await expect(songRow(app, 'Throwaway')).toHaveCount(0);
  await expect(songRow(app, 'Wonderwall')).toHaveCount(0);
});

test('songs added in two open tabs are both kept', async ({ app, context, server }) => {
  const second = await context.newPage();
  await second.goto(server.url);

  await addSong(app, 'From tab one');
  await addSong(second, 'From tab two');

  await second.reload();
  await expect(songRow(second, 'From tab two')).toBeVisible();
  await expect(songRow(second, 'From tab one')).toBeVisible();
});

test('saved songs that cannot be read are set aside, not overwritten', async ({ app }) => {
  await app.evaluate(() => localStorage.setItem('songtracker.v1', '{"songs": [broken'));
  await app.reload();

  await expect(app.getByText('Your saved songs could not be read.')).toBeVisible();
  await addSong(app, 'Fresh start'); // saving again must not touch the copy
  const copies = await app.evaluate(() => Object.keys(localStorage)
    .filter((k) => k.startsWith('songtracker.v1.unreadable-')).map((k) => localStorage.getItem(k)));
  expect(copies).toEqual(['{"songs": [broken']);
});

test('chords, progressions and tunings saved in two open tabs are all kept', async ({ app, context, server }) => {
  const second = await context.newPage();
  await second.goto(server.url);
  const add = async (page, chords) => {
    await page.getByRole('button', { name: 'Progressions', exact: true }).click();
    await page.getByRole('button', { name: '+ Add progression' }).click();
    await page.locator('[data-prog] .progression').first().fill(chords);
  };
  await add(app, 'Bm | F#m | G | A');
  await second.getByRole('button', { name: 'Tunings', exact: true }).click();
  await second.getByPlaceholder(/^Name, e\.g\./).fill('Tab two tuning');
  await second.getByPlaceholder(/^Six notes/).fill('C G C G B E');
  await second.getByRole('button', { name: '+ Add', exact: true }).click();
  await add(second, 'Dm | Gm | A7 | Dm');

  // What each tab removes stays removed.
  await app.locator('[data-prog="prog-50s"]').getByRole('button', { name: 'Delete progression' }).click();
  await app.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();

  await second.reload();
  await second.getByRole('button', { name: 'Progressions', exact: true }).click();
  const texts = await second.locator('[data-prog] .progression').evaluateAll((els) => els.map((el) => el.value));
  expect(texts).toContain('Bm | F#m | G | A');
  expect(texts).toContain('Dm | Gm | A7 | Dm');
  await expect(second.locator('[data-prog="prog-50s"]')).toHaveCount(0);
  await second.getByRole('button', { name: 'Tunings', exact: true }).click();
  await expect(second.getByRole('heading', { name: 'Tab two tuning' })).toBeVisible();
});
