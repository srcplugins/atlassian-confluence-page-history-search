// Hosted journeys for Page History Search for Confluence on the development installation. Each
// journey writes its own disposable page with a scripted history in the marked fixture space (PH-04
// in the administrator's personal space), opens the app from the page's More actions menu as a
// person would, and checks the results against the history it wrote. An administrator read of the
// versions confirms the history Confluence kept before the search.
import { confluenceTarget } from '@srcplugins/atlassian-forge-test-framework/confluence';
import { test, expect } from './support/fixture.mjs';
import {
  countVersionReads,
  listedVersions,
  openSearch,
  search,
  searchFast,
  versionLinks,
} from './support/app.mjs';

test.setTimeout(420_000);

const phrase = 'amber lighthouse';

/** The version numbers an administrator read lists for the page, newest first. */
async function versionNumbers(confluence, pageId) {
  const numbers = [];
  let path = `/wiki/api/v2/pages/${pageId}/versions?limit=250`;
  while (path) {
    const { status, body } = await confluence(path);
    expect(status).toBe(200);
    numbers.push(...body.results.map((v) => v.number));
    const next = body._links?.next;
    path = next ? (next.startsWith('/wiki/') ? next : `/wiki${next}`) : null;
  }
  return numbers;
}

test('PH-01 a member finds when a phrase was added, changed and removed, in the text and a past title', async ({
  confluence,
  pages,
  histories,
}) => {
  const { id, titles } = await histories.createPage('Harbour plan', [
    { body: '<p>Harbour plan, first draft.</p>' },
    {
      body: '<p>The amber lighthouse guards the harbour.</p>',
      message: 'Added the lighthouse',
    },
    {
      body: '<p>The <strong>amber</strong> lighthouse guards the harbour. An Amber   Lighthouse again.</p>',
    },
    { body: '<p>The harbour is dark.</p>', message: 'Removed the lighthouse' },
    { body: '<p>The harbour is dark.</p>', title: 'Amber lighthouse retrospective' },
    { body: '<p>Still dark.</p>', title: 'Harbour plan' },
  ]);
  expect(await versionNumbers(confluence, id)).toEqual([6, 5, 4, 3, 2, 1]);

  const member = pages.member;
  const reads = countVersionReads(member, id);
  await openSearch(member, { spaceKey: histories.space.key, pageId: id });
  await search(member, '  AMBER lighthouse ');
  await expect(member.getByText('Found in 3 versions')).toBeVisible();
  await expect(
    member.getByText(
      'First appeared in version 2. Last present in version 5. Searched 6 versions.',
    ),
  ).toBeVisible();
  expect(await listedVersions(member)).toEqual([5, 3, 2]);
  await expect(member.getByText(titles[4])).toBeVisible();
  await expect(member.getByText('Comment: Added the lighthouse')).toBeVisible();
  await expect(
    member.getByText(
      'The amber lighthouse guards the harbour. An Amber Lighthouse again. (2 times)',
    ),
  ).toBeVisible();
  const link = member.getByRole('link', { name: 'Version 3', exact: true });
  await expect(link).toHaveAttribute(
    'href',
    `${new URL(member.url()).origin}/wiki/pages/viewpage.action?pageId=${id}&pageVersion=3`,
  );
  expect(reads()).toBe(1);

  // Another phrase searches the versions already read: nothing more is requested.
  await search(member, 'harbour plan, first');
  await expect(
    member.getByText(
      'First appeared in version 1. Last present in version 1. Searched 6 versions.',
    ),
  ).toBeVisible();
  await search(member, 'still dark');
  await expect(
    member.getByText('First appeared in version 6. Still on the page. Searched 6 versions.'),
  ).toBeVisible();
  await search(member, 'harbour master');
  await expect(
    member.getByText('No version contains "harbour master". Searched 6 versions.'),
  ).toBeVisible();
  expect(reads()).toBe(1);
});

