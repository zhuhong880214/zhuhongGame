import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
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
