import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { scan, ScanError } = await import('../src/scan.ts');
const { textLimit } = await import('../src/history.ts');
const unreadable = 'Confluence returned data the app could not read. Try again.';

const first = '/wiki/api/v2/pages/77/versions?body-format=storage&limit=50&sort=-modified-date';
const entry = (number, text = `<p>v${number}</p>`) => ({
  number,
  message: '',
  authorId: 'u1',
  createdAt: '2026-12-01T10:00:00.000Z',
  page: { id: '77', title: 'T', body: { storage: { representation: 'storage', value: text } } },
});
/** A Confluence double holding versions `total`..1, answering 50 a request newest first. */
function site(total, { status = {}, mangle = {}, text = (v) => `<p>v${v}</p>` } = {}) {
  const calls = [];
  const request = async (path, init) => {
    calls.push({ path, init });
    const n = calls.length;
    if (status[n])
      return new Response('{}', { status: status[n].code, headers: status[n].headers });
    const cursor = Number(new URL(path, 'https://x').searchParams.get('cursor') ?? 0);
    const numbers = [];
    for (let v = total - cursor; v > Math.max(0, total - cursor - 50); v--) numbers.push(v);
    const done = total - cursor - 50 <= 0;
    const body = {
      results: numbers.map((v) => entry(v, text(v))),
      _links: done ? {} : { next: `/wiki/api/v2/pages/77/versions?cursor=${cursor + 50}&limit=50` },
    };
    return new Response(JSON.stringify(mangle[n] ? mangle[n](body) : body), { status: 200 });
  };
  return { calls, request };
}

test('reads every version, 50 a request, following next links on the same page', async () => {
  const { calls, request } = site(120);
  const heard = [];
  const result = await scan('77', request, (n) => heard.push(n));
  assert.equal(result.stopped, null);
  assert.equal(result.history.versions.length, 120);
  assert.deepEqual(heard, [50, 100, 120]);
  assert.deepEqual(
    calls.map((c) => c.path),
    [
      first,
      '/wiki/api/v2/pages/77/versions?cursor=50&limit=50',
      '/wiki/api/v2/pages/77/versions?cursor=100&limit=50',
    ],
  );
  assert.deepEqual(calls[0].init, { headers: { Accept: 'application/json' } });
});

test('stops at the newest 1,000 versions and says so', async () => {
  const { calls, request } = site(1030);
  const result = await scan('77', request);
  assert.equal(result.stopped, 'versions');
  assert.equal(result.history.versions.length, 1000);
  assert.equal(calls.length, 20);
  assert.equal(Math.min(...result.history.versions.map((v) => v.number)), 31);
});

test('exactly 1,000 versions are all searched, without a limit notice', async () => {
  const result = await scan('77', site(1000).request);
  assert.equal(result.stopped, null);
  assert.equal(result.history.versions.length, 1000);
});

test('refusals become messages the dialog shows, and nothing is retried', async () => {
  const cases = [
    [403, {}, "This page isn't available to you, or no longer exists."],
    [404, {}, "This page isn't available to you, or no longer exists."],
    [401, {}, "This page isn't available to you, or no longer exists."],
    [429, { 'Retry-After': '7' }, 'Confluence is busy. Try again in 7 seconds.'],
    [429, { 'Retry-After': 'soon' }, 'Confluence is busy. Try again in a moment.'],
    [500, {}, "Confluence couldn't return the page history (HTTP 500). Try again."],
  ];
  for (const [code, headers, text] of cases) {
    const { calls, request } = site(120, { status: { 2: { code, headers } } });
    await assert.rejects(scan('77', request), (e) => e instanceof ScanError && e.message === text);
    assert.equal(calls.length, 2, String(code));
  }
});

