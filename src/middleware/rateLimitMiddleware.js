const attempts = new Map();

function loginRateLimit(windowMs = 15 * 60 * 1000, maxAttempts = 10) {
  return (req, res, next) => {
    const ip = req.ip || req.connection?.remoteAddress || "unknown";
    const key = `${ip}:${String(req.body?.email || req.body?.phone || "").toLowerCase()}`;
    const now = Date.now();
    const record = attempts.get(key);

    if (!record || now - record.start > windowMs) {
      attempts.set(key, { count: 1, start: now });
      return next();
    }

    if (record.count >= maxAttempts) {
      return res.status(429).json({
        error: "Too many login attempts. Please try again later.",
      });
    }

    record.count += 1;
    return next();
  };
}

module.exports = { loginRateLimit };
