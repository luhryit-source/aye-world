// Static hosting from an allow-list: only files that exist under public/ at start-up are reachable, by exact URL.
// (server/, tools/, the manifest and everything else are never served.)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};
const COMPRESSIBLE = /^(text\/|application\/json|image\/svg)/;

// Inline game script + three.js from cdnjs. Same-origin WebSocket must be listed explicitly for older Safari.
export const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";

function* walk(dir, base = '') {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const rel = base + '/' + e.name;
    if (e.isDirectory()) yield* walk(path.join(dir, e.name), rel);
    else if (e.isFile()) yield [rel, path.join(dir, e.name)];
  }
}

export function buildRoutes(publicDir) {
  const routes = new Map();
  for (const [url, file] of walk(publicDir)) {
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const body = fs.readFileSync(file);
    const r = { type, body, etag: '"' + crypto.createHash('sha1').update(body).digest('base64url').slice(0, 20) + '"', gz: null, br: null };
    if (COMPRESSIBLE.test(type) && body.length > 1024) {
      r.gz = zlib.gzipSync(body, { level: 9 });
      r.br = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } });
    }
    routes.set(url, r);
  }
  return routes;
}

export function createHttpHandler({ cfg, health }) {
  let routes = buildRoutes(cfg.publicDir);
  const handler = (req, res) => {
    const send = (code, headers, body) => { res.writeHead(code, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers }); res.end(body); };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { Allow: 'GET, HEAD' }, '');
    if ((req.url || '').length > 2048) return send(414, {}, '');
    const pathname = (req.url || '/').split('?')[0].split('#')[0];

    if (pathname === '/healthz') {
      const body = JSON.stringify({ ok: true, ...health() });
      return send(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, req.method === 'HEAD' ? '' : body);
    }
    if (cfg.dev) routes = buildRoutes(cfg.publicDir);
    const key = pathname === '/' ? '/index.html' : pathname;
    const r = routes.get(key);
    if (!r) return send(404, { 'Content-Type': 'text/plain; charset=utf-8' }, req.method === 'HEAD' ? '' : 'Not found\n');

    const h = { 'Content-Type': r.type, ETag: r.etag, Vary: 'Accept-Encoding',
      'Cache-Control': /html|javascript/.test(r.type) ? 'no-cache' : 'public, max-age=3600' }; // no-cache = always revalidate (cheap 304) so clients never run a stale build
    const isHtml = r.type.startsWith('text/html');
    if (isHtml && cfg.csp !== 'off') h[cfg.csp === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only'] = CSP;
    if (cfg.hsts) h['Strict-Transport-Security'] = 'max-age=31536000';
    if (req.headers['if-none-match'] === r.etag) return send(304, h, '');

    let body = r.body;
    const ae = String(req.headers['accept-encoding'] || '');
    if (r.br && /\bbr\b/.test(ae)) { body = r.br; h['Content-Encoding'] = 'br'; }
    else if (r.gz && /\bgzip\b/.test(ae)) { body = r.gz; h['Content-Encoding'] = 'gzip'; }
    h['Content-Length'] = body.length;
    send(200, h, req.method === 'HEAD' ? '' : body);
  };
  handler.routes = () => routes;
  return handler;
}
