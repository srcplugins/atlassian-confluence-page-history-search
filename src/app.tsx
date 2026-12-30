import React, { useRef, useState } from 'react';
import ForgeReconciler, {
  DynamicTable,
  ErrorMessage,
  Form,
  Label,
  Link,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Stack,
  Strong,
  Text,
  Textfield,
  User,
  useProductContext,
} from '@forge/react';
import { requestConfluence } from '@forge/bridge';
import { normalizePhrase, phraseLimit, summarize, type Match } from './history';
import { mayRun, unlicensedMessage } from './license';
import { scan, ScanError, type ScanResult } from './scan';

type Context = ReturnType<typeof useProductContext>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The page the dialog was opened on. On a space's overview Forge says `space`, with the home page
 * as the content. Anything else (a blog post, a whiteboard, a live doc) isn't a page.
 */
function pageOf(context: Context): string | null {
  const extension: unknown = context?.extension;
  const content = isRecord(extension) && isRecord(extension.content) ? extension.content : {};
  const id: unknown = typeof content.id === 'number' ? String(content.id) : content.id;
  return (content.type === 'page' || content.type === 'space') &&
    (content.subtype === undefined || content.subtype === null) &&
    typeof id === 'string' &&
    /^[1-9]\d{0,19}$/.test(id)
    ? id
    : null;
}

/** The site's own address, for links to a version; null when Forge didn't give a usable one. */
function siteOf(context: Context): string | null {
  const site: unknown = context?.siteUrl;
  return typeof site === 'string' && /^https:\/\/[\w.-]+(?::\d+)?$/.test(site) ? site : null;
}

