// World identity (from the Stage 0 manifest) and the server clock that drives the shared day/night cycle.
import fs from 'node:fs';

// Time of day is a pure function of wall-clock time, so it survives restarts and any number of instances agree.
export const WORLD_EPOCH_MS = Date.UTC(2026, 0, 1);

export function loadWorld(manifestPath) {
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const bad = (why) => { throw new Error(`Manifest ${manifestPath}: ${why}`); };
  if (m.format !== 1) bad('unsupported format');
  if (typeof m.worldVer !== 'string' || !m.worldVer || m.worldVer.length > 64) bad('worldVer');
  if (typeof m.hash !== 'string' || !/^[0-9a-f]{16}$/.test(m.hash)) bad('hash');
  const c = m.constants || {};
  if (!(c.dayLength > 0) || !Number.isFinite(c.dayLength)) bad('constants.dayLength');
  if (!(c.todStart >= 0 && c.todStart < 1)) bad('constants.todStart');
  const dayLenMs = Math.round(c.dayLength * 1000);
  return {
    worldVer: m.worldVer, hash: m.hash, id: `${m.worldVer}:${m.hash}`,
    dayLenMs, dayLenSec: dayLenMs / 1000, todStart: c.todStart, epochMs: WORLD_EPOCH_MS,
    counts: { animals: Array.isArray(m.animals) ? m.animals.length : 0, nodeKinds: Object.keys(m.nodes || {}).length },
  };
}

// Monotonic clock anchored to wall time at start-up: immune to NTP steps while the process runs.
export function createClock(wall = Date.now, mono = () => performance.now()) {
  const w0 = wall(), m0 = mono();
  return { now: () => w0 + (mono() - m0) };
}

export function todAt(world, ms) {
  const L = world.dayLenMs;
  const e = (((ms - world.epochMs) % L) + L) % L; // integer-safe modulo before dividing
  return (world.todStart + e / L) % 1;
}