test('PH-02 a viewer searches a page of 60 versions, read 50 at a time', async ({
  confluence,
  pages,
  histories,
}) => {
  const versions = Array.from({ length: 60 }, (_, i) => ({
    body:
      i + 1 === 3 || i + 1 === 58
        ? `<p>Version ${i + 1}: the ${phrase} is lit.</p>`
        : `<p>Version ${i + 1}: dark.</p>`,
  }));
  const { id } = await histories.createPage('Long history', versions);
  expect((await versionNumbers(confluence, id)).length).toBe(60);

  // The restricted user holds only Viewer in the fixture space.
  const viewer = pages.restricted;
  const reads = countVersionReads(viewer, id);
  await openSearch(viewer, { spaceKey: histories.space.key, pageId: id });
  await search(viewer, phrase);
  await expect(viewer.getByText('Found in 2 versions')).toBeVisible();
  await expect(
    viewer.getByText(
      'First appeared in version 3. Last present in version 58. Searched 60 versions.',
    ),
  ).toBeVisible();
  expect(await listedVersions(viewer)).toEqual([58, 3]);
  expect(reads()).toBe(2);
});

test('PH-03 a page restricted after the dialog opened is refused, and nothing is shown', async ({
  pages,
  histories,
}) => {
  const { id } = await histories.createPage('Private plan', [
    { body: `<p>The ${phrase} plan.</p>` },
    { body: '<p>Moved on.</p>' },
  ]);
  const member = pages.member;
  await openSearch(member, { spaceKey: histories.space.key, pageId: id });
  await histories.hideFromAll(id);
  await search(member, phrase);
  await expect(
    member.getByText("This page isn't available to you, or no longer exists."),
  ).toBeVisible();
  await expect(member.getByRole('link', { name: /^Version \d+$/ })).toHaveCount(0);
  await expect(member.getByText('The amber lighthouse plan.')).toHaveCount(0);
});

/** `text` as an XML attribute value. */
const attributeValue = (text) =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A status macro in storage format, as Confluence's editor writes it. */
const status = (label) =>
  `<ac:structured-macro ac:name="status" ac:schema-version="1"><ac:parameter ac:name="title">${label}</ac:parameter><ac:parameter ac:name="colour">Green</ac:parameter></ac:structured-macro>`;

test('PH-05 a member finds a date, a status label and a linked page title, which are stored as settings', async ({
  confluence,
  pages,
  histories,
}) => {
  const { titles: linked, id: linkedId } = await histories.createPage('Keeper log', [
    { body: '<p>Log.</p>' },
  ]);
  const link = `<ac:link><ri:page ri:space-key="${attributeValue(histories.space.key)}" ri:content-title="${attributeValue(linked[0])}" /></ac:link>`;
  // A smart link as the editor stores it (Confluence's own ADF-to-storage conversion): a card
  // showing the page, holding only its address.
  const address = `${confluenceTarget().site}/wiki/spaces/${histories.space.key}/pages/${linkedId}`;
  const card = `<a href="${attributeValue(address)}" data-card-appearance="inline">${attributeValue(address)}</a>`;
  const { id } = await histories.createPage('Lamp checks', [
    {
      // The capital dotted I is two characters once lower-cased; the words after the status label
      // and after the link are found only when reading stays in step with the page as stored.
      body: `<p>İstanbul İli: checked <time datetime="2026-11-03" /> ${status('Lamp approved')} today. See ${link} and ${card}.</p>`,
    },
    { body: `<p>Checked <time datetime="2026-12-01" /> ${status('Lamp approved')}.</p>` },
    { body: `<p>Checked <time datetime="2026-12-01" /> ${status('Lamp retired')}.</p>` },
  ]);
  // Confluence kept the date, the label and the link target as settings, not as page text.
  const { status: read, body } = await confluence(
    `/wiki/api/v2/pages/${id}/versions?body-format=storage&limit=50`,
  );
  expect(read).toBe(200);
  const first = body.results.find((v) => v.number === 1).page.body.storage.value;
  // Stored as the letter itself, not as a reference, or the searches below prove nothing.
  expect(first).toContain('İstanbul İli');
  expect(first).toContain('datetime="2026-11-03"');
  expect(first).toContain('ac:name="status"');
  expect(first).toMatch(/<ri:page [^>]*ri:content-title=/);
  expect(first).not.toContain('link-body');
  expect(first).toContain('data-card-appearance="inline"');

  const member = pages.member;
  await openSearch(member, { spaceKey: histories.space.key, pageId: id });
  await search(member, '2026-11-03');
  await expect(
    member.getByText(
      'First appeared in version 1. Last present in version 1. Searched 3 versions.',
    ),
  ).toBeVisible();
  await search(member, 'lamp approved');
  await expect(
    member.getByText(
      'First appeared in version 1. Last present in version 2. Searched 3 versions.',
    ),
  ).toBeVisible();
  expect(await listedVersions(member)).toEqual([2, 1]);
  // The words on each side of the label and of the link, after the Turkish place name.
  for (const words of ['İstanbul İli: checked', 'approved today', 'keeper log and']) {
    await search(member, words);
    await expect(
      member.getByText(
        'First appeared in version 1. Last present in version 1. Searched 3 versions.',
      ),
    ).toBeVisible();
  }
  await search(member, 'LAMP retired');
  await expect(
    member.getByText('First appeared in version 3. Still on the page. Searched 3 versions.'),
  ).toBeVisible();
  // The linked page's title, which the link shows in place of its own text.
  await search(member, 'keeper log');
  await expect(
    member.getByText(
      'First appeared in version 1. Last present in version 1. Searched 3 versions.',
    ),
  ).toBeVisible();
  expect(await listedVersions(member)).toEqual([1]);
  // A card shows the page, not its address: the address isn't page text.
  await search(member, `pages/${linkedId}`);
  await expect(member.getByText('No matches', { exact: true })).toBeVisible();
});

