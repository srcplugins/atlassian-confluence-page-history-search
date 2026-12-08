import { definePlaywrightConfig } from '@srcplugins/atlassian-forge-test-framework/core';

// Hosted browser lanes for Page History Search for Confluence. Run them with `npx forge-test lane features`.
export default definePlaywrightConfig({ testDir: 'tests/hosted' });
