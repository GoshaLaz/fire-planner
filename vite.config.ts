import { defineConfig } from 'vite';

// https://vite.dev/config/
// Документація з налаштування Vite
export default defineConfig({
  // Relative asset paths: required for itch.io.
  // Відносні шляхи до ресурсів: потрібно для itch.io.
  base: './',
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    // Приберіть властивість `apply`, щоб увімкнути devtools і для збірки
    apply: 'serve',
  },
});