test('PH-06 a viewer searches a space home page from the space overview', async ({
  confluence,
  pages,
  histories,
}) => {
  // Read only: the fixture space's home page, searched by its own title. The administrator's
  // read gives the home page and how many versions it has.
  const spaces = await confluence(
    `/wiki/api/v2/spaces?keys=${encodeURIComponent(histories.space.key)}`,
  );
  expect(spaces.status).toBe(200);
  const homepageId = String(spaces.body.results[0].homepageId);
  const home = await confluence(`/wiki/api/v2/pages/${homepageId}`);
  expect(home.status).toBe(200);
  const newest = home.body.version.number;
  const title = home.body.title;

  const viewer = pages.restricted;
  await openSearch(viewer, { spaceKey: histories.space.key });
  await search(viewer, title);
  const versions = newest === 1 ? '1 version' : `${newest} versions`;
  await expect(viewer.getByText(`Searched ${versions}.`, { exact: false })).toBeVisible();
  await expect(viewer.getByText('Still on the page.', { exact: false })).toBeVisible();
  const links = await versionLinks(viewer);
  expect(links[0]).toEqual({ pageId: homepageId, version: newest });
  expect(links.every((l) => l.pageId === homepageId)).toBe(true);
});

test('PH-07 a member types phrases fast on a slow page, and each search uses the whole phrase', async ({
  pages,
  histories,
}) => {
  const { id } = await histories.createPage('Keeper rota', [
    { body: '<p>Rota.</p>' },
    { body: '<p>The amber lighthouse guards the harbour.</p>' },
    { body: '<p>The keeper sleeps until the evening tide.</p>' },
  ]);
  const member = pages.member;
  const reads = countVersionReads(member, id);
  await openSearch(member, { spaceKey: histories.space.key, pageId: id });
  await searchFast(member, 'amber lighthouse guards', 'Enter');
  await expect(
    member.getByText(
      'First appeared in version 2. Last present in version 2. Searched 3 versions.',
    ),
  ).toBeVisible();
  expect(await listedVersions(member)).toEqual([2]);
  // Replaced while the results are on screen, and searched with the button.
  await searchFast(member, 'until the evening tide', 'Search');
  await expect(
    member.getByText('First appeared in version 3. Still on the page. Searched 3 versions.'),
  ).toBeVisible();
  expect(await listedVersions(member)).toEqual([3]);
  expect(reads()).toBe(1);
});

test.describe('in a personal space', () => {
  // The administrator's personal space, which Confluence creates unmarked: only the run's marked
  // page goes there.
  test.use({ personalSpace: true });

  test('PH-04 the owner searches a page in their personal space', async ({ page, histories }) => {
    const { id } = await histories.createPage(
      'Personal notes',
      [
        { body: '<p>Notes.</p>' },
        { body: `<p>Notes on the ${phrase}.</p>`, message: 'Lighthouse notes' },
        { body: `<p>Notes on the ${phrase}, revised.</p>` },
      ],
      { where: 'personalPage' },
    );
    await openSearch(page, { spaceKey: histories.personalSpace.key, pageId: id });
    await search(page, phrase);
    await expect(
      page.getByText('First appeared in version 2. Still on the page. Searched 3 versions.'),
    ).toBeVisible();
    expect(await listedVersions(page)).toEqual([3, 2]);
    await expect(page.getByText('Comment: Lighthouse notes')).toBeVisible();
  });
});
