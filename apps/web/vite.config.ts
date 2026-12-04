import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const demo = process.env.VITE_DEMO === '1';

// The hosted demo loads the typeface from Google Fonts instead of bundling font files.
const demoFonts: Plugin = {
  name: 'demo-fonts',
  transformIndexHtml: (html) => html.replace('</head>',
    '  <link rel="preconnect" href="https://fonts.googleapis.com">\n  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
    '  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&display=swap">\n</head>'),
};

export default defineConfig({
  plugins: [react(), ...(demo ? [demoFonts] : [])],
  // The demo build is served from a sub-path, so it uses relative asset URLs.
  base: demo ? './' : '/',
  resolve: demo ? { alias: [{ find: /^@fontsource\/atkinson-hyperlegible\/.*\.css$/, replacement: path.resolve(__dirname, 'src/demo/empty.css') }] } : undefined,
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:4000', changeOrigin: false } },
  },
  build: { sourcemap: false, target: 'es2022' },
});
