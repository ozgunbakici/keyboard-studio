/// <reference types="vitest/config" />
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {fileURLToPath, URL} from 'node:url';

export default defineConfig({
  // Göreli base: uygulama hangi alt yolda yayınlanırsa yayınlansın çalışır (GitHub Pages dahil).
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {'@': fileURLToPath(new URL('./src', import.meta.url))},
  },
  build: {
    rolldownOptions: {
      output: {
        // Stable vendor chunk: cached across deploys.
        codeSplitting: {groups: [{name: 'vendor', test: /node_modules[\\/](react|react-dom|scheduler|zustand|dexie)[\\/]/}]},
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    setupFiles: ['src/test-setup.ts'],
  },
});
