import { licensed } from './shared/license.mjs';

/**
 * Whether the dialog may read anything. The app has no backend, so the license comes from the
 * context Forge gives the dialog; without an active license it reads nothing (a paid app,
 * Forge standards).
 */
export const mayRun = (context: { environmentType?: unknown; license?: unknown } | undefined) =>
  licensed({ environmentType: context?.environmentType, license: context?.license });

export const unlicensedMessage =
  'Page History Search for Confluence has no active subscription on this site. A site administrator can subscribe in Atlassian Administration.';
