// Сборка интерфейса: React + TypeScript → dist/ (Electron открывает dist/index.html)
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react(),
    // В режиме разработки React Refresh вставляет inline-скрипт — разрешаем его только там
    {
      name: 'dev-csp',
      apply: 'serve',
      transformIndexHtml: (html) => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
    },
  ],
  base: './', // относительные пути — чтобы работало из file://
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: { port: 5183, strictPort: true },
});
