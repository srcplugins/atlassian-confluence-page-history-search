// Reads a page's versions as the viewer, newest first, through the Forge bridge's
// requestConfluence, at most `versionLimit` of them. Only reads: a failed request may be tried
// again by the user.
import { History, MalformedError, pageSize, readVersionsPage, versionLimit } from './history';

/** The requests the newest `versionLimit` versions take, `pageSize` an answer. */
const requestLimit = Math.ceil(versionLimit / pageSize);

type Request = (path: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

export interface ScanResult {
  history: History;
  /** Why the scan stopped before the oldest version, if it did. */
  stopped: 'versions' | 'size' | null;
}

/** A failure the dialog shows as it is. */
export class ScanError extends Error {}

const message = (status: number, retryAfter: string | null) => {
  if (status === 401 || status === 403 || status === 404)
    return "This page isn't available to you, or no longer exists.";
  if (status === 429) {
    const seconds = Number(retryAfter);
    return Number.isInteger(seconds) && seconds > 0 && seconds <= 3600
      ? `Confluence is busy. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`
      : 'Confluence is busy. Try again in a moment.';
  }
  return `Confluence couldn't return the page history (HTTP ${status}). Try again.`;
};

const unreadable = 'Confluence returned data the app could not read. Try again.';
const disconnected = 'Connection to Confluence failed. Try again.';
const tooLarge = "This page's newest version is too large to search here.";

/** Reads the newest versions of page `pageId`; `progress` hears the count after each request. */
export async function scan(
  pageId: string,
  request: Request,
  progress: (versions: number) => void = () => undefined,
): Promise<ScanResult> {
  if (!/^[1-9]\d{0,19}$/.test(pageId)) throw new ScanError(unreadable);
  const history = new History();
  let path: string | null =
    `/wiki/api/v2/pages/${pageId}/versions?body-format=storage&limit=${pageSize}&sort=-modified-date`;
  const seen = new Set<number>();
  let requests = 0;
  while (path) {
    requests++;
    let response: Response;
    let body: unknown;
    try {
      response = await request(path, { headers: { Accept: 'application/json' } });
    } catch {
      throw new ScanError(disconnected);
    }
    if (response.status !== 200)
      throw new ScanError(message(response.status, response.headers.get('Retry-After')));
    try {
      body = await response.json();
    } catch {
      throw new ScanError(unreadable);
    }
    let page;
    try {
      page = readVersionsPage(body, pageId);
    } catch (error) {
      if (error instanceof MalformedError) throw new ScanError(unreadable);
      throw error;
    }
    const room = versionLimit - history.versions.length;
    const fresh = page.versions.slice(0, room);
    // Each version once: a repeated number, or a page with nothing new before the end, means the
    // walk went wrong. The order within the walk doesn't matter: results are sorted by number.
    for (const v of fresh) {
      if (seen.has(v.number)) throw new ScanError(unreadable);
      seen.add(v.number);
    }
    if (!fresh.length && page.next) throw new ScanError(unreadable);
    if (!history.add(fresh)) {
      if (!history.versions.length) throw new ScanError(tooLarge);
      return { history, stopped: 'size' };
    }
    progress(history.versions.length);
    // Past the versions or the requests the limit allows, the newest versions read are searched.
    if (
      page.versions.length > room ||
      (page.next && (history.versions.length >= versionLimit || requests >= requestLimit))
    )
      return { history, stopped: 'versions' };
    path = page.next;
  }
  // Every page has a version 1: an empty history is a malformed answer, never "no match".
  if (!history.versions.length) throw new ScanError(unreadable);
  return { history, stopped: null };
}
