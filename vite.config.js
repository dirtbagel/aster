import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: {
    target: 'es2022',
    // The mini player and overlay ticker are windows of their own (src-tauri/src/gaming.rs).
    rollupOptions: { input: { main: 'index.html', mini: 'mini.html', ticker: 'ticker.html' } },
  },
});
