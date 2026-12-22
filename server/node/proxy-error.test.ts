import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
    extractProxyErrorCode,
    isLoopbackProxyUrl,
    classifyProxyError,
    createProxyErrorLogThrottle,
} = require('./proxy-error.cjs')
const { filterProxyResponseHeaders } = require('./utils.cjs')

describe('proxy-error', () => {
    it('extracts network error codes from direct errors, fetch causes, and AggregateError causes', () => {
        const direct = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })
        expect(extractProxyErrorCode(direct)).toBe('ECONNREFUSED')

        const fetchErr = new TypeError('fetch failed', {
            cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6011'), {
                code: 'ECONNREFUSED',
            }),
        })
        expect(extractProxyErrorCode(fetchErr)).toBe('ECONNREFUSED')

        const aggCause = new AggregateError([
            Object.assign(new Error('connect ECONNREFUSED ::1:6011'), { code: 'ECONNREFUSED' }),
            Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6011'), { code: 'ECONNREFUSED' }),
        ])
        const dualStackErr = new TypeError('fetch failed', { cause: aggCause })
        expect(extractProxyErrorCode(dualStackErr)).toBe('ECONNREFUSED')

        expect(extractProxyErrorCode(new Error('plain error'))).toBeNull()
    })

    it('detects loopback proxy URLs accurately', () => {
        expect(isLoopbackProxyUrl('http://127.0.0.1:6011/cellar/health')).toBe(true)
        expect(isLoopbackProxyUrl('http://localhost:6011/cellar/health')).toBe(true)
        expect(isLoopbackProxyUrl('http://[::1]:6011/cellar/health')).toBe(true)
        expect(isLoopbackProxyUrl('http://127.0.1.1:8080/health')).toBe(true)
        expect(isLoopbackProxyUrl('https://api.openai.com/v1/chat/completions')).toBe(false)
        expect(isLoopbackProxyUrl('http://192.168.0.10:6011/cellar/health')).toBe(false)
        expect(isLoopbackProxyUrl('not-a-url')).toBe(false)
    })

    it('classifies loopback ECONNREFUSED and remote upstream failures as 502', () => {
        const fetchErr = new TypeError('fetch failed', {
            cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6011'), {
                code: 'ECONNREFUSED',
            }),
        })

        const loopback = classifyProxyError(fetchErr, 'http://127.0.0.1:6011/cellar/health')
        expect(loopback).toEqual({
            handled: true,
            status: 502,
            code: 'ECONNREFUSED',
            isLoopbackRefused: true,
            message: 'Upstream local service is not reachable (ECONNREFUSED)',
        })

        const remote = classifyProxyError(fetchErr, 'https://example.com/api')
        expect(remote).toEqual({
            handled: true,
            status: 502,
            code: 'ECONNREFUSED',
            isLoopbackRefused: false,
            message: 'Upstream connection failed (ECONNREFUSED)',
        })

        const dnsErr = new TypeError('fetch failed', {
            cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
        })
        expect(classifyProxyError(dnsErr, 'https://missing.invalid')).toMatchObject({
            handled: true,
            status: 502,
            code: 'ENOTFOUND',
            isLoopbackRefused: false,
        })

        expect(classifyProxyError(new SyntaxError('Unexpected token'), 'http://127.0.0.1:6011/cellar/health')).toEqual({
            handled: false,
            code: null,
        })
    })

    it('throttles repeated loopback refusal logs within the configured window', () => {
        const throttle = createProxyErrorLogThrottle({ windowMs: 60_000, maxEntries: 2 })
        const key = 'GET http://127.0.0.1:6011/cellar/health ECONNREFUSED'

        expect(throttle.shouldLog(key, 1000)).toEqual({ emit: true, suppressed: 0 })
        expect(throttle.shouldLog(key, 2000)).toEqual({ emit: false, suppressed: 1 })
        expect(throttle.shouldLog(key, 15_000)).toEqual({ emit: false, suppressed: 2 })
        expect(throttle.shouldLog(key, 61_000)).toEqual({ emit: true, suppressed: 2 })
        expect(throttle.shouldLog(key, 62_000)).toEqual({ emit: false, suppressed: 1 })

        // Evicts oldest entry when maxEntries is exceeded.
        expect(throttle.shouldLog('k2', 63_000)).toEqual({ emit: true, suppressed: 0 })
        expect(throttle.shouldLog('k3', 64_000)).toEqual({ emit: true, suppressed: 0 })
        expect(throttle.shouldLog(key, 65_000)).toEqual({ emit: true, suppressed: 0 })
    })

    it('strips upstream Set-Cookie and policy/encoding headers from proxy responses', () => {
        const headers = new Headers({
            'Content-Type': 'application/json',
            'Set-Cookie': '__cf_bm=abc123; path=/; domain=.anthropic.com; HttpOnly',
            'Set-Cookie2': 'legacy=1',
            'Content-Security-Policy': "default-src 'self'",
            'Content-Encoding': 'gzip',
            'Content-Length': '999',
            'X-Request-Id': 'req-42',
        })

        expect(filterProxyResponseHeaders(headers)).toEqual({
            'content-type': 'application/json',
            'x-request-id': 'req-42',
        })
    })
})
