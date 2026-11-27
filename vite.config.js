import { defineConfig } from 'vite';

// Built files go to docs/ so GitHub Pages can serve them from the main branch.
export default defineConfig({
  base: './',
  build: { outDir: 'docs', emptyOutDir: true },
  test: { environment: 'node' },
});
