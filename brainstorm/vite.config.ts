import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Относительные пути: собранное приложение лежит в подпапке
  // основного приложения (тот же origin) и открывается как /brainstorm-app/.
  base: './',
  build: {
    outDir: '../brainstorm-app',
    emptyOutDir: true,
  },
  server: {
    host: '0.0.0.0',
    port: 5174,
  },
  preview: {
    host: '0.0.0.0',
    port: 4174,
  },
});
