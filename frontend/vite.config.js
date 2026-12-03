import { defineConfig } from 'vite';
import { resolve } from 'path';
import { copyFileSync } from 'fs';

export default defineConfig({
  plugins: [
    {
      name: 'copy-classic-scripts',
      writeBundle() {
        for (const f of ['bio-vault-3d.js', 'bio-vault-app.js']) {
          copyFileSync(resolve(__dirname, f), resolve(__dirname, 'dist', f));
        }
      },
    },
  ],
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        records: resolve(__dirname, 'records.html'),
      },
    },
  },
});
