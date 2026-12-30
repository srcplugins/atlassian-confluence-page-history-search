import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { storageText } = await import('../src/text.ts');
const { History, normalizePhrase, readVersionsPage, summarize, textLimit } =
  await import('../src/history.ts');

const version = (number, storage, extra = {}) => ({
  number,
  title: 'Release notes',
  message: '',
  authorId: 'u1',
  createdAt: '2026-12-01T10:00:00.000Z',
  storage,
  ...extra,
});

test('page text keeps what a reader sees and leaves out markup and macro settings', () => {
  const storage =
    '<h1>Plan</h1><p>The <strong>amber</strong>&nbsp;light&shy;house &amp; co &#8212; &#x41;</p>' +
    '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">amber lighthouse</ac:parameter>' +
    '<ac:plain-text-body><![CDATA[x < y && z]]></ac:plain-text-body></ac:structured-macro>' +
    '<table><tr><td>left</td><td>right</td></tr></table><!-- amber hidden --><a href="https://amber.example">link</a>';
  assert.equal(
    storageText(storage),
    'Plan The amber lighthouse & co — A x < y && z left right link',
  );
});

test('words in neighboring blocks stay apart, inline marks join', () => {
  assert.equal(storageText('<p>amber</p><p>lighthouse</p>'), 'amber lighthouse');
  assert.equal(storageText('<p>am<em>ber</em></p>'), 'amber');
  assert.equal(storageText('a<br/>b'), 'a b');
});

test('entities outside Unicode, and unknown names, stay as written', () => {
  assert.equal(storageText('&#0; &#x110000; &#xD800; &bogus;'), '&#0; &#x110000; &#xD800; &bogus;');
});

test('a phrase is trimmed, collapsed and lower-cased; empty or over 200 characters is nothing', () => {
  assert.equal(normalizePhrase('  Amber \n  LIGHTHOUSE '), 'amber lighthouse');
  assert.equal(normalizePhrase(' \t '), null);
  assert.equal(normalizePhrase('a'.repeat(200)), 'a'.repeat(200));
  assert.equal(normalizePhrase('a'.repeat(201)), null);
});

test('search finds the phrase in text and titles, newest first, with a snippet and count', () => {
  const history = new History();
  history.add([
    version(4, '<p>Nothing here</p>', { title: 'Amber Lighthouse notes', message: 'renamed' }),
    version(3, '<p>One amber   lighthouse and another Amber\nLighthouse.</p>'),
    version(2, '<p>amber lighthouse</p>'),
    version(1, '<p>start</p>'),
  ]);
  const matches = history.search('amber lighthouse');
  assert.deepEqual(
    matches.map((m) => [m.version.number, m.inTitle, m.snippet?.count ?? 0]),
    [
      [4, true, 0],
      [3, false, 2],
      [2, false, 1],
    ],
  );
  assert.deepEqual(matches[1].snippet, {
    before: 'One ',
    match: 'amber lighthouse',
    after: ' and another Amber Lighthouse.',
    count: 2,
  });
  assert.equal(matches[0].version.message, 'renamed');
  assert.deepEqual(summarize(matches, history), { first: 2, last: 4, current: true });
  assert.deepEqual(summarize(history.search('start'), history), {
    first: 1,
    last: 1,
    current: false,
  });
  assert.equal(summarize(history.search('absent'), history), null);
});

test('a long snippet is cut to its context with ellipses', () => {
  const history = new History();
  history.add([version(1, `<p>${'x'.repeat(100)} needle ${'y'.repeat(100)}</p>`)]);
  const { snippet } = history.search('needle')[0];
  assert.equal(snippet.before, `…${'x'.repeat(59)} `);
  assert.equal(snippet.after, ` ${'y'.repeat(59)}…`);
});

test('versions sharing a text keep it once; the text limit stops the scan', () => {
  const history = new History();
  assert.equal(
    history.add([version(3, '<p>same</p>'), version(2, 'same'), version(1, '<p>other</p>')]),
    true,
  );
  assert.equal(history.texts.length, 2);
  const big = new History();
  const half = 'a'.repeat(textLimit / 2);
  assert.equal(big.add([version(3, half), version(2, `${half}b`)]), false);
  assert.deepEqual(
    big.versions.map((v) => v.number),
    [3],
  );
});

