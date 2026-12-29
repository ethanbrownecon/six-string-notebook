const { test, expect, addSong, addChorus, chorusChords, songRow } = require('./app');

const openSettings = (page) => page.getByRole('button', { name: 'Settings', exact: true }).click();

async function downloadBackup(page) {
  await openSettings(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download backup' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^six-string-notebook-backup-\d{4}-\d\d-\d\d\.json$/);
  return download.path();
}

/** Picks a file through Settings → Restore from file, as a person would. */
async function chooseBackup(page, file) {
  await openSettings(page);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Restore from file' }).click(),
  ]);
  await chooser.setFiles(file);
}

async function deleteEverything(page) {
  await openSettings(page);
  await page.getByRole('button', { name: 'Delete all data' }).click();
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('dialog').getByRole('button', { name: 'Delete everything' }).click(),
  ]);
}

/** Adds a progression in Progressions, which is saved apart from the songs. */
async function addProgression(page, chords) {
  await page.getByRole('button', { name: 'Progressions', exact: true }).click();
  await page.getByRole('button', { name: '+ Add progression' }).click();
  await page.locator('[data-prog] .progression').first().fill(chords);
}

async function progressions(page) {
  await page.getByRole('button', { name: 'Progressions', exact: true }).click();
  return page.locator('[data-prog] .progression').evaluateAll((els) => els.map((el) => el.value));
}

test('a backup brings everything back after all data is deleted', async ({ app }) => {
  await addSong(app, 'Porch Song');
  await addChorus(app, 'G | D | Em | C');
  await addProgression(app, 'Bm | F#m | G | A');
  const file = await downloadBackup(app);

  await deleteEverything(app);
  await expect(songRow(app, 'Jolene')).toBeVisible();
  await expect(songRow(app, 'Porch Song')).toHaveCount(0);

  await chooseBackup(app, file);
  await app.getByRole('button', { name: 'Replace all' }).click();
  await expect(songRow(app, 'Porch Song')).toBeVisible();

  await app.reload();
  await songRow(app, 'Porch Song').click();
  await app.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(chorusChords(app)).toHaveValue('G | D | Em | C');
  expect(await progressions(app)).toContain('Bm | F#m | G | A');
});

test('"Add to mine" keeps the songs already here', async ({ app }) => {
  await addSong(app, 'In the backup');
  const file = await downloadBackup(app);
  await deleteEverything(app);
  await addSong(app, 'Already here');

  await chooseBackup(app, file);
  await app.getByRole('button', { name: 'Add to mine' }).click();
  await expect(songRow(app, 'In the backup')).toBeVisible();

  await app.reload();
  await expect(songRow(app, 'In the backup')).toBeVisible();
  await expect(songRow(app, 'Already here')).toBeVisible();
});

test('"Replace all" removes songs that are not in the backup', async ({ app }) => {
  await addSong(app, 'In the backup');
  const file = await downloadBackup(app);
  await addSong(app, 'Added later');

  await chooseBackup(app, file);
  await app.getByRole('button', { name: 'Replace all' }).click();
  await expect(songRow(app, 'Added later')).toHaveCount(0);

  await app.reload();
  await expect(songRow(app, 'In the backup')).toBeVisible();
  await expect(songRow(app, 'Added later')).toHaveCount(0);
});

test('a file that is not a backup is refused and changes nothing', async ({ app }) => {
  await addSong(app, 'Porch Song');
  await chooseBackup(app, { name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"songs": []}') });

  await expect(app.getByText('That file is not a Six String Notebook backup.')).toBeVisible();
  await expect(app.getByRole('dialog')).toHaveCount(0);
  await app.reload();
  await expect(songRow(app, 'Porch Song')).toBeVisible();
});

test('moving songs in with "Keep both" keeps both sets of songs and progressions', async ({ app, context, server }) => {
  await addSong(app, 'Already here');
  await addProgression(app, 'Bm | F#m | G | A');

  // What "move my songs there" opens: the other copy's data in the address.
  const moved = {
    songs: [{ id: 'moved-song', kind: 'mine', title: 'Moved in' }],
    library: { progressions: [{ id: 'moved-prog', name: 'Moved', text: 'Dm | Gm | A7 | Dm' }] },
    seeded: [],
    currentId: 'moved-song',
  };
  const page = await context.newPage();
  await page.goto(`${server.url}#transfer=${Buffer.from(JSON.stringify(moved)).toString('base64')}`);
  await page.getByRole('button', { name: 'Keep both' }).click();
  await expect(songRow(page, 'Moved in')).toBeVisible();

  await page.reload();
  await expect(songRow(page, 'Moved in')).toBeVisible();
  await expect(songRow(page, 'Already here')).toBeVisible();
  const kept = await progressions(page);
  expect(kept).toContain('Dm | Gm | A7 | Dm');
  expect(kept).toContain('Bm | F#m | G | A');
});

test('"Add to mine" keeps both versions of a song changed since the backup, and adds nothing twice', async ({ app }) => {
  await addSong(app, 'Porch Song');
  await addChorus(app, 'G | D | Em | C');
  const file = await downloadBackup(app);
  await songRow(app, 'Porch Song').click();
  await app.getByRole('button', { name: 'Edit', exact: true }).click();
  await chorusChords(app).fill('A | E | D | A');

  for (let i = 0; i < 2; i++) {
    await chooseBackup(app, file);
    await app.getByRole('button', { name: 'Add to mine' }).click();
    await expect(app.getByRole('dialog')).toHaveCount(0);
  }
  await app.reload();
  await expect(songRow(app, 'Porch Song')).toHaveCount(1);
  await expect(songRow(app, 'Porch Song (from backup)')).toHaveCount(1);
  await expect(songRow(app, 'Wonderwall')).toHaveCount(1);
  await songRow(app, 'Porch Song').click();
  await app.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(chorusChords(app)).toHaveValue('A | E | D | A');
});
