import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: {
    target: 'es2022',
    // The dashboard and overlay ticker are windows of their own (src-tauri/src/gaming.rs).
    rollupOptions: { input: { main: 'index.html', dash: 'dash.html', ticker: 'ticker.html' } },
  },
});
