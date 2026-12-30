import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mount, tick, deferred } from './support/ui-render.mjs';
import { licenseStates } from './support/license-states.mjs';

// requestConfluence builds `new Request('')`, which the browser resolves against the page and Node
// refuses: resolve it against a page address here, as the browser does.
globalThis.Request = class extends Request {
  constructor(input, init) {
    super(
      typeof input === 'string' ? new URL(input, 'https://example.atlassian.net/') : input,
      init,
    );
  }
};

const page = { id: '77', type: 'page' };
const context = (extra = {}) => ({
  locale: 'en_GB',
  timezone: 'UTC',
  siteUrl: 'https://example.atlassian.net',
  environmentType: 'PRODUCTION',
  license: { active: true },
  extension: { type: 'confluence:contentAction', content: page },
  ...extra,
});
const version = (number, text, extra = {}) => ({
  number,
  message: '',
  authorId: `user-${number}`,
  createdAt: '2026-12-01T10:30:00.000Z',
  page: { id: '77', title: 'Plan', body: { storage: { representation: 'storage', value: text } } },
  ...extra,
});
const history = [
  version(5, '<p>Final plan</p>'),
  version(4, '<p>The amber lighthouse, again: Amber Lighthouse</p>', { message: 'Second pass' }),
  version(3, '<p>No phrase</p>', {
    page: { id: '77', title: 'Amber lighthouse plan', body: { storage: { value: '<p>x</p>' } } },
  }),
  version(2, '<p>We saw the amber lighthouse.</p>'),
  version(1, '<p>Draft</p>'),
];
const reply = (body, status = 200, headers = {}) => ({
  status,
  statusText: '',
  headers,
  body: JSON.stringify(body),
});
const fetches = (ui) => ui.hostCalls.filter((c) => c.cmd === 'fetchProduct');

function open({ answers = [() => reply({ results: history, _links: {} })], ...extra } = {}) {
  let n = 0;
  return mount('app.tsx', {
    productContext: context(extra),
    answer: () => {
      throw Error('this app invokes no resolver');
    },
    host: (cmd, data) =>
      cmd === 'fetchProduct' ? (answers[n++] ?? answers.at(-1))(data) : undefined,
  });
}

async function searchFor(ui, phrase) {
  await ui.type('page-history-search-phrase', phrase);
  await ui.press('Search');
}

test('a search lists the matching versions, newest first, with the first and last summary', async () => {
  const ui = await open();
  await searchFor(ui, '  AMBER   lighthouse ');
  const calls = fetches(ui);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].data.product, 'confluence');
  assert.equal(
    calls[0].data.restPath,
    '/wiki/api/v2/pages/77/versions?body-format=storage&limit=50&sort=-modified-date',
  );
  assert.deepEqual(ui.messages()[0], {
    appearance: 'success',
    title: 'Found in 3 versions',
    text: 'First appeared in version 2. Last present in version 4. Searched 5 versions.',
  });
  assert.deepEqual(
    ui.all('Link').map((l) => ui.textOf(l)),
    ['Version 4', 'Version 3', 'Version 2'],
  );
  const text = ui.text();
  assert.match(text, /The amber lighthouse, again: Amber Lighthouse \(2 times\)/);
  assert.match(text, /Comment: Second pass/);
  assert.match(text, /Title Amber lighthouse plan/);
  const links = ui.all('Link').map((l) => [l.props.href, ui.textOf(l)]);
  assert.deepEqual(links[0], [
    'https://example.atlassian.net/wiki/pages/viewpage.action?pageId=77&pageVersion=4',
    'Version 4',
  ]);
  assert.deepEqual(
    ui.all('User').map((u) => u.props.accountId),
    ['user-4', 'user-3', 'user-2'],
  );

  // A second phrase searches the versions already read: no new request.
  await searchFor(ui, 'final plan');
  assert.equal(fetches(ui).length, 1);
  assert.equal(
    ui.messages()[0].text,
    'First appeared in version 5. Still on the page. Searched 5 versions.',
  );
  await searchFor(ui, 'nowhere');
  assert.deepEqual(ui.messages()[0], {
    appearance: 'information',
    title: 'No matches',
    text: 'No version contains "nowhere". Searched 5 versions.',
  });
});

test('an empty or too long phrase asks again and reads nothing', async () => {
  const ui = await open();
  await ui.press('Search');
  assert.match(ui.text(), /Enter a word or phrase to search for\./);
  await searchFor(ui, 'a'.repeat(201));
  assert.match(ui.text(), /Enter at most 200 characters\./);
  assert.equal(fetches(ui).length, 0);
});

