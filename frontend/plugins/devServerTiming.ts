// Dev server only: adds the Server-Timing metrics Nginx sends in production
// (infrastructure/vm/nginx.conf.tftpl) with demo values, so the footer's request trace
// shows locally what it will on the live site. Timings stay real; only where a response
// came from is made up.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

// The ray's suffix is the edge location. Any listed code works; this one has a city name.
const DEMO_RAY = '0000000000000000-ORD';
// How old Cloudflare's cached copies look.
const DEMO_CACHE_AGE_S = 26 * 60;

/** The metrics Nginx would add to this response, given what Flask already sent. */
export function demoTiming(url: string, upstream: string, nowMs: number): string {
  const app = /(?:^|,)\s*app;dur=([\d.]+)/.exec(upstream)?.[1];
  // Nginx's time includes Flask's, plus its own fraction of a millisecond.
  const nginx = app === undefined ? 0 : Math.round(Number(app) + 0.5);
  // Prebundled dependencies change least, so they play the files Cloudflare has cached.
  const cached = url.startsWith('/node_modules/');
  const served = nowMs / 1000 - (cached ? DEMO_CACHE_AGE_S : 0);
  return `nginx;dur=${nginx}, served;desc="${served.toFixed(3)}", edge;desc="${DEMO_RAY}"`;
}

export function devServerTiming(): Plugin {
  return {
    name: 'dev-server-timing',
    apply: 'serve',
    configureServer(server) {
      // Added directly (not returned), so it runs before Vite's own middlewares and its
      // /api proxy, and sees every response.
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const writeHead = res.writeHead;
        // Node also calls writeHead for responses that never call it themselves.
        res.writeHead = function (this: ServerResponse, ...args: unknown[]) {
          const upstream = String(res.getHeader('server-timing') ?? '');
          res.appendHeader('Server-Timing', demoTiming(req.url ?? '/', upstream, Date.now()));
          return (writeHead as (...a: unknown[]) => ServerResponse).apply(this, args);
        } as typeof res.writeHead;
        next();
      });
    },
  };
}
