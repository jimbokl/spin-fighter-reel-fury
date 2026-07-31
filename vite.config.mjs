import legacy from '@vitejs/plugin-legacy';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [
    legacy({
      // Telegram Android may inherit an old System WebView even when the
      // Telegram client itself is current. Keep a nomodule build that can
      // parse and polyfill the game down to Chromium 49-era syntax.
      targets: ['Chrome >= 49', 'Android >= 7', 'iOS >= 12', 'Safari >= 12'],
      modernPolyfills: false
    })
  ]
});
