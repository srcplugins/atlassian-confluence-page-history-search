// A page's versions as the versions read returns them, and searching them for a phrase.
import { storageText } from './text';

/** The newest versions searched, at most (owner, 2026-12-12). */
export const versionLimit = 1000;
/** Versions a request with bodies: Confluence returns 50 whatever larger limit is asked. */
export const pageSize = 50;
/**
 * The page text kept in memory, at most, in characters across the distinct texts read: a history
 * of very large versions stops there rather than exhausting the browser.
 */
export const textLimit = 25_000_000;
export const phraseLimit = 200;
const snippetContext = 60;

export interface Version {
  number: number;
  title: string;
  /** The version comment; empty when there is none. */
  message: string;
  authorId: string | null;
  createdAt: string;
  /** Index into the scan's distinct texts. */
  text: number;
}

/** What one versions request returned, checked. */
export interface VersionsPage {
  versions: {
    number: number;
    title: string;
    message: string;
    authorId: string | null;
    createdAt: string;
    storage: string;
  }[];
  /** The next request's path, or null at the end. */
  next: string | null;
}

export class MalformedError extends Error {
  override name = 'MalformedError';
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads one answer of `GET /wiki/api/v2/pages/{id}/versions?body-format=storage`. Anything not of
 * the documented shape, a version of another page, or a next link that leads elsewhere throws
 * MalformedError: malformed data is never an empty history.
 */
export function readVersionsPage(body: unknown, pageId: string): VersionsPage {
  if (!isRecord(body) || !Array.isArray(body.results)) throw new MalformedError('results');
  const versions = body.results.map((entry: unknown) => {
    if (!isRecord(entry) || !isRecord(entry.page)) throw new MalformedError('version');
    const { number, message, authorId, createdAt, page } = entry;
    const storage =
      isRecord(page.body) && isRecord(page.body.storage) ? page.body.storage.value : undefined;
    if (
      typeof number !== 'number' ||
      !Number.isSafeInteger(number) ||
      number < 1 ||
      String(page.id) !== pageId ||
      typeof page.title !== 'string' ||
      typeof storage !== 'string' ||
      typeof createdAt !== 'string' ||
      Number.isNaN(Date.parse(createdAt)) ||
      (message !== undefined && message !== null && typeof message !== 'string') ||
      (authorId !== undefined && authorId !== null && typeof authorId !== 'string')
    )
      throw new MalformedError('version');
    return {
      number,
      title: page.title,
      message: typeof message === 'string' ? message : '',
      authorId: typeof authorId === 'string' && authorId !== '' ? authorId : null,
      createdAt,
      storage,
    };
  });
  const links = isRecord(body._links) ? body._links : {};
  const next = links.next;
  if (next === undefined || next === null) return { versions, next: null };
  if (typeof next !== 'string') throw new MalformedError('next');
  // Confluence gives the next page as a path on this site, with or without its /wiki prefix.
  const path = next.startsWith('/wiki/') ? next : `/wiki${next}`;
  const prefix = `/wiki/api/v2/pages/${pageId}/versions?`;
  if (!path.startsWith(prefix) || /\.\.|\/\/|[\s\\#]/.test(path.slice(1)))
    throw new MalformedError('next');
  return { versions, next: path };
}

/**
 * Text as compared: composed (an accent typed as one character or two is the same), lower-cased,
 * and the final sigma folded into sigma, as lower-casing a whole word and a part of it differ.
 */
const fold = (text: string) => text.normalize('NFC').toLowerCase().replace(/ς/g, 'σ');

/** The phrase as searched: whitespace collapsed, case ignored. Null when there is nothing to find. */
export function normalizePhrase(phrase: string): string | null {
  const collapsed = phrase.replace(/\s+/g, ' ').trim();
  return collapsed === '' || collapsed.length > phraseLimit ? null : fold(collapsed);
}

/**
 * Collects scanned versions, keeping each distinct page text once: consecutive versions often
 * share their text, so a long history of small edits costs little memory.
 */
export class History {
  readonly versions: Version[] = [];
  readonly texts: string[] = [];
  private readonly lower: string[] = [];
  private readonly index = new Map<string, number>();
  private characters = 0;
  private lastStorage: string | null = null;
  private lastText = '';

  /** Adds versions; false once the text limit is reached (that version and later ones left out). */
  add(page: VersionsPage['versions']): boolean {
    for (const version of page) {
      // Consecutive versions often keep the same body: reuse its text without reading it again.
      const text =
        version.storage === this.lastStorage ? this.lastText : storageText(version.storage);
      this.lastStorage = version.storage;
      this.lastText = text;
      let at = this.index.get(text);
      if (at === undefined) {
        if (this.characters + text.length > textLimit) return false;
        this.characters += text.length;
        at = this.texts.length;
        this.texts.push(text);
        this.lower.push(fold(text));
        this.index.set(text, at);
      }
      const { number, title, message, authorId, createdAt } = version;
      this.versions.push({ number, title, message, authorId, createdAt, text: at });
    }
    return true;
  }

  /** Every version containing the phrase (already normalized), newest first. */
  search(phrase: string): Match[] {
    const hits = new Map<number, Snippet | null>();
    const snippetOf = (i: number) => {
      if (!hits.has(i)) hits.set(i, snippet(this.texts[i] ?? '', this.lower[i] ?? '', phrase));
      return hits.get(i) ?? null;
    };
    const matches: Match[] = [];
    for (const version of [...this.versions].sort((a, b) => b.number - a.number)) {
      const inText = snippetOf(version.text);
      const inTitle = fold(version.title.replace(/\s+/g, ' ')).includes(phrase);
      if (inText || inTitle) matches.push({ version, snippet: inText, inTitle });
    }
    return matches;
  }
}

interface Snippet {
  before: string;
  match: string;
  after: string;
  /** How many times the phrase occurs in this version's text. */
  count: number;
}

export interface Match {
  version: Version;
  snippet: Snippet | null;
  inTitle: boolean;
}

function snippet(text: string, lower: string, phrase: string): Snippet | null {
  const first = lower.indexOf(phrase);
  if (first === -1) return null;
  let count = 0;
  for (let at = first; at !== -1; at = lower.indexOf(phrase, at + phrase.length)) count++;
  // Lower-casing can change a string's length (a few letters become two); the snippet then shows
  // the lower-cased text, so its positions stay right.
  const source = lower.length === text.length ? text : lower;
  let start = Math.max(0, first - snippetContext);
  let end = Math.min(source.length, first + phrase.length + snippetContext);
  // Never cut a character written as two code units (an emoji, say) in half.
  if (start > 0 && /[\uDC00-\uDFFF]/.test(source[start] ?? '')) start++;
  if (end < source.length && /[\uD800-\uDBFF]/.test(source[end - 1] ?? '')) end--;
  return {
    before: `${start > 0 ? '…' : ''}${source.slice(start, first)}`,
    match: source.slice(first, first + phrase.length),
    after: `${source.slice(first + phrase.length, end)}${end < source.length ? '…' : ''}`,
    count,
  };
}

/** The summary of a search: where the phrase first and last appears in the versions searched. */
export function summarize(matches: Match[], history: History) {
  if (!matches.length) return null;
  const newest = Math.max(...history.versions.map((v) => v.number));
  const numbers = matches.map((m) => m.version.number);
  return {
    first: Math.min(...numbers),
    last: Math.max(...numbers),
    current: numbers.includes(newest),
  };
}
