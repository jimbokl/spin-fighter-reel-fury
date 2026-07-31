import legacy from '@vitejs/plugin-legacy';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [
    legacy({
      // Android System WebView versions follow their Chromium engine, not the
      // Android OS number. Keep an explicit Chromium-era compatibility floor.
      targets: ['Chrome >= 49', 'iOS >= 12', 'Safari >= 12'],
      modernPolyfills: false
    })
  ],
  build: {
    target: 'es2015',
    cssTarget: 'chrome49',
    sourcemap: true
  }
});
