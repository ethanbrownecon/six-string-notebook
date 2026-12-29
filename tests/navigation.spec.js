const { test, expect, addSong, addChorus, chorusChords, songRow } = require('./app');

const page = (app, name) => app.getByRole('button', { name, exact: true });
const title = (app) => app.locator('#main h1');

test('Back, Forward and reload go where a person expects', async ({ app }) => {
  await page(app, 'Chord Book').click();
  await songRow(app, 'Wonderwall').click();
  await expect(app).toHaveTitle('Wonderwall · Six String Notebook');
  await page(app, 'Edit').click();
  await page(app, 'Scales').click();

  await app.goBack();
  await expect(app.locator('.title-input')).toHaveValue('Wonderwall');
  await app.reload();
  await expect(app.locator('.title-input')).toHaveValue('Wonderwall');
  await app.goBack(); // Sheet and Edit are one step
  await expect(title(app)).toHaveText('Chord Book');
  await app.goBack();
  await expect(title(app)).toHaveText('Six String Notebook');
  await app.goForward();
  await expect(title(app)).toHaveText('Chord Book');
});

test('an address that leads nowhere still opens the app', async ({ app, server }) => {
  for (const [hash, name] of [['#/song/gone', 'Songs'], ['#/nonsense', 'Six String Notebook'], ['#/constructor', 'Six String Notebook'], ['#/song/%E0%A4%A', 'Six String Notebook'], ['#/tunings', 'Tunings']]) {
    await app.goto('about:blank');
    await app.goto(server.url + hash);
    await expect(title(app)).toHaveText(name);
  }
});

test('a deleted song comes back with Undo, and Back never leads to it', async ({ app }) => {
  await addSong(app, 'Porch Song');
  await addChorus(app, 'G | D | Em | C');
  await page(app, 'Delete song').click();
  await app.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(songRow(app, 'Porch Song')).toHaveCount(0);
  expect(app.url()).toContain('#/song/starter-');

  await page(app, 'Undo').click();
  await expect(songRow(app, 'Porch Song')).toBeVisible();
  await app.reload();
  await page(app, 'Edit').click();
  await expect(chorusChords(app)).toHaveValue('G | D | Em | C');

  await app.getByRole('button', { name: 'Delete section' }).last().click();
  await app.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(app.locator('#sections-card .progression')).toHaveCount(0);
  await page(app, 'Undo').click();
  await expect(chorusChords(app)).toHaveValue('G | D | Em | C');
});

test('the sheet of a blank song leads to where chords are written', async ({ app }) => {
  await addSong(app, 'Porch Song');
  await page(app, 'Sheet').click();
  await expect(app.getByText('Nothing to play yet')).toBeVisible();
  await page(app, 'Add chords').click();
  await addChorus(app, 'G | D | Em | C');
  await page(app, 'Sheet').click();
  await expect(app.getByText('Nothing to play yet')).toHaveCount(0);
  await expect(app.locator('.sheet-section')).toHaveCount(1);
});

test('shortcuts work, but not while typing', async ({ app }) => {
  await app.keyboard.press('/');
  await expect(app.locator('#search')).toBeFocused();
  await app.keyboard.type('men');
  await expect(app.locator('#search')).toHaveValue('men');
  await expect(app.getByRole('dialog')).toHaveCount(0);

  await page(app, 'Theory').click();
  await app.keyboard.press('n');
  const dialog = app.getByRole('dialog', { name: 'Add song' });
  await expect(dialog.getByLabel('Title')).toBeFocused();
  for (let i = 0; i < 12; i++) await app.keyboard.press('Tab'); // Tab stays in the window
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await app.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page(app, 'Theory')).toBeFocused();

  // The Enter that adds a song must not also press the button that had the focus before.
  await app.keyboard.press('n');
  await expect(dialog.getByLabel('Title')).toBeFocused();
  await app.keyboard.type('Quick Song');
  await app.keyboard.press('Enter');
  await expect(app.locator('.title-input')).toHaveValue('Quick Song');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 700 } });

  test('the menu opens songs and closes itself, and no page is wider than the screen', async ({ app }) => {
    const menu = app.getByRole('button', { name: 'Menu' });
    await expect(songRow(app, 'Zombie')).toBeHidden();
    await menu.click();
    await songRow(app, 'Zombie').click();
    await expect(title(app)).toHaveText('Zombie');
    await expect(songRow(app, 'Zombie')).toBeHidden();

    await page(app, 'More').click();
    await expect(page(app, 'Delete song')).toBeVisible();
    await app.keyboard.press('Escape');
    await expect(page(app, 'Delete song')).toBeHidden();

    const fits = async (what) => expect(await app.evaluate(() => {
      const main = document.querySelector('#main');
      return Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth);
    }), what).toBeLessThanOrEqual(0);
    await fits('sheet');
    await page(app, 'Edit').click();
    await fits('edit');
    await app.locator('.title-input').fill('Zombie, live');
    await expect(app.locator('#page-title')).toHaveText('Zombie, live');
    for (const name of ['Home', 'Songs', 'Chord Book', 'Progressions', 'Tunings', 'Scales', 'Warm-ups', 'Theory', 'Tone', 'Community', 'Settings']) {
      await menu.click();
      await page(app, name).click();
      await fits(name);
    }
  });
});
