import { defineConfig } from 'vite'
export default defineConfig({ base: './' });

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
})
