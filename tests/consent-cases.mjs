// Inputs for the shared needs-consent contract (tests/consent.test.mjs): what reaches each request
// the plugin makes as the user. Give every new resolver and exported function its inputs here, or
// an exemption with the reason.
export const context = {
  extension: { type: 'confluence:spaceSettings', space: { id: '42', key: 'TEST' } },
};
export const resolvers = { load: {} };
