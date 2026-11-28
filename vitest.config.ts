import { defineConfig } from 'vitest/config';

// Config separada do vite.config.ts (que aponta para web/ e carrega o plugin PWA).
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
