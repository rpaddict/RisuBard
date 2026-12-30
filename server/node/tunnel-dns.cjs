'use strict';

const nodeDns = require('node:dns');

const DEFAULT_TIMEOUT_MS = 2000;
const DEFAULT_NS_CACHE_TTL_MS = 10 * 60 * 1000;
const NS_DISCOVERY_FALLBACK_SERVERS = ['1.1.1.1', '8.8.8.8'];

function getParentZone(hostname) {
    const normalized = String(hostname || '').trim().replace(/\.+$/, '').toLowerCase();
    const labels = normalized.split('.').filter(Boolean);
    if (labels.length < 3) return null;
    return labels.slice(1).join('.');
}

/**
 * Resolves Quick Tunnel hostnames by querying the parent zone's authoritative
 * nameservers directly rather than recursive resolvers (8.8.8.8 / 1.1.1.1).
 *
 * Probing a recursive resolver before Cloudflare publishes a new subdomain
 * seeds a negative (NXDOMAIN) cache entry for the zone's SOA minimum TTL (60s),
 * delaying clients that use those resolvers even after the record goes live.
 */
function createTunnelDnsResolver(options = {}) {
    const ResolverClass = options.Resolver ?? nodeDns.promises.Resolver;
    const timeout = Number.isFinite(options.timeout) ? options.timeout : DEFAULT_TIMEOUT_MS;
    const nsCacheTtlMs = Number.isFinite(options.nsCacheTtlMs) ? options.nsCacheTtlMs : DEFAULT_NS_CACHE_TTL_MS;
    const now = typeof options.now === 'function' ? options.now : () => Date.now();
    const nsCache = new Map();

    function makeResolver(servers) {
        const resolver = new ResolverClass({ timeout, tries: 1 });
        if (Array.isArray(servers) && servers.length > 0) {
            resolver.setServers(servers);
        }
        return resolver;
    }

    async function resolveNsHostIps(resolver, nsHosts) {
        const ipSets = await Promise.all(nsHosts.map(async (host) => {
            try {
                const v4 = await resolver.resolve4(host);
                if (Array.isArray(v4) && v4.length > 0) return v4;
            } catch {}
            try {
                const v6 = await resolver.resolve6(host);
                if (Array.isArray(v6) && v6.length > 0) return v6;
            } catch {}
            return [];
        }));
        return [...new Set(ipSets.flat().filter((ip) => typeof ip === 'string' && ip.length > 0))];
    }

    async function discoverAuthoritativeServers(parentZone) {
        const cached = nsCache.get(parentZone);
        if (cached && cached.expiresAt > now()) {
            return cached.servers;
        }

        const candidates = [undefined, NS_DISCOVERY_FALLBACK_SERVERS];
        for (const servers of candidates) {
            const resolver = makeResolver(servers);
            let nsHosts;
            try {
                nsHosts = await resolver.resolveNs(parentZone);
            } catch {
                continue;
            }
            if (!Array.isArray(nsHosts) || nsHosts.length === 0) continue;
            const nsIps = await resolveNsHostIps(resolver, nsHosts);
            if (nsIps.length > 0) {
                nsCache.set(parentZone, { servers: nsIps, expiresAt: now() + nsCacheTtlMs });
                return nsIps;
            }
        }
        return [];
    }

    return async function resolveTunnelDns(hostname) {
        const parentZone = getParentZone(hostname);
        if (!parentZone) return false;
        const authServers = await discoverAuthoritativeServers(parentZone);
        if (authServers.length === 0) return false;

        const authResolver = makeResolver(authServers);
        try {
            const addrs = await authResolver.resolve4(hostname);
            if (Array.isArray(addrs) && addrs.length > 0) return true;
        } catch {}
        try {
            const addrs = await authResolver.resolve6(hostname);
            if (Array.isArray(addrs) && addrs.length > 0) return true;
        } catch {}
        return false;
    };
}

module.exports = {
    createTunnelDnsResolver,
    getParentZone,
};
