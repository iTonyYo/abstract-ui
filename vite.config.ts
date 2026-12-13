import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const rootDir = import.meta.dirname;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      kits: resolve(rootDir, 'src/kits'),
      layouts: resolve(rootDir, 'src/layouts'),
      themes: resolve(rootDir, 'src/themes'),
      tokens: resolve(rootDir, 'src/tokens'),
      utilities: resolve(rootDir, 'src/utilities'),
      components: resolve(rootDir, 'src/qipao/components'),
      pieces: resolve(rootDir, 'src/qipao/pieces'),
    },
  },
});
