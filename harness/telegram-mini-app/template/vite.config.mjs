import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2015',
    cssTarget: 'chrome61',
    sourcemap: true
  }
});
