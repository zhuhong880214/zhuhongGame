import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const hasMenuBgm = existsSync(resolve(__dirname, 'public/audio/menu-bgm.mp3'));

export default defineConfig({
  base: './',
  define: {
    __HAS_MENU_BGM__: JSON.stringify(hasMenuBgm),
  },
  server: {
    host: true,
    port: 5173,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) {
            return 'three-vendor';
          }
          if (
            id.includes('/src/world/PearlHarborTerrain') ||
            id.includes('/src/world/MidwayTerrain') ||
            id.includes('/src/world/GuadalcanalTerrain') ||
            id.includes('/src/world/IwoJimaTerrain') ||
            id.includes('/src/world/OkinawaTerrain') ||
            id.includes('/src/world/Fortifications')
          ) {
            return 'world-terrains';
          }
        },
      },
    },
  },
});