test('a refusal is shown, and searching again reads again', async () => {
  let n = 0;
  const ui = await mount('app.tsx', {
    productContext: context(),
    answer: () => undefined,
    host: (cmd) =>
      cmd !== 'fetchProduct'
        ? undefined
        : ++n === 1
          ? reply({}, 404)
          : reply({ results: history, _links: {} }),
  });
  await searchFor(ui, 'draft');
  assert.deepEqual(ui.messages()[0], {
    appearance: 'error',
    title: "The page history couldn't be searched",
    text: "This page isn't available to you, or no longer exists.",
  });
  await ui.press('Search');
  assert.equal(n, 2);
  assert.equal(
    ui.messages()[0].text,
    'First appeared in version 1. Last present in version 1. Searched 5 versions.',
  );
});

/**
 * The phrase field as Confluence's page shows it, as measured on a UI Kit field there: one given a
 * `value` is put back to the last one the page received after each key, until the render that key
 * caused arrives. Here that render always arrives one key late, as on a slow machine. A field
 * without a `value` keeps what was typed, unless the dialog replaces it with a new field (another
 * key), which starts with its `defaultValue`. A real browser proves the same in the hosted journey
 * PH-07.
 */
function hostField(ui) {
  const bridge = ui.bridge;
  const rendered = () => {
    const { key, props } = ui.all('Textfield')[0];
    return { key, props: { ...props } };
  };
  const initial = ({ props }) => props.value ?? props.defaultValue ?? '';
  const onItsWay = [];
  let received = rendered();
  let shown = initial(received);
  ui.bridge = (cmd, data) => {
    const answered = bridge(cmd, data);
    if (cmd === 'reconcile') onItsWay.push(rendered());
    return answered;
  };
  const show = () => {
    if ('value' in received.props) shown = received.props.value;
  };
  const arrive = (count) => {
    for (const next of onItsWay.splice(0, count)) {
      if (next.key !== received.key) shown = initial(next);
      received = next;
      show();
    }
  };
  return {
    shown: () => shown,
    async press(key) {
      const before = onItsWay.length;
      shown = key === 'Backspace' ? shown.slice(0, -1) : shown + key;
      shown = shown.slice(0, received.props.maxLength);
      ui.all('Textfield')[0].props.onChange({ target: { value: shown } });
      show();
      await new Promise((r) => setImmediate(r));
      arrive(before);
    },
    settle: () => arrive(onItsWay.length),
  };
}

test('a phrase typed faster than the dialog renders is shown and searched whole', async () => {
  const ui = await open();
  const field = hostField(ui);
  const type = async (text) => {
    for (const key of text) await field.press(key);
    field.settle();
  };
  const clear = async () => {
    while (field.shown()) await field.press('Backspace');
  };
  await type('amber lighthouse');
  assert.equal(field.shown(), 'amber lighthouse');
  ui.all('Form')[0].props.onSubmit();
  await tick();
  field.settle();
  assert.equal(ui.all('DynamicTable')[0].props.caption, 'Versions containing "amber lighthouse"');
  // The search and its results leave the phrase as typed, to be changed and searched again.
  assert.equal(field.shown(), 'amber lighthouse');
  await type(' plan');
  assert.equal(field.shown(), 'amber lighthouse plan');
  await ui.press('Search');
  field.settle();
  assert.equal(
    ui.all('DynamicTable')[0].props.caption,
    'Versions containing "amber lighthouse plan"',
  );
  // So do the messages about the phrase, and one too long isn't cut.
  await type('x'.repeat(200));
  await ui.press('Search');
  field.settle();
  assert.equal(ui.textOf(ui.all('ErrorMessage')[0]), 'Enter at most 200 characters.');
  assert.equal(field.shown(), `amber lighthouse plan${'x'.repeat(200)}`);
  await clear();
  await ui.press('Search');
  field.settle();
  assert.equal(ui.textOf(ui.all('ErrorMessage')[0]), 'Enter a word or phrase to search for.');
  await type('draft');
  assert.equal(field.shown(), 'draft');
  await ui.press('Search');
  assert.equal(ui.all('DynamicTable')[0].props.caption, 'Versions containing "draft"');
  assert.equal(fetches(ui).length, 1);
});

