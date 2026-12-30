// A journaled run for Page History Search's journeys: marked pages in the app's fixture space (and,
// when a run asks, the administrator's personal space), created by the administrator with a
// scripted history and purged at cleanup. Each page is journaled before the request that creates
// it; each edit and restriction is recorded in the journal's checks and sent once, an uncertain
// answer settled by a read. A 409 with the page still at the previous version is Confluence's
// definite refusal while it settles that version, so the same edit is sent again after a pause.
import { randomUUID } from 'node:crypto';
import { FixtureRun, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import {
  confluenceTarget,
  findSpace,
  journalFile,
  pageAdapter,
  personalSpace,
  restrictPage,
} from '@srcplugins/atlassian-forge-test-framework/confluence';

const app = 'page-history-search';
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function accountId(call) {
  const { status, body } = await call('/wiki/rest/api/user/current');
  if (status !== 200 || typeof body?.accountId !== 'string' || body.type !== 'known')
    throw Error('Signed-in account unavailable.');
  return body.accountId;
}

async function currentVersion(call, pageId) {
  const { status, body } = await call(`/wiki/api/v2/pages/${pageId}`);
  if (status !== 200) throw Error(`Page read refused (HTTP ${status}).`);
  return body.version.number;
}

/**
 * Opens a run as the administrator (`admin`), with the member's and the restricted user's REST
 * calls. `personal` adds the administrator's personal space.
 * @param {{ admin: any, member: any, restricted: any, personal?: boolean }} calls
 */
export async function historyRun({ admin, member, restricted, personal = false }) {
  const runId = randomUUID();
  const journal = journalFile(runId);
  const space = await findSpace(admin, app);
  if (!space) throw Error('Fixture space missing: run forge-test prepare.');
  const own = personal ? await personalSpace(admin) : null;
  const run = FixtureRun.create({
    app,
    site: confluenceTarget().host,
    projectId: space.id,
    save: journal.save,
    adapters: {
      page: pageAdapter(admin, space, runId),
      ...(own && { personalPage: pageAdapter(admin, own, runId) }),
    },
    runId,
  });
  const accounts = {
    admin: await accountId(admin),
    member: await accountId(member),
    restricted: await accountId(restricted),
  };
  if (new Set(Object.values(accounts)).size !== 3)
    throw Error('Three distinct Confluence identities required.');
  let count = 0;
  const owned = (pageId) => run.state.resources.some((r) => r.id === pageId);

  /** Sends version `number` once (again after a definite 409 while the previous one settles). */
  async function write(pageId, number, { title, body, message }) {
    for (let conflicts = 0; ; conflicts++) {
      const name = `edit ${pageId} to version ${number}${conflicts ? ` (after ${conflicts} 409s)` : ''}`;
      run.check(name, 'sending');
      let status;
      try {
        ({ status } = await admin(`/wiki/api/v2/pages/${pageId}`, 'PUT', {
          id: pageId,
          status: 'current',
          title,
          body: { representation: 'storage', value: body },
          version: { number, message },
        }));
      } catch {
        status = null;
      }
      run.check(name, status);
      if (status === 200) return;
      const now = await currentVersion(admin, pageId);
      if (status === 409 && now === number - 1 && conflicts < 20) {
        await pause(1500);
        continue;
      }
      if (now !== number) throw Error(`Edit to version ${number} not applied (HTTP ${status}).`);
      return;
    }
  }

  return {
    run,
    space,
    personalSpace: own,
    accounts,
    /**
     * A page whose versions are `versions` in order: each `{ body, title?, message? }`, in storage
     * format, the title a suffix after the run's marker (the name until one is given). Resolves
     * with its id and its titles by version.
     */
    async createPage(name, versions, { where = 'page' } = {}) {
      const marker = markers.runMarker(runId, ++count);
      const titles = [];
      let suffix = name;
      for (const v of versions) {
        suffix = v.title ?? suffix;
        titles.push(`${marker} ${suffix}`);
      }
      const entry = await run.create(where, {
        marker,
        title: titles[0],
        body: versions[0].body,
      });
      const id = entry.id;
      for (let n = 2; n <= versions.length; n++)
        await write(id, n, {
          title: titles[n - 1],
          body: versions[n - 1].body,
          message: versions[n - 1].message ?? '',
        });
      if ((await currentVersion(admin, id)) !== versions.length)
        throw Error('The page does not have the history written.');
      return { id, titles };
    },
    /** Only the administrator may view and edit the run's page from now on. */
    async hideFromAll(pageId) {
      if (!owned(pageId)) throw Error('Only a run page can be restricted.');
      const name = `restrict ${pageId} to the administrator`;
      run.check(name, 'sending');
      const result = await restrictPage(admin, pageId, { read: [accounts.admin] });
      run.check(name, result.status ?? null);
      if (result.outcome !== 'applied') throw Error(`Restriction not applied (${result.outcome}).`);
    },
    cleanup: () => run.cleanup(),
  };
}
