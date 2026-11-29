import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The server loads the German dictionaries at start; tests run as the server would.
    setupFiles: ['shared/i18n-de-load.ts'],
  },
});