const answer = (results, next) => ({ results, _links: next === undefined ? {} : { next } });
const entry = (number, extra = {}) => ({
  number,
  message: 'm',
  minorEdit: false,
  authorId: 'u1',
  createdAt: '2026-12-01T10:00:00.000Z',
  page: {
    id: '77',
    title: 'T',
    body: { storage: { representation: 'storage', value: '<p>x</p>' } },
  },
  ...extra,
});

test('a versions answer is read, and its next link kept only on this page', () => {
  assert.deepEqual(readVersionsPage(answer([entry(2)]), '77'), {
    versions: [version(2, '<p>x</p>', { title: 'T', message: 'm' })],
    next: null,
  });
  const next = '/wiki/api/v2/pages/77/versions?cursor=abc&limit=50';
  assert.equal(readVersionsPage(answer([], next), '77').next, next);
  assert.equal(
    readVersionsPage(answer([], '/api/v2/pages/77/versions?cursor=a'), '77').next,
    '/wiki/api/v2/pages/77/versions?cursor=a',
  );
  for (const bad of [
    '/wiki/api/v2/pages/78/versions?cursor=a',
    'https://evil.example/wiki/api/v2/pages/77/versions?x',
    '/wiki/api/v2/pages/77/versions?x=/../../users',
    '//evil.example/wiki/api/v2/pages/77/versions?x',
    '/wiki/api/v2/pages/77/versionsX?x',
    42,
  ])
    assert.throws(
      () => readVersionsPage(answer([], bad), '77'),
      { name: 'MalformedError' },
      String(bad),
    );
});

test('a malformed version is refused, never read as an empty history', () => {
  const bodies = [
    null,
    {},
    { results: 'x' },
    answer([entry(0)]),
    answer([entry(1.5)]),
    answer([entry(2, { page: { id: '78', title: 'T', body: { storage: { value: '' } } } })]),
    answer([entry(2, { page: { id: '77', title: 'T', body: {} } })]),
    answer([entry(2, { page: { id: '77', title: 5, body: { storage: { value: '' } } } })]),
    answer([entry(2, { createdAt: 'yesterday' })]),
    answer([entry(2, { message: 7 })]),
    answer([entry(2, { authorId: {} })]),
  ];
  for (const body of bodies)
    assert.throws(
      () => readVersionsPage(body, '77'),
      { name: 'MalformedError' },
      JSON.stringify(body),
    );
  const empty = readVersionsPage(answer([entry(2, { message: null, authorId: '' })]), '77');
  assert.equal(empty.versions[0].message, '');
  assert.equal(empty.versions[0].authorId, null);
});

test('task bookkeeping, editor placeholders and a new-editor node counted once are not page text', () => {
  const tasks =
    '<ac:task-list><ac:task><ac:task-id>7</ac:task-id><ac:task-uuid>9f1c2a4e</ac:task-uuid>' +
    '<ac:task-status>incomplete</ac:task-status><ac:task-body>Ship the amber lighthouse</ac:task-body>' +
    '</ac:task></ac:task-list><p><ac:placeholder>Type here</ac:placeholder></p>';
  const decisions =
    '<ac:adf-extension><ac:adf-node type="decision-list"><ac:adf-attribute key="local-id">d1</ac:adf-attribute>' +
    '<ac:adf-node type="decision-item"><ac:adf-attribute key="state">DECIDED</ac:adf-attribute>' +
    '<ac:adf-content>Use the amber lighthouse</ac:adf-content></ac:adf-node></ac:adf-node>' +
    '<ac:adf-fallback><ul><li>Use the amber lighthouse</li></ul></ac:adf-fallback></ac:adf-extension>';
  assert.equal(storageText(tasks), 'Ship the amber lighthouse');
  assert.equal(storageText(decisions), 'Use the amber lighthouse');
  const history = new History();
  history.add([version(2, decisions), version(1, tasks)]);
  for (const hidden of ['complete', 'decided', 'type here', 'd1'])
    assert.deepEqual(history.search(hidden), [], hidden);
  assert.equal(history.search('amber lighthouse')[0].snippet.count, 1);
});

