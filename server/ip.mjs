// Client address handling. Behind a reverse proxy set TRUST_PROXY=<hops>; otherwise X-Forwarded-For is ignored (spoofable).
export function clientIp(req, trustProxy = 0) {
  let ip = req.socket.remoteAddress || 'unknown';
  if (trustProxy > 0) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    const i = xff.length - trustProxy; // the Nth address from the right was appended by our own proxy
    if (i >= 0) ip = xff[i];
  }
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}
// Rate-limit key: IPv4 as is; IPv6 collapsed to its /64 so one host cannot dodge limits by rotating addresses.
export function ipKey(ip) {
  if (!ip.includes(':')) return ip;
  const a = ip.split('%')[0].toLowerCase();
  const [h, t] = a.split('::');
  const head = h ? h.split(':') : [], tail = t ? t.split(':') : [];
  const full = t === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail];
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '') || '0').join(':') + '::/64';
}
