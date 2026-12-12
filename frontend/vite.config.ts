import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const profile = process.env.LANTERN_PROFILE ?? 'full';

function path(relative: string): string {
  return fileURLToPath(new URL(relative, import.meta.url));
}

export default defineConfig({
  resolve: {
    alias: {
      'virtual:lantern-profile': path(`./src/profiles/${profile}.ts`),
      '@catalog': path('../internal/catalog'),
    },
  },
  build: {
    outDir: path('../internal/web/dist'),
    emptyOutDir: true,
    manifest: true,
    target: 'es2023',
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
