const nowMs = () => performance.now();

export class TokenBucket {
  constructor(ratePerSec, burst, now = nowMs) { this.rate = ratePerSec; this.burst = burst; this.tokens = burst; this.t = now(); this.now = now; }
  take(cost = 1) {
    const n = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((n - this.t) / 1000) * this.rate);
    this.t = n;
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }
}

// One bucket per key (e.g. IP); idle full buckets are pruned.
export class KeyedLimiter {
  constructor(ratePerSec, burst, now = nowMs) { this.rate = ratePerSec; this.burst = burst; this.now = now; this.map = new Map(); }
  take(key, cost = 1) {
    let b = this.map.get(key);
    if (!b) { b = new TokenBucket(this.rate, this.burst, this.now); this.map.set(key, b); }
    return b.take(cost);
  }
  prune() {
    for (const [k, b] of this.map) {
      if (b.tokens + ((this.now() - b.t) / 1000) * b.rate >= b.burst) this.map.delete(k);
    }
  }
  get size() { return this.map.size; }
}

// Violation counter that decays over time; add() returns true once the limit is exceeded.
export class Strikes {
  constructor(limit, decayPerSec = 1, now = nowMs) { this.limit = limit; this.decay = decayPerSec; this.v = 0; this.t = now(); this.now = now; }
  add(w = 1) {
    const n = this.now();
    this.v = Math.max(0, this.v - ((n - this.t) / 1000) * this.decay) + w;
    this.t = n;
    return this.v > this.limit;
  }
}