test('a connection failure, malformed data or a looping walk is refused', async () => {
  await assert.rejects(
    scan('77', async () => {
      throw new TypeError('network');
    }),
    { message: 'Connection to Confluence failed. Try again.' },
  );
  await assert.rejects(
    scan('77', async () => new Response('not json', { status: 200 })),
    { message: unreadable },
  );
  const repeat = site(120, { mangle: { 2: (b) => ({ ...b, results: [entry(120)] }) } });
  await assert.rejects(scan('77', repeat.request), { message: unreadable });
  const stalled = site(120, { mangle: { 2: (b) => ({ ...b, results: [] }) } });
  await assert.rejects(scan('77', stalled.request), { message: unreadable });
  const elsewhere = site(120, {
    mangle: { 1: (b) => ({ ...b, _links: { next: '/wiki/api/v2/pages/78/versions?cursor=50' } }) },
  });
  await assert.rejects(scan('77', elsewhere.request), { message: unreadable });
  assert.equal(elsewhere.calls.length, 1);
  const calls = [];
  await assert.rejects(
    scan('../77', async (p) => {
      calls.push(p);
      return new Response('{}');
    }),
    { message: unreadable },
  );
  assert.equal(calls.length, 0);
});

test('an empty history or a version read twice is refused; versions out of date order are kept', async () => {
  const empty = async () => new Response(JSON.stringify({ results: [], _links: {} }));
  await assert.rejects(scan('77', empty), { message: unreadable });
  const twice = site(10, {
    mangle: { 1: (b) => ({ ...b, results: [entry(10), entry(10), entry(9)] }) },
  });
  await assert.rejects(scan('77', twice.request), { message: unreadable });
  // A version the second answer repeats from the first.
  const again = site(120, {
    mangle: { 2: (b) => ({ ...b, results: [entry(119), ...b.results.slice(1)] }) },
  });
  await assert.rejects(scan('77', again.request), { message: unreadable });
  // Versions saved with tied or out-of-order dates come in another order; each is read once.
  const shuffled = site(5, {
    mangle: { 1: (b) => ({ ...b, results: [5, 4, 2, 3, 1].map((n) => entry(n)) }) },
  });
  const result = await scan('77', shuffled.request);
  assert.deepEqual(
    result.history.versions.map((v) => v.number),
    [5, 4, 2, 3, 1],
  );
  assert.equal(result.stopped, null);
});

test('the scan makes at most 20 requests, even when answers hold fewer than 50 versions', async () => {
  // Confluence answers one version a request, with a next link each time.
  let requests = 0;
  const request = async () => {
    requests++;
    const number = 1200 - requests + 1;
    return new Response(
      JSON.stringify({
        results: [entry(number)],
        _links: { next: `/wiki/api/v2/pages/77/versions?cursor=c${requests}&limit=1` },
      }),
    );
  };
  const result = await scan('77', request);
  assert.equal(requests, 20);
  assert.equal(result.history.versions.length, 20);
  assert.equal(result.stopped, 'versions');
});

test('a last answer holding more than the room left stops at 1,000 and says so', async () => {
  // 1,010 versions: after 19 answers of 50 (950 read), the 20th holds the last 60 with no next link.
  const { request } = site(1010, {
    mangle: {
      20: () => ({
        _links: {},
        results: Array.from({ length: 60 }, (_, i) => entry(60 - i)),
      }),
    },
  });
  const result = await scan('77', request);
  assert.equal(result.stopped, 'versions');
  assert.equal(result.history.versions.length, 1000);
});

test('past the text limit the scan stops with what it read; a newest version over it is refused', async () => {
  const big = 'x'.repeat(Math.ceil(textLimit / 60));
  const { request } = site(120, { text: (v) => `<p>${v} ${big}</p>` });
  const result = await scan('77', request);
  assert.equal(result.stopped, 'size');
  assert.equal(result.history.versions.length, 59);
  const huge = site(3, { text: () => `<p>${'y'.repeat(textLimit + 1)}</p>` });
  await assert.rejects(scan('77', huge.request), {
    message: "This page's newest version is too large to search here.",
  });
});