test('Search or Enter before the last key is rendered searches what the field shows', async () => {
  const late = deferred();
  const ui = await open({ answers: [() => late.promise] });
  const type = (value) => ui.all('Textfield')[0].props.onChange({ target: { value } });
  const caption = () => ui.all('DynamicTable')[0].props.caption;
  // What the page still holds: the button and the form rendered before the last keys.
  const held = () => ({
    press: ui.button('Search').node.props.onClick,
    enter: ui.all('Form')[0].props.onSubmit,
  });
  let stale = held();
  type('draft');
  stale.press();
  await tick();
  assert.equal(fetches(ui).length, 1);
  assert.equal(ui.all('ErrorMessage').length, 0);
  // Also while the history is being read.
  stale = held();
  type('final plan');
  stale.enter();
  late.resolve(reply({ results: history, _links: {} }));
  await tick();
  assert.equal(caption(), 'Versions containing "final plan"');
  stale = held();
  type('amber');
  stale.enter();
  await tick();
  assert.equal(caption(), 'Versions containing "amber"');
  stale = held();
  type('');
  stale.press();
  await tick();
  assert.equal(ui.textOf(ui.all('ErrorMessage')[0]), 'Enter a word or phrase to search for.');
});

test('a second press while reading starts no second scan', async () => {
  const late = deferred();
  let n = 0;
  const ui = await mount('app.tsx', {
    productContext: context(),
    answer: () => undefined,
    host: (cmd) => (cmd === 'fetchProduct' ? (n++, late.promise) : undefined),
  });
  await ui.type('page-history-search-phrase', 'draft');
  await ui.pressTwice('Search');
  assert.equal(n, 1);
  assert.equal(ui.button('Search').loading, true);
  assert.match(ui.text(), /Searched 0 versions…/);
  late.resolve(reply({ results: history, _links: {} }));
  await tick();
  assert.equal(ui.button('Search').loading, false);
  assert.equal(ui.messages()[0].title, 'Found in 1 version');
});

test('past 1,000 versions the summary names the earliest match in the versions searched', async () => {
  const ui = await mount('app.tsx', {
    productContext: context(),
    answer: () => undefined,
    host: (cmd, data) => {
      if (cmd !== 'fetchProduct') return undefined;
      const cursor = Number(new URL(data.restPath, 'https://x').searchParams.get('cursor') ?? 0);
      const results = [];
      for (let v = 1200 - cursor; v > 1200 - cursor - 50; v--)
        results.push(version(v, v === 300 || v === 150 ? '<p>needle</p>' : '<p>hay</p>'));
      return reply({
        results,
        _links: { next: `/wiki/api/v2/pages/77/versions?cursor=${cursor + 50}` },
      });
    },
  });
  await searchFor(ui, 'needle');
  assert.deepEqual(ui.messages()[0], {
    appearance: 'success',
    title: 'Found in 1 version',
    text:
      'Earliest match in the versions searched: version 300. Last present in version 300. Searched 1,000 versions.' +
      'Only the newest 1,000 versions were searched.',
  });
});

test('only pages: a blog post or anything without a page id reads nothing', async () => {
  for (const content of [
    { id: '77', type: 'blogpost' },
    { id: '77', type: 'page', subtype: 'live' },
    { type: 'page' },
    { id: '../77', type: 'page' },
  ]) {
    const ui = await open({ extension: { content } });
    assert.equal(ui.messages()[0].title, 'Pages only', JSON.stringify(content));
    assert.equal(ui.labels().length, 0);
  }
  const overview = await open({ extension: { content: { id: 77, type: 'space' } } });
  assert.deepEqual(overview.labels(), ['Search']);
});

test('the dialog reads only for a licensed installation', async () => {
  for (const [state, app, allowed] of licenseStates) {
    const ui = await open({ environmentType: undefined, license: undefined, ...app });
    if (!allowed) {
      assert.equal(ui.messages()[0]?.title, 'No active subscription', state);
      assert.match(
        ui.text(),
        /has no active subscription on this site\. A site administrator can subscribe/,
      );
      assert.equal(ui.labels().length, 0, state);
      continue;
    }
    await searchFor(ui, 'draft');
    assert.equal(fetches(ui).length, 1, state);
  }
});

