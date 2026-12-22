import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).version;

export default defineConfig({
  base: './',
  define: { __VERSION__: JSON.stringify(version) },
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'] },
  server: { port: 5190, host: true },
  build: { target: 'es2022' },
  plugins: [{
    // version.json : l'appli le lit en ligne pour savoir si une nouvelle version est sortie.
    name: 'version',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version }) }); },
  }],
});
