import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Strict Content-Security-Policy: only this app's own scripts, no inline scripts, network only to Supabase.
function csp(supabaseUrl: string): Plugin {
  const origin = (() => {
    try {
      return new URL(supabaseUrl).origin;
    } catch {
      return '';
    }
  })();
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    // people's photos on the meeting page: exactly the public path of the `people` bucket, nothing else of Storage
    `img-src 'self' data: blob:${origin ? ` ${origin}/storage/v1/object/public/people/` : ''}`,
    `connect-src 'self' ${origin}`.trim(),
    // the payment provider's page, shown inside the registration page (and nothing else may be framed)
    'frame-src https://yeshlee.co.il',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
    // DOM XSS sinks (innerHTML, document.write, javascript: URLs…) refuse plain strings: defence in depth for the session token
    "require-trusted-types-for 'script'",
  ].join('; ');
  return {
    name: 'csp-meta',
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) =>
        ctx.server ? html : html.replace('<!--csp-->', `<meta http-equiv="Content-Security-Policy" content="${policy}" />`),
    },
  };
}

const localSupabase = {
  '/sb': { target: 'http://127.0.0.1:54321', changeOrigin: true, rewrite: (p: string) => p.replace(/^\/sb/, '') },
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    base: './',
    plugins: [react(), tailwindcss(), csp(env.VITE_SUPABASE_URL ?? '')],
    resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
    // Local demo: "/sb" is forwarded to the local Supabase stack, so the app works when opened through a preview proxy.
    server: { port: 3100, host: '127.0.0.1', strictPort: true, proxy: localSupabase, allowedHosts: true },
    preview: { port: 4173, host: '127.0.0.1', strictPort: true, proxy: localSupabase, allowedHosts: true },
    build: {
      sourcemap: false,
      target: 'es2022',
      chunkSizeWarningLimit: 900,
      // fonts are never inlined as data: URLs, so the CSP can keep font-src 'self'
      assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
      // the Supabase client gets a chunk of its own, named for what it is (it used to take the name "errors-…")
      rolldownOptions: {
        output: { codeSplitting: { groups: [{ name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ }] } },
      },
    },
  };
});
