import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  // Kite's renderer dev server uses 5174 so both apps can run together under
  // `turbo run dev`. Keep the admin panel on Vite's default 5173 and fail loudly
  // if it is already taken rather than serving on an unexpected port.
  server: {
    port: 5173,
    strictPort: true,
  },
});
