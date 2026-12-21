// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import svelte from '@astrojs/svelte';

// https://docs.astro.build/config
export default defineConfig({
  devToolbar: { enabled: false },
  integrations: [svelte()],
  vite: {
    plugins: [tailwindcss()],
  },
});
