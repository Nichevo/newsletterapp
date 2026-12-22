import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * When the network fails and nothing is cached, Workbox throws "no-response" and the browser
 * shows its raw FetchEvent.respondWith error. Instead this tries once more and answers with a
 * plain JSON error the app can show: 401 + code 'signin' when Cloudflare Access wants a fresh
 * sign-in (it redirects API calls to its login page on another site, which fetch can't follow),
 * else 503 + code 'offline'. Runs inside the service worker, so it must not use anything from
 * this file's scope.
 */
const apiFailurePlugin = {
  /**
   * The sign-in has run out: Access answers with a redirect to its login page. Without this a
   * saved copy was shown as if all was well, for up to a day. Now the app is told (it shows
   * "Sign in again") and, by failing here, the saved copy is still shown underneath.
   * Goes with `redirect: 'manual'` in fetchOptions, or the redirect can't be seen.
   */
  fetchDidSucceed: async ({ response }: { response: Response }) => {
    if (response.type !== 'opaqueredirect') return response;
    const pages = await (self as unknown as { clients: { matchAll(o: object): Promise<{ postMessage(m: object): void }[]> } }).clients.matchAll({
      type: 'window',
    });
    for (const page of pages) page.postMessage({ type: 'reader:signin-needed' });
    throw new Error('signin');
  },
  handlerDidError: async ({ request }: { request: Request }) => {
    let signin = false;
    try {
      const again = await fetch(request.url, { redirect: 'manual', credentials: 'include', headers: { Accept: 'application/json' } });
      if (again.type === 'opaqueredirect' || (again.status >= 300 && again.status < 400)) signin = true;
      else return again;
    } catch {
      // still no network
    }
    const body = signin
      ? { error: 'Your sign-in has run out. Sign in again to keep reading.', code: 'signin' }
      : { error: "Couldn't reach the app. You may be offline, and this one isn't saved on this device yet.", code: 'offline' };
    return new Response(JSON.stringify(body), { status: signin ? 401 : 503, headers: { 'Content-Type': 'application/json' } });
  },
};

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // The whole site sits behind Cloudflare Access. Without this the browser fetches the
      // manifest with no cookies, Access answers with its login page, and Chrome on Android
      // says the app "cannot be installed". This adds crossorigin="use-credentials" to the link.
      useCredentials: true,
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'Reader',
        short_name: 'Reader',
        description: 'Your newsletters, feeds and websites in one calm inbox.',
        theme_color: '#0B6B66',
        background_color: '#F6F7F5',
        display: 'standalone',
        start_url: '/',
        // The app shows up in the phone's share sheet (installed app on Chrome or Samsung Internet):
        // a shared link opens Add with "Just one page" filled in; a shared PDF (or picture) is kept
        // and opened in the reader while the PC reads it. The Worker answers /api/share (POST).
        share_target: {
          action: '/api/share',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'shared_title',
            text: 'shared_text',
            url: 'shared_url',
            files: [{ name: 'file', accept: ['application/pdf', '.pdf', 'image/*', 'text/plain'] }],
          },
        },
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Keep the last few days readable offline: lists and bodies fall back to cache.
        navigateFallback: '/index.html',
        // /helper/ holds the PC helper downloads: real files, never the app shell.
        // /cdn-cgi/ is Cloudflare's own (Access sign-out and sign-in): it must reach Cloudflare,
        // or Sign out just reopens the app.
        navigateFallbackDenylist: [/^\/api\//, /^\/helper\//, /^\/cdn-cgi\//],
        runtimeCaching: [
          {
            urlPattern: ({ url, request }) => request.method === 'GET' && url.pathname.startsWith('/api/items') && url.pathname.endsWith('/body'),
            handler: 'NetworkFirst',
            options: {
              fetchOptions: { redirect: 'manual' },
              cacheName: 'item-bodies',
              expiration: { maxEntries: 300, maxAgeSeconds: 7 * 24 * 3600 },
              plugins: [apiFailurePlugin],
            },
          },
          {
            // Not page opens (mode 'navigate'): "Sign in again" opens /api/signin as a page so
            // Cloudflare Access can show its login screen. Nor pictures, files and exports: they are
            // big, the browser keeps its own copy, and here they pushed the saved inbox out.
            urlPattern: ({ url, request }) =>
              request.method === 'GET' &&
              request.mode !== 'navigate' &&
              url.pathname.startsWith('/api/') &&
              !url.pathname.startsWith('/api/export/') &&
              !/^\/api\/items\/[^/]+\/(picture|file|raw|images\/\d+)$/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              fetchOptions: { redirect: 'manual' },
              cacheName: 'api',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 100, maxAgeSeconds: 24 * 3600 },
              plugins: [apiFailurePlugin],
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
  build: {
    sourcemap: false,
  },
});
