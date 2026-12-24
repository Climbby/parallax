import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // Cargo locks files under target/, which crashes the watcher on Windows.
  server: { watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'es2022' },
});