function formatDate(iso: string, context: Context) {
  const locale = typeof context?.locale === 'string' ? context.locale.replace('_', '-') : undefined;
  const timeZone = typeof context?.timezone === 'string' ? context.timezone : undefined;
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(date);
  } catch {
    return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

type Outcome =
  | { kind: 'results'; id: number; phrase: string; matches: Match[]; scanned: ScanResult }
  | { kind: 'error'; text: string };

function App() {
  const context = useProductContext();
  // What the phrase field shows. Not state: nothing is drawn from it, and Search or Enter can come
  // before the last key's render reaches the page, which then still holds the render before it.
  const phrase = useRef('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The versions read once for this dialog, searched again for each phrase; gone when it closes.
  const scanned = useRef<ScanResult | null>(null);
  const running = useRef(false);
  // A phrase searched while the history is being read: searched as soon as the read finishes.
  const pending = useRef<string | null>(null);
  const searches = useRef(0);

  if (!context) return <Text>Loading…</Text>;
  const pageId = pageOf(context);
  if (!pageId)
    return (
      <SectionMessage appearance="information" title="Pages only">
        <Text>Page History Search works on pages only.</Text>
      </SectionMessage>
    );
  if (!mayRun(context))
    return (
      <SectionMessage appearance="warning" title="No active subscription">
        <Text>{unlicensedMessage}</Text>
      </SectionMessage>
    );
  const page: string = pageId;
  const site = siteOf(context);

  async function search() {
    if (running.current) {
      pending.current = phrase.current;
      return;
    }
    const wanted = normalizePhrase(phrase.current);
    if (!wanted) {
      setOutcome(null);
      setNotice(
        phrase.current.trim() === ''
          ? 'Enter a word or phrase to search for.'
          : `Enter at most ${phraseLimit} characters.`,
      );
      return;
    }
    setNotice(null);
    running.current = true;
    setBusy(true);
    try {
      if (!scanned.current) {
        setOutcome(null);
        setProgress(0);
        scanned.current = await scan(page, requestConfluence, setProgress);
      }
      const result = scanned.current;
      const later = pending.current === null ? null : normalizePhrase(pending.current);
      setOutcome({
        kind: 'results',
        id: ++searches.current,
        phrase: later ?? wanted,
        matches: result.history.search(later ?? wanted),
        scanned: result,
      });
    } catch (error) {
      setOutcome({
        kind: 'error',
        text:
          error instanceof ScanError
            ? error.message
            : 'The page history could not be searched. Try again.',
      });
    } finally {
      pending.current = null;
      running.current = false;
      setProgress(null);
      setBusy(false);
    }
  }

  return (
    <Stack space="space.200">
      {/* A form, so Enter in the field searches as the button does. */}
      <Form onSubmit={() => void search()}>
        <Stack space="space.200">
          <Stack space="space.050">
            <Label labelFor="page-history-search-phrase">Find text in this page's versions</Label>
            {/*
              No `value`: UI Kit puts a field with one back to its last rendered text after each key,
              until the next render crosses the bridge, so a key pressed meanwhile would lose letters.
            */}
            <Textfield
              id="page-history-search-phrase"
              name="phrase"
              isInvalid={notice !== null}
              onChange={(event) => {
                phrase.current = event.target.value;
              }}
            />
            {notice ? <ErrorMessage>{notice}</ErrorMessage> : null}
          </Stack>
          <LoadingButton appearance="primary" isLoading={busy} onClick={() => void search()}>
            Search
          </LoadingButton>
        </Stack>
      </Form>
      {progress !== null ? <Text>{`Searched ${count(progress, 'version')}…`}</Text> : null}
      {outcome?.kind === 'error' ? (
        <SectionMessage appearance="error" title="The page history couldn't be searched">
          <Text>{outcome.text}</Text>
        </SectionMessage>
      ) : null}
      {outcome?.kind === 'results' ? (
        <Results outcome={outcome} pageId={page} site={site} context={context} />
      ) : null}
    </Stack>
  );
}

function Results({
  outcome,
  pageId,
  site,
  context,
}: {
  outcome: Extract<Outcome, { kind: 'results' }>;
  pageId: string;
  site: string | null;
  context: Context;
}) {
  const { history, stopped } = outcome.scanned;
  const searched = count(history.versions.length, 'version');
  const newest =
    history.versions.length === 1
      ? 'Only the newest version was'
      : `Only the newest ${searched} were`;
  const limited =
    stopped === 'versions'
      ? `${newest} searched.`
      : stopped === 'size'
        ? `${newest} searched: earlier versions are too large to search here.`
        : null;
  const summary = summarize(outcome.matches, history);
  if (!summary)
    return (
      <SectionMessage appearance="information" title="No matches">
        <Text>{`No version contains "${outcome.phrase}". Searched ${searched}.`}</Text>
        {limited ? <Text>{limited}</Text> : null}
      </SectionMessage>
    );
  const rows = outcome.matches.map(({ version, snippet, inTitle }) => ({
    key: `v${version.number}`,
    cells: [
      {
        key: 'version',
        content: site ? (
          <Link
            href={`${site}/wiki/pages/viewpage.action?pageId=${pageId}&pageVersion=${version.number}`}
            openNewTab
          >
            {`Version ${version.number}`}
          </Link>
        ) : (
          <Text>{`Version ${version.number}`}</Text>
        ),
      },
      {
        key: 'saved',
        content: (
          <Stack space="space.050">
            <Text>{formatDate(version.createdAt, context)}</Text>
            {version.authorId ? <User accountId={version.authorId} /> : null}
          </Stack>
        ),
      },
      {
        key: 'found',
        content: (
          <Stack space="space.050">
            {inTitle ? (
              <Text>
                <Lozenge>Title</Lozenge> {version.title}
              </Text>
            ) : null}
            {snippet ? (
              <Text>
                {snippet.before}
                <Strong>{snippet.match}</Strong>
                {snippet.after}
                {snippet.count > 1 ? ` (${snippet.count} times)` : ''}
              </Text>
            ) : null}
            {version.message ? <Text>{`Comment: ${version.message}`}</Text> : null}
          </Stack>
        ),
      },
    ],
  }));
  const first = limited
    ? `Earliest match in the versions searched: version ${summary.first}.`
    : `First appeared in version ${summary.first}.`;
  const last = summary.current ? 'Still on the page.' : `Last present in version ${summary.last}.`;
  return (
    <Stack space="space.200">
      <SectionMessage
        appearance="success"
        title={`Found in ${count(outcome.matches.length, 'version')}`}
      >
        <Text>{`${first} ${last} Searched ${searched}.`}</Text>
        {limited ? <Text>{limited}</Text> : null}
      </SectionMessage>
      {/* A new table for each search, so its pages start again at the newest matches. */}
      <DynamicTable
        key={outcome.id}
        caption={`Versions containing "${outcome.phrase}"`}
        head={{
          cells: [
            { key: 'version', content: 'Version' },
            { key: 'saved', content: 'Saved' },
            { key: 'found', content: 'Found' },
          ],
        }}
        rows={rows}
        rowsPerPage={25}
      />
    </Stack>
  );
}

ForgeReconciler.render(<App />);
