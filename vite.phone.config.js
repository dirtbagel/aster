import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { woff2Only } from './vite.fonts.js';

// The phone page (1.7): what Aster Link serves to a phone on the home network. Built on its own
// into dist-phone/, which the installer carries as the "phone" folder (tauri.conf.json ›
// bundle › resources), so the desktop app's files never go to the phone.
//
// The phone shares some of the desktop's own modules (the visualizer's Rings and Dust, Song mood,
// the clock faces, the star tiles). A few of the modules those import belong to the desktop
// window, so here they are swapped for small stand-ins in src/phone/shims that take the same
// answers from the PC's look instead. Nothing that talks to Tauri may end up in this build.
const src = fileURLToPath(new URL('./src/', import.meta.url));
const SHIMS = { 'dom.js': 'dom.js', 'ambience.js': 'ambience.js', 'song-mood.js': 'song-mood.js' };

function phoneShims() {
  return {
    name: 'aster-phone-shims',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source.startsWith('@tauri-apps/')) throw new Error(`The phone page must not use Tauri (${source} from ${importer}).`);
      if (!importer || importer.includes(`${path.sep}phone${path.sep}`)) return null;
      const name = path.basename(source);
      if (source.startsWith('./') && SHIMS[name] && path.dirname(path.resolve(path.dirname(importer), source)) === path.resolve(src)) {
        return path.join(src, 'phone', 'shims', SHIMS[name]);
      }
      return null;
    },
  };
}

export default defineConfig({
  clearScreen: false,
  publicDir: 'src/phone/public',
  plugins: [phoneShims(), woff2Only()],
  build: {
    target: 'es2020',
    outDir: 'dist-phone',
    emptyOutDir: true,
    // No inline scripts or data: modules: the page's CSP allows only its own files.
    assetsInlineLimit: 0,
    rollupOptions: { input: { phone: 'phone.html' } },
  },
});
