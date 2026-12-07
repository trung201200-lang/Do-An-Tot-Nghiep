const { createHmac, randomBytes } = require('node:crypto');

// Single-process fixed windows. Successful logins also count; restarting clears
// the counters. Do not enable trust proxy without a separately reviewed proxy setup.
function createLoginRateLimit({ now = Date.now, maxEntries = 10000 } = {}) {
  const windowMs = 10 * 60 * 1000;
  const entries = new Map();
  const salt = randomBytes(32);
  const key = value => createHmac('sha256', salt).update(value).digest('hex');
  return function loginRateLimit(req, res, next) {
    const time = now();
    for (const [id, entry] of entries) if (entry.until <= time) entries.delete(id);
    const deny = until => {
      res.set('Retry-After', String(Math.max(1, Math.ceil((until - time) / 1000))));
      res.set('Cache-Control', 'no-store');
      return res.status(429).json({ message: 'Quá nhiều lần đăng nhập. Vui lòng thử lại sau.' });
    };
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    // These synchronous operations reserve a slot before asynchronous bcrypt/SQL.
    for (const [id, limit] of [[key(JSON.stringify(['ip', ip])), 60],
      [key(JSON.stringify(['pair', ip, email])), 10]]) {
      let entry = entries.get(id);
      if (!entry) {
        if (entries.size >= maxEntries) {
          let earliest = time + windowMs;
          for (const value of entries.values()) earliest = Math.min(earliest, value.until);
          return deny(earliest); // Fail closed instead of evicting active counters.
        }
        entry = { count: 0, until: time + windowMs };
        entries.set(id, entry);
      }
      if (entry.count >= limit) return deny(entry.until);
      entry.count++;
    }
    return next();
  };
}

module.exports = { createLoginRateLimit };
