import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const profile = process.env.AUN_PROFILE ?? 'full';

function path(relative: string): string {
  return fileURLToPath(new URL(relative, import.meta.url));
}

export default defineConfig({
  resolve: {
    alias: {
      'virtual:aun-profile': path(`./src/profiles/${profile}.ts`),
      '@catalog': path('../internal/catalog'),
    },
  },
  build: {
    outDir: path(`../internal/web/${profile === 'light' ? 'dist-light' : 'dist'}`),
    emptyOutDir: true,
    manifest: true,
    target: 'es2023',
    // The first versions that know light-dark(), which the colours are written with.
    cssTarget: ['chrome123', 'firefox120', 'safari17.5'],
    rolldownOptions: {
      input: {
        index: path('./index.html'),
        check: path('./check.html'),
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
});
