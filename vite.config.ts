import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const rootDir = import.meta.dirname;

export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      kits: resolve(rootDir, 'src/kits'),
      layouts: resolve(rootDir, 'src/layouts'),
      themes: resolve(rootDir, 'src/themes'),
      tokens: resolve(rootDir, 'src/tokens'),
      utilities: resolve(rootDir, 'src/utilities'),
      components: resolve(rootDir, 'src/qipao/components'),
      pieces: resolve(rootDir, 'src/qipao/pieces'),
      '@qipao/theme-tokens/themes.css': resolve(
        rootDir,
        'packages/theme-tokens/src/themes.css',
      ),
      '@qipao/theme-tokens/tailwind.css': resolve(
        rootDir,
        'packages/theme-tokens/src/tailwind.css',
      ),
      '@qipao/theme-tokens': resolve(
        rootDir,
        'packages/theme-tokens/src/index.ts',
      ),
      '@qipao/class-merge': resolve(
        rootDir,
        'packages/class-merge/src/index.ts',
      ),
      '@qipao/action-button': resolve(
        rootDir,
        'packages/action-button/src/index.ts',
      ),
      '@qipao/glass-icon-button': resolve(
        rootDir,
        'packages/glass-icon-button/src/index.ts',
      ),
      '@qipao/segmented-control': resolve(
        rootDir,
        'packages/segmented-control/src/index.ts',
      ),
      '@qipao/toggle-switch': resolve(
        rootDir,
        'packages/toggle-switch/src/index.ts',
      ),
      '@qipao/text-input': resolve(rootDir, 'packages/text-input/src/index.ts'),
      '@qipao/select-field': resolve(
        rootDir,
        'packages/select-field/src/index.ts',
      ),
      '@qipao/range-slider': resolve(
        rootDir,
        'packages/range-slider/src/index.ts',
      ),
      '@qipao/setting-card': resolve(
        rootDir,
        'packages/setting-card/src/index.ts',
      ),
      '@qipao/spinner': resolve(rootDir, 'packages/spinner/src/index.ts'),
      '@qipao/modal-dialog': resolve(
        rootDir,
        'packages/modal-dialog/src/index.ts',
      ),
      '@qipao/file-dropzone': resolve(
        rootDir,
        'packages/file-dropzone/src/index.ts',
      ),
      '@qipao/markdown/tag-paths': resolve(
        rootDir,
        'packages/markdown/src/tag-paths.ts',
      ),
      '@qipao/markdown/bear-syntax': resolve(
        rootDir,
        'packages/markdown/src/bear-syntax.ts',
      ),
      '@qipao/markdown': resolve(rootDir, 'packages/markdown/src/index.ts'),
      '@qipao/collab/node': resolve(rootDir, 'packages/collab/src/node.ts'),
      '@qipao/collab': resolve(rootDir, 'packages/collab/src/index.ts'),
      '@qipao/taxonomy/node': resolve(rootDir, 'packages/taxonomy/src/node.ts'),
      '@qipao/taxonomy': resolve(rootDir, 'packages/taxonomy/src/index.ts'),
      '@qipao/element-sdk': resolve(
        rootDir,
        'packages/element-sdk/src/index.ts',
      ),
      '@qipao/editor': resolve(rootDir, 'packages/editor/src/index.ts'),
      '@qipao/piece-window/piece-window.css': resolve(
        rootDir,
        'packages/piece-window/src/piece-window.css',
      ),
      '@qipao/piece-window': resolve(
        rootDir,
        'packages/piece-window/src/index.ts',
      ),
    },
  },
});
