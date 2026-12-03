import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// Vite's dev server injects inline React Refresh scripts and an HMR socket.
const DEVELOPMENT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' ws:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'kite-content-security-policy',
    transformIndexHtml(html, context) {
      const policy = context.server ? DEVELOPMENT_CSP : PRODUCTION_CSP;

      return html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
      );
    },
  };
}

// https://vitejs.dev/config
export default defineConfig({
  plugins: [contentSecurityPolicy(), tailwindcss()],
  // The admin panel also uses Vite and defaults to 5173. Keep Kite on its own
  // fixed port so `npm run dev` can start both apps and a window can never be
  // pointed at the other app's dev server. `strictPort` makes a conflict fail
  // loudly instead of silently moving to another port.
  server: {
    port: 5174,
    strictPort: true,
  },
});
