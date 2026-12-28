const { test, expect, addSong, songRow } = require('./app');

/** Waits until the service worker is installed and in charge of the page. */
const offlineReady = (page) => page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
  }
});

test('the app opens offline with your songs, and still saves', async ({ app, server }) => {
  await addSong(app, 'Porch Song');
  await offlineReady(app);
  await server.stop();

  await app.reload();
  await songRow(app, 'Porch Song').click();
  await app.getByRole('button', { name: 'Edit', exact: true }).click();
  await app.locator('.notes').fill('Written on the train');

  await app.reload();
  await songRow(app, 'Porch Song').click();
  await expect(app.getByText('Written on the train')).toBeVisible();
});

test('sheet music opened once online also opens and can play offline', async ({ app, server }) => {
  const score = app.locator('.notation-paper svg').first();
  const play = app.locator('.notation-bar').getByRole('button', { name: '▶ Play' });

  await offlineReady(app);
  await addSong(app, 'Porch Song');
  await app.getByRole('button', { name: '+ Add part' }).click();
  const dialog = app.getByRole('dialog', { name: 'Add a guitar part' });
  await dialog.getByRole('button', { name: 'Sheet music' }).click();
  await dialog.getByRole('button', { name: 'Add part' }).click();
  await expect(score).toBeVisible();
  await expect(play).toBeEnabled(); // the sound has loaded too
  await server.stop();

  await app.reload();
  await songRow(app, 'Porch Song').click();
  await app.getByLabel('Guitar part', { exact: true }).selectOption({ label: 'Lead guitar · sheet music' });
  await expect(score).toBeVisible();
  await expect(play).toBeEnabled();
});
