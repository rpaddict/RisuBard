const UPSTREAM_NETWORK_ERROR_CODES = new Set([
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ETIMEDOUT',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_SOCKET',
    'EPIPE',
    'EAI_AGAIN',
]);

function extractProxyErrorCode(err) {
    if (!err || typeof err !== 'object') return null;
    if (typeof err.code === 'string' && err.code) return err.code;
    const cause = err.cause;
    if (cause && typeof cause === 'object') {
        if (typeof cause.code === 'string' && cause.code) return cause.code;
        if (Array.isArray(cause.errors)) {
            for (const sub of cause.errors) {
                if (sub && typeof sub.code === 'string' && sub.code) {
                    return sub.code;
                }
            }
        }
    }
    return null;
}

function isLoopbackProxyUrl(urlParam) {
    if (typeof urlParam !== 'string' || !urlParam) return false;
    try {
        const hostname = new URL(urlParam).hostname.toLowerCase();
        if (
            hostname === 'localhost'
            || hostname === '::1'
            || hostname === '[::1]'
            || hostname === '0:0:0:0:0:0:0:1'
        ) {
            return true;
        }
        return /^127(?:\.\d{1,3}){3}$/.test(hostname);
    } catch {
        return false;
    }
}

function classifyProxyError(err, urlParam) {
    const code = extractProxyErrorCode(err);
    if (!code || !UPSTREAM_NETWORK_ERROR_CODES.has(code)) {
        return { handled: false, code: code || null };
    }
    const isLoopbackRefused = code === 'ECONNREFUSED' && isLoopbackProxyUrl(urlParam);
    const message = isLoopbackRefused
        ? `Upstream local service is not reachable (${code})`
        : `Upstream connection failed (${code})`;
    return {
        handled: true,
        status: 502,
        code,
        isLoopbackRefused,
        message,
    };
}

function createProxyErrorLogThrottle({ windowMs = 60_000, maxEntries = 200 } = {}) {
    const entries = new Map();

    function shouldLog(key, now = Date.now()) {
        const existing = entries.get(key);
        if (!existing) {
            if (entries.size >= maxEntries) {
                const oldestKey = entries.keys().next().value;
                if (oldestKey !== undefined) entries.delete(oldestKey);
            }
            entries.set(key, { lastLoggedAt: now, suppressed: 0 });
            return { emit: true, suppressed: 0 };
        }

        if (now - existing.lastLoggedAt < windowMs) {
            existing.suppressed += 1;
            return { emit: false, suppressed: existing.suppressed };
        }

        const suppressed = existing.suppressed;
        existing.lastLoggedAt = now;
        existing.suppressed = 0;
        // Refresh insertion order for LRU eviction.
        entries.delete(key);
        entries.set(key, existing);
        return { emit: true, suppressed };
    }

    return { shouldLog };
}

module.exports = {
    UPSTREAM_NETWORK_ERROR_CODES,
    extractProxyErrorCode,
    isLoopbackProxyUrl,
    classifyProxyError,
    createProxyErrorLogThrottle,
};
