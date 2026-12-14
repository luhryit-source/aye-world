const L = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };
export function createLogger(level = 'info') {
  const min = L[level] ?? 20;
  const out = (lvl) => (msg, fields) => {
    if (L[lvl] < min) return;
    const line = JSON.stringify({ t: new Date().toISOString(), lvl, msg, ...fields });
    (lvl === 'error' || lvl === 'warn' ? process.stderr : process.stdout).write(line + '\n');
  };
  return { debug: out('debug'), info: out('info'), warn: out('warn'), error: out('error') };
}
