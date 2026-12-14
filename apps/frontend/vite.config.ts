// From Luligu/matterbridge-plugin-template's apps/frontend/vite.config.ts.
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => {
  // In development ("npm run dev" here) the page and its API calls use the same URLs as in
  // Matterbridge, with api/ sent to a Matterbridge running on this computer. The build uses
  // relative paths, so it works wherever Matterbridge serves it (/plugins/<name>/).
  const base = command === 'serve' ? '/plugins/matterbridge-wyze-robovac-plus/' : './';
  return {
    base,
    plugins: [react()],
    cacheDir: '.cache',
    build: { outDir: 'build', emptyOutDir: true },
    server: { proxy: { [`${base}api`]: { target: 'http://localhost:8283', changeOrigin: true } } },
  };
});