test('every XHTML named entity is decoded, by its exact name', () => {
  assert.equal(
    storageText('<p>M&uuml;ller &eacute;t&eacute; &Eacute; &AElig; &euro;&apos; &AMP;</p>'),
    "Müller été É Æ €' &AMP;",
  );
});

test('a date, a status label and a linked page title are page text; a mention is not', () => {
  // Storage as Confluence keeps it: a date's value, a status macro's settings and a link's
  // target are attributes or parameters, which a reader sees rendered.
  assert.equal(
    storageText('<p>Due <time datetime="2026-12-12" /> at noon.</p>'),
    'Due 2026-12-12 at noon.',
  );
  const status = (title) =>
    `<p>State: <ac:structured-macro ac:name="status" ac:schema-version="1" ac:macro-id="a1"><ac:parameter ac:name="colour">Yellow</ac:parameter><ac:parameter ac:name="title">${title}</ac:parameter></ac:structured-macro> now</p>`;
  assert.equal(storageText(status('In &amp; review')), 'State: In & review now');
  assert.equal(storageText(status('')), 'State: now');
  assert.equal(
    storageText(
      '<p>See <ac:link><ri:page ri:space-key="PL" ri:content-title="Keeper &amp; log" ri:version-at-save="3" /></ac:link>.</p>',
    ),
    'See Keeper & log.',
  );
  assert.equal(
    storageText(
      `<p>Read <ac:link><ri:blog-post ri:content-title='Lamp news' ri:posting-day="2026/12/01" /></ac:link></p>`,
    ),
    'Read Lamp news',
  );
  // A link with its own text shows that text, not the title.
  assert.equal(
    storageText(
      '<p><ac:link><ri:page ri:content-title="Hidden title" /><ac:link-body>the <em>log</em></ac:link-body></ac:link></p>',
    ),
    'the log',
  );
  assert.equal(
    storageText(
      '<p><ac:link><ri:page ri:content-title="Hidden title" /><ac:plain-text-link-body><![CDATA[plain log]]></ac:plain-text-link-body></ac:link></p>',
    ),
    'plain log',
  );
  // A mention stores only an account ID; an attachment link isn't a page title.
  assert.equal(
    storageText('<p>Ask <ac:link><ri:user ri:account-id="an-account" /></ac:link> today</p>'),
    'Ask today',
  );
  assert.equal(
    storageText('<p><ac:link><ri:attachment ri:filename="plan.pdf" /></ac:link></p>'),
    '',
  );
  // Other macros' settings stay out, and a time without a value adds nothing.
  assert.equal(
    storageText(
      '<ac:structured-macro ac:name="info"><ac:parameter ac:name="title">Note title</ac:parameter><ac:rich-text-body><p>Body</p></ac:rich-text-body></ac:structured-macro><time />',
    ),
    'Body',
  );
});

test('a link shown as a card, an attachment on another page and attribute values are not page text', () => {
  // As Confluence stores a smart link the editor inserts (measured with its ADF-to-storage
  // conversion): only the address, which the reader sees as a card.
  assert.equal(
    storageText(
      '<p>See <a href="https://example.test/wiki/spaces/S/pages/1" data-card-appearance="inline">https://example.test/wiki/spaces/S/pages/1</a> now</p>',
    ),
    'See now',
  );
  assert.equal(
    storageText('<p>See <a href="https://example.com">the site</a></p>'),
    'See the site',
  );
  // An attachment link names the file's page inside its own target: that page isn't the link.
  assert.equal(
    storageText(
      '<p><ac:link><ri:attachment ri:filename="plan.pdf"><ri:page ri:content-title="Other" /></ri:attachment></ac:link></p>',
    ),
    '',
  );
  // A raw ">" in a quoted attribute value doesn't end the tag.
  assert.equal(
    storageText('<p>See <ac:link><ri:page ri:content-title="A > B" /></ac:link> now</p>'),
    'See A > B now',
  );
  assert.equal(
    storageText(
      '<p>see <ac:link><ri:page ri:content-title="A > B" /><ac:link-body>the log</ac:link-body></ac:link> now</p>',
    ),
    'see the log now',
  );
  assert.equal(
    storageText('<p><ac:image ac:alt="x > y"><ri:url ri:value="u" /></ac:image>Pic</p>'),
    'Pic',
  );
  // A link or status left open doesn't hide the rest of the page.
  assert.equal(
    storageText('<p>a <ac:link><ri:page ri:content-title="T" /></p><p>rest of page</p>'),
    'a rest of page',
  );
  // A date with text of its own is read once; a status written with single quotes keeps its label.
  assert.equal(storageText('<p><time datetime="2026-12-12">Dec 12</time></p>'), 'Dec 12');
  assert.equal(
    storageText(
      "<p><ac:structured-macro ac:name='status'><ac:parameter ac:name='title'>Done</ac:parameter></ac:structured-macro></p>",
    ),
    'Done',
  );
});

