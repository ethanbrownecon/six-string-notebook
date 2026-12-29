const { test, expect, songRow } = require('./app');

const version = {
  id: '11111111-1111-4111-8111-111111111111', user_id: 'someone', title: 'Porch Song', artist: '<img src=x onerror="window.hacked=1">', own: false,
  tip: '<b>easy</b>', data: { key: 'G', sections: [{ id: '1', name: 'Verse', progression: 'G | D' }] },
  up: 4, down: 1, hidden: false, updated: '2026-12-28T00:00:00Z', profiles: { name: 'Ann' },
};

/** Opens the app with a Community whose database is played by the test. */
async function openWithCommunity(page, server, answer) {
  const asked = [];
  await page.route('**/community-config.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: "const COMMUNITY_CONFIG = { url: 'https://community.test', key: 'public', provider: 'google', contact: 'https://example.com/' };",
  }));
  await page.route('https://community.test/**', (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: answer.status || 200, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
  await page.goto(server.url);
  return asked;
}

test('without a set-up database there is no Community', async ({ page, server }) => {
  await page.route('**/community-config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: "const COMMUNITY_CONFIG = { url: '', key: '' };" }));
  await page.goto(server.url);
  await expect(page.getByRole('button', { name: 'Songs', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Community', exact: true })).toHaveCount(0);
  await songRow(page, 'Jolene').click();
  await expect(page.getByRole('button', { name: "See players' versions" })).toHaveCount(0);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Publish' })).toHaveCount(0);
});

test('nothing is asked before the Community is opened, and a version can be added from it', async ({ page, server }) => {
  const asked = await openWithCommunity(page, server, { body: [version] });
  await songRow(page, 'Jolene').click();
  await expect(page.getByRole('button', { name: "See players' versions" })).toBeVisible();
  expect(asked).toEqual([]);

  await page.getByRole('button', { name: 'Community', exact: true }).click();
  const row = page.locator('.version');
  await expect(row).toContainText('version by Ann');
  await expect(row).toContainText('<b>easy</b>');
  await expect(row.locator('.vote')).toHaveText(['▲ 4', '▼ 1']);
  await row.getByRole('button', { name: 'Open' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add to Song library' }).click();
  await expect(songRow(page, 'Porch Song')).toBeVisible();
  expect(await page.evaluate(() => window.hacked)).toBeUndefined();
});

test('voting asks a visitor to sign in, and a broken database is explained', async ({ page, server }) => {
  const answer = { body: [version] };
  await openWithCommunity(page, server, answer);
  await page.getByRole('button', { name: 'Community', exact: true }).click();
  await page.locator('.vote').first().click();
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
  await page.keyboard.press('Escape');

  Object.assign(answer, { status: 500, body: {} });
  await page.getByLabel('Search the Community').fill('x');
  await expect(page.locator('.versions')).toContainText('could not do that');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('a song\'s versions that fail or never come can be asked for again', async ({ page, server }) => {
  const answer = { status: 500, body: {} };
  await page.clock.install();
  await openWithCommunity(page, server, answer);
  await songRow(page, 'Jolene').click();
  await page.getByRole('button', { name: "See players' versions" }).click();
  const box = page.getByRole('dialog');
  await expect(box).toContainText('could not do that');

  await page.route('https://community.test/**', () => {}); // no answer at all
  await box.getByRole('button', { name: 'Try again' }).click();
  await expect(box).toContainText('Loading');
  await page.clock.runFor(21000);
  await expect(box).toContainText("Can't reach the Community");

  await page.unroute('https://community.test/**');
  await page.route('https://community.test/**', (route) => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, contentType: 'application/json', body: JSON.stringify([version]) }));
  await box.getByRole('button', { name: 'Try again' }).click();
  await expect(box.locator('.version')).toContainText('Porch Song');
});
