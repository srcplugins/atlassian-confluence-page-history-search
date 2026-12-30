// Page History Search's dialog in Confluence, driven as a person would, and the versions reads it
// sends from the browser, counted on the wire.
import {
  expect,
  confluenceTarget,
  installation,
  pagePath,
} from '@srcplugins/atlassian-forge-test-framework/confluence';

const app = 'page-history-search';

/**
 * Opens a page, or a space's overview when no page is given, and the app from its More actions
 * menu: Apps, then this installation's item. Confluence names every environment's item but
 * production's with its environment.
 * @param {import('@playwright/test').Page} page
 * @param {{ spaceKey: string, pageId?: string }} where
 */
export async function openSearch(page, { spaceKey, pageId }) {
  const path = pageId
    ? pagePath(spaceKey, pageId)
    : `/wiki/spaces/${encodeURIComponent(spaceKey)}/overview`;
  await page.goto(`${confluenceTarget().site}${path}`, { waitUntil: 'domcontentloaded' });
  const name =
    installation(app).environment === 'production'
      ? 'Search page history'
      : 'Search page history (Development)';
  // The page's own More actions, after the sidebar's. A click before the page is ready opens
  // nothing, so it is pressed again until the menu shows.
  const more = page.getByRole('button', { name: 'More actions', exact: true }).last();
  const apps = page.getByRole('menuitem', { name: 'Apps', exact: true });
  await expect(async () => {
    if (!(await apps.isVisible())) await more.click({ timeout: 10_000 });
    await expect(apps).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000, intervals: [1000, 2000, 3000] });
  await apps.click();
  await page.getByRole('menuitem', { name, exact: true }).click();
  await expect(phraseField(page)).toBeVisible({ timeout: 45_000 });
}

const phraseField = (page) =>
  page.getByRole('textbox', { name: "Find text in this page's versions" });

/** Searches for `phrase` and waits until the dialog shows an outcome. */
export async function search(page, phrase) {
  await phraseField(page).fill(phrase);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await searched(page, phrase);
}

/**
 * Replaces the phrase with the keyboard, as a person does, searches at once with Enter or the
 * Search button, and checks that the field holds every key and that this phrase was searched. Typed
 * once, with a 40 ms key delay on a page slowed 30 times: when the field had a `value`, it lost
 * letters there in 24 of 24 tries, and at 20 times in 1 of 12 (10 of 12 with 30 results on screen).
 */
export async function searchFast(page, phrase, by) {
  const field = phraseField(page);
  await field.click();
  await field.press('ControlOrMeta+a');
  await field.press('Backspace');
  await expect(field).toHaveValue('');
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setCPUThrottlingRate', { rate: 30 });
  try {
    // On a slowed page a slower machine needs longer than one action's usual limit for every key.
    await field.pressSequentially(phrase, { delay: 40, timeout: 90_000 });
    if (by === 'Enter') await field.press('Enter');
    else await page.getByRole('button', { name: 'Search', exact: true }).click();
  } finally {
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await devtools.detach();
  }
  // Read once the last key's round trip has settled: right after typing, a late write isn't in yet.
  await page.waitForTimeout(500);
  expect(await field.inputValue(), 'the phrase field holds every key typed').toBe(phrase);
  await searched(page, phrase);
  // The results leave the phrase, and the focus after Enter, where they were.
  await expect(field).toHaveValue(phrase);
  if (by === 'Enter') await expect(field).toBeFocused();
}

/** Waits until the dialog shows the outcome of searching `phrase`. */
async function searched(page, phrase) {
  // This phrase's own result, never the one a previous search left on screen: its table caption
  // or its "No matches" text names the phrase as searched.
  const named = phrase.replace(/\s+/g, ' ').trim().toLowerCase();
  await expect(
    page
      .getByText(`Versions containing "${named}"`, { exact: true })
      .or(page.getByText(`No version contains "${named}".`))
      .or(page.getByText("The page history couldn't be searched", { exact: true })),
  ).toBeVisible({ timeout: 60_000 });
}

/** Every versions read of page `pageId` the browser sends from now on. Returns a counter. */
export function countVersionReads(page, pageId) {
  const paths = [];
  page.on('request', (request) => {
    const body = request.postData() ?? '';
    // requestConfluence goes through the host's product proxy; the REST path is in the request.
    if (
      request.url().includes(`/api/v2/pages/${pageId}/versions`) ||
      body.includes(`/api/v2/pages/${pageId}/versions`)
    )
      paths.push(request.url());
  });
  return () => paths.length;
}

/** The page and version each results link opens, in order. */
export async function versionLinks(page) {
  const links = page.getByRole('link', { name: /^Version \d+$/ });
  return (await links.evaluateAll((all) => all.map((a) => a.getAttribute('href') ?? ''))).map(
    (href) => {
      const query = new URL(href).searchParams;
      return { pageId: query.get('pageId'), version: Number(query.get('pageVersion')) };
    },
  );
}

/** The versions listed in the results table, in order, from their links. */
export async function listedVersions(page) {
  const links = page.getByRole('link', { name: /^Version \d+$/ });
  return (await links.allTextContents()).map((text) => Number(text.replace('Version ', '')));
}