test('a capital dotted I before a link, status or mention leaves the text after it whole', () => {
  // U+0130 lower-cases to two code units, so a position found in lower-cased text is off by one
  // for each of them when used on the page as stored.
  assert.equal(
    storageText(
      '<p>İİİİ <ac:link><ri:page ri:content-title="Keeper" /></ac:link> rest of the sentence</p>',
    ),
    'İİİİ Keeper rest of the sentence',
  );
  assert.equal(
    storageText(
      '<p>İstanbul: <ac:structured-macro ac:name="status"><ac:parameter ac:name="title">Done</ac:parameter></ac:structured-macro> since Monday</p>',
    ),
    'İstanbul: Done since Monday',
  );
  assert.equal(
    storageText(
      '<p>İİ ask <ac:link><ri:user ri:account-id="an-account" /></ac:link> about the lighthouse</p>',
    ),
    'İİ ask about the lighthouse',
  );
  // A card holds only its address, which isn't the page's words.
  assert.equal(
    storageText(
      '<p>İİİ see <a href="https://example.invalid/x" data-card-appearance="inline">https://example.invalid/x</a> for the tide table</p>',
    ),
    'İİİ see for the tide table',
  );
  // A closing tag repeats its opening tag's name as written, whatever its case.
  assert.equal(
    storageText(
      '<p>a <AC:LINK><RI:PAGE RI:CONTENT-TITLE="Keeper" /></AC:LINK> b <A HREF="https://example.invalid/x" DATA-CARD-APPEARANCE="inline">https://example.invalid/x</A> c</p>',
    ),
    'a Keeper b c',
  );
});

test('reading time grows with the page, not with the page times its status labels', () => {
  // 6,000 tracker rows, about 900,000 characters. Searching the whole page again for each label
  // takes seconds; one pass takes a few hundredths.
  const count = 6000;
  const row = (n) =>
    `<tr><td>Task ${n} — Größe</td><td><ac:structured-macro ac:name="status"><ac:parameter ac:name="title">Open</ac:parameter></ac:structured-macro></td></tr>`;
  const rows = Array.from({ length: count }, (_, n) => row(n));
  const storage = `<table><tbody>${rows.join('')}</tbody></table>`;
  const started = performance.now();
  const text = storageText(storage);
  const took = performance.now() - started;
  assert.equal(text, Array.from({ length: count }, (_, n) => `Task ${n} — Größe Open`).join(' '));
  assert.ok(took < 1000, `took ${Math.round(took)} ms`);
});

test('case is ignored the way a reader expects, and a snippet never splits a character', () => {
  const found = (storage, phrase) => {
    const history = new History();
    history.add([version(1, storage)]);
    return history.search(normalizePhrase(phrase)).length;
  };
  assert.equal(found('<p>Café menu</p>', 'Café'), 1);
  assert.equal(found('<p>Café menu</p>', 'Café'), 1);
  assert.equal(found('<p>ΛΟΓΟΣΤΗΣ</p>', 'ΛΟΓΟΣ'), 1);
  assert.equal(found('<p>light­house</p>', 'lighthouse'), 1);
  const history = new History();
  history.add([version(1, `<p>${'😀'.repeat(40)} needle ${'😀'.repeat(40)}</p>`)]);
  const { snippet } = history.search('needle')[0];
  const alone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  assert.doesNotMatch(snippet.before + snippet.after, alone);
  assert.equal(snippet.match, 'needle');
});
