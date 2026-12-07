// Used by security-final.spec.mjs via Playwright's library API, not the legacy
// E2E global setup. No database, accounts file, trace, video or MAIN snapshot.
export const browserOptions = { headless: true };
export const contextOptions = {
  viewport: { width: 1366, height: 900 }, serviceWorkers: 'block',
};
export const buildOptions = {
  configFile: false,
  root: new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  define: { 'import.meta.env.VITE_API_URL': JSON.stringify('/api') },
  build: { outDir: '.cache/security-build', emptyOutDir: true },
};
