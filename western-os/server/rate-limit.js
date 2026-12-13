import { rateLimit } from 'express-rate-limit';

export function createIpRateLimiter(config, options) {
  return rateLimit({
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...options,
    // Private Codespaces forwards requests. Express still counts by the socket address.
    validate: config.useCodespaceProxyAddress ? { xForwardedForHeader: false } : true
  });
}