test('past the text limit the dialog says only the newest versions were searched', async () => {
  const big = 'x'.repeat(420_000);
  const ui = await open({
    answers: [
      (data) => {
        const cursor = Number(new URL(data.restPath, 'https://x').searchParams.get('cursor') ?? 0);
        const results = [];
        for (let v = 120 - cursor; v > 120 - cursor - 50; v--)
          results.push(version(v, `<p>${v === 100 ? 'needle' : `hay ${v}`} ${big}</p>`));
        return reply({
          results,
          _links: { next: `/wiki/api/v2/pages/77/versions?cursor=${cursor + 50}` },
        });
      },
    ],
  });
  await searchFor(ui, 'needle');
  assert.deepEqual(ui.messages()[0], {
    appearance: 'success',
    title: 'Found in 1 version',
    text:
      'Earliest match in the versions searched: version 100. Last present in version 100. Searched 59 versions.' +
      'Only the newest 59 versions were searched: earlier versions are too large to search here.',
  });
});

test('Enter in the field searches, and an empty phrase is an error on the field that clears the last result', async () => {
  const ui = await open();
  await ui.type('page-history-search-phrase', 'draft');
  ui.all('Form')[0].props.onSubmit();
  await tick();
  assert.equal(ui.messages()[0].title, 'Found in 1 version');
  await ui.type('page-history-search-phrase', '   ');
  ui.all('Form')[0].props.onSubmit();
  await tick();
  assert.equal(ui.messages().length, 0);
  assert.equal(ui.textOf(ui.all('ErrorMessage')[0]), 'Enter a word or phrase to search for.');
  assert.equal(ui.all('Textfield')[0].props.isInvalid, true);
  await searchFor(ui, 'plan');
  assert.equal(ui.all('ErrorMessage').length, 0);
  assert.equal(ui.all('Textfield')[0].props.isInvalid, false);
});

test('each search shows a new table, starting at its first page', async () => {
  const ui = await open();
  await searchFor(ui, 'amber');
  const first = ui.all('DynamicTable')[0];
  assert.equal(first.props.rowsPerPage, 25);
  await searchFor(ui, 'plan');
  assert.notEqual(ui.all('DynamicTable')[0].key, first.key);
});

test('a phrase changed while the history is read is the one searched; a retry hides the old result', async () => {
  const late = deferred();
  let n = 0;
  const ui = await mount('app.tsx', {
    productContext: context(),
    answer: () => undefined,
    host: (cmd) => (cmd !== 'fetchProduct' ? undefined : ++n === 1 ? reply({}, 503) : late.promise),
  });
  await searchFor(ui, 'draft');
  assert.equal(ui.messages()[0].appearance, 'error');
  await ui.press('Search');
  assert.equal(ui.messages().length, 0);
  await searchFor(ui, 'final plan');
  late.resolve(reply({ results: history, _links: {} }));
  await tick();
  assert.equal(n, 2);
  assert.equal(ui.all('DynamicTable')[0].props.caption, 'Versions containing "final plan"');
  assert.equal(
    ui.messages()[0].text,
    'First appeared in version 5. Still on the page. Searched 5 versions.',
  );
});

test('a one-version page cut short by the text limit says so in the singular', async () => {
  const big = 'x'.repeat(24_999_990);
  const ui = await open({
    answers: [
      () =>
        reply({
          results: [version(2, `<p>needle ${big}</p>`), version(1, `<p>older ${big}</p>`)],
          _links: {},
        }),
    ],
  });
  await searchFor(ui, 'needle');
  assert.match(
    ui.messages()[0].text,
    /Only the newest version was searched: earlier versions are too large to search here\.$/,
  );
});

test('on a space overview the home page is read, and its versions are linked', async () => {
  const home = version(1, '<p>Draft</p>', {
    page: { id: '88', title: 'Home', body: { storage: { value: '<p>Draft</p>' } } },
  });
  const ui = await open({
    extension: { content: { id: 88, type: 'space' } },
    answers: [() => reply({ results: [home], _links: {} })],
  });
  await searchFor(ui, 'draft');
  assert.match(fetches(ui)[0].data.restPath, /^\/wiki\/api\/v2\/pages\/88\/versions\?/);
  assert.deepEqual(
    ui.all('Link').map((l) => l.props.href),
    ['https://example.atlassian.net/wiki/pages/viewpage.action?pageId=88&pageVersion=1'],
  );
});

test('a site address Forge gives that is not a plain https origin links nothing', async () => {
  for (const siteUrl of ['javascript:alert(1)', 'http://example.atlassian.net', 'https://x/a', 7]) {
    const ui = await open({ siteUrl });
    await searchFor(ui, 'draft');
    assert.equal(ui.all('Link').length, 0, String(siteUrl));
    assert.match(ui.text(), /Version 1/, String(siteUrl));
  }
});
