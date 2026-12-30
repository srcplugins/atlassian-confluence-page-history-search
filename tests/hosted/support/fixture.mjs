// The Playwright fixture for Page History Search's journeys. `histories` opens a journaled run
// (support/histories.mjs) and always cleans it up, also when an assertion failed.
//
// The test's own `page` and `confluence` act as the administrator (the API account);
// `pages.member` and `pages.restricted` are the member's and the restricted user's saved sessions
// as browser pages.
import {
  test as base,
  expect,
  confluenceCall,
  confluenceTarget,
} from '@srcplugins/atlassian-forge-test-framework/confluence';
import { historyRun } from './histories.mjs';

const profiles = ['member', 'restricted'];

export const test = base.extend({
  // Whether the run also writes to the administrator's personal space.
  personalSpace: [false, { option: true }],
  sessions: async ({ browser }, use) => {
    const contexts = {};
    try {
      for (const profile of profiles)
        contexts[profile] = await browser.newContext({
          storageState: `${confluenceTarget().authDirectory}/${profile}.json`,
          viewport: { width: 1440, height: 1100 },
        });
      await use(contexts);
    } finally {
      for (const context of Object.values(contexts)) await context.close();
    }
  },
  pages: async ({ sessions }, use) => {
    const pages = {};
    for (const profile of profiles) {
      pages[profile] = await sessions[profile].newPage();
      pages[profile].setDefaultTimeout(15_000);
    }
    await use(pages);
  },
  histories: async ({ confluence, sessions, page, personalSpace }, use, info) => {
    const histories = await historyRun({
      admin: confluence,
      member: confluenceCall(sessions.member.request),
      restricted: confluenceCall(sessions.restricted.request),
      personal: personalSpace,
    });
    const started = Date.now();
    try {
      await use(histories);
    } finally {
      histories.run.state.title = info.title;
      histories.run.state.exerciseMs = Date.now() - started;
      histories.run.state.testStatus = info.status;
      histories.run.persist();
      if (info.status !== info.expectedStatus)
        await page
          .screenshot({
            path: `${confluenceTarget().runs}/${histories.run.state.runId}-failure.png`,
          })
          .catch(() => {});
      await histories.cleanup();
    }
  },
});
export { expect };
