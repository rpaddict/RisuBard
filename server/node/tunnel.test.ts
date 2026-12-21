import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('./server.cjs', import.meta.url), 'utf8')
const startSource = source.slice(source.indexOf('function startTunnelProcess('), source.indexOf("app.post('/api/tunnel/stop'"))

function setup(resolveTunnelDns = vi.fn().mockResolvedValue(true)) {
    vi.useFakeTimers()
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn() })
    const spawn = vi.fn(() => child)
    const context = {
        spawn, process: { env: {} }, DEFAULT_PORT: 7777,
        tunnelProcess: null, tunnelStatus: 'off', tunnelUrl: null, tunnelError: null,
        tunnelStartTimeout: null, setTimeout, clearTimeout,
        resolveTunnelDns, URL,
        console: { log: vi.fn() }, logger: { error: vi.fn() },
    }
    runInNewContext(startSource + '\nstartTunnelProcess("cloudflared");', context)
    return { child, context, spawn, resolveTunnelDns }
}

afterEach(() => vi.useRealTimers())

describe('Quick Tunnel readiness', () => {
    it('explicitly enables protocol fallback for Quick Tunnels', () => {
        const { spawn } = setup()
        expect(spawn).toHaveBeenCalledWith(
            'cloudflared',
            ['tunnel', '--protocol', 'auto', '--url', 'http://localhost:7777'],
            { stdio: ['ignore', 'pipe', 'pipe'] },
        )
    })

    it('waits for a registered connection and DNS propagation before publishing the URL', async () => {
        const resolveTunnelDns = vi.fn()
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce(true)
        const { child, context } = setup(resolveTunnelDns)
        child.stderr.emit('data', Buffer.from('https://test-link.trycloudflare.com\n'))
        expect(context.tunnelStatus).toBe('starting')
        expect(context.tunnelUrl).toBeNull()

        child.stderr.emit('data', Buffer.from('INF Registered tunnel connection connIndex=0\n'))
        await vi.advanceTimersByTimeAsync(0)
        expect(resolveTunnelDns).toHaveBeenCalledWith('test-link.trycloudflare.com')
        expect(context.tunnelStatus).toBe('starting')
        expect(context.tunnelUrl).toBeNull()

        await vi.advanceTimersByTimeAsync(1000)
        expect(resolveTunnelDns).toHaveBeenCalledTimes(2)
        expect(context.tunnelStatus).toBe('running')
        expect(context.tunnelUrl).toBe('https://test-link.trycloudflare.com')
    })

    it('publishes the URL after the DNS wait deadline even if public DNS checks fail', async () => {
        const resolveTunnelDns = vi.fn().mockResolvedValue(false)
        const { child, context } = setup(resolveTunnelDns)
        child.stderr.emit('data', Buffer.from('https://test-link.trycloudflare.com\nINF Registered tunnel connection connIndex=0\n'))
        await vi.advanceTimersByTimeAsync(9999)
        expect(context.tunnelStatus).toBe('starting')
        await vi.advanceTimersByTimeAsync(1)
        expect(context.tunnelStatus).toBe('running')
        expect(context.tunnelUrl).toBe('https://test-link.trycloudflare.com')
    })

    it('does not publish the URL if cloudflared exits while waiting for DNS', async () => {
        const resolveTunnelDns = vi.fn().mockResolvedValue(false)
        const { child, context } = setup(resolveTunnelDns)
        child.stderr.emit('data', Buffer.from('https://test-link.trycloudflare.com\nINF Registered tunnel connection connIndex=0\n'))
        await vi.advanceTimersByTimeAsync(1000)
        child.emit('exit', 1)
        await vi.advanceTimersByTimeAsync(10000)
        expect(context.tunnelStatus).toBe('error')
        expect(context.tunnelUrl).toBeNull()
    })

    it('handles log lines split across chunks', async () => {
        const { child, context } = setup()
        for (const text of ['https://test-link.trycloud', 'flare.com\nINF Registered tunnel con', 'nection connIndex=0\n']) {
            child.stderr.emit('data', Buffer.from(text))
        }
        await vi.advanceTimersByTimeAsync(0)
        expect(context.tunnelStatus).toBe('running')
        expect(context.tunnelUrl).toBe('https://test-link.trycloudflare.com')
    })

    it('times out when a URL is allocated but no connection is established', () => {
        const { child, context } = setup()
        child.stderr.emit('data', Buffer.from('https://test-link.trycloudflare.com\n'))
        vi.advanceTimersByTime(30_000)
        expect(context.tunnelStatus).toBe('error')
        expect(context.tunnelUrl).toBeNull()
        expect(child.kill).toHaveBeenCalled()
    })

    it('removes the URL when the connected process exits', async () => {
        const { child, context } = setup()
        child.stderr.emit('data', Buffer.from('https://test-link.trycloudflare.com\nINF Registered tunnel connection connIndex=0\n'))
        await vi.advanceTimersByTimeAsync(0)
        child.emit('exit', 1)
        expect(context.tunnelStatus).toBe('error')
        expect(context.tunnelUrl).toBeNull()
    })

    it('retries once with IPv4 when Quick Tunnel provisioning returns 429', async () => {
        vi.useFakeTimers()
        const firstChild = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn() })
        const secondChild = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn() })
        const spawn = vi.fn()
            .mockReturnValueOnce(firstChild)
            .mockReturnValueOnce(secondChild)
        const context = {
            spawn, process: { env: {} }, DEFAULT_PORT: 7777,
            tunnelProcess: null, tunnelStatus: 'off', tunnelUrl: null, tunnelError: null,
            tunnelStartTimeout: null, setTimeout, clearTimeout,
            resolveTunnelDns: vi.fn().mockResolvedValue(true), URL,
            console: { log: vi.fn() }, logger: { error: vi.fn() },
        }
        runInNewContext(startSource + '\nstartTunnelProcess("cloudflared");', context)

        firstChild.stderr.emit('data', Buffer.from('quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed\n'))
        firstChild.emit('exit', 1)

        expect(spawn).toHaveBeenCalledTimes(2)
        expect(spawn).toHaveBeenNthCalledWith(
            2,
            'cloudflared',
            ['tunnel', '--edge-ip-version', '4', '--protocol', 'auto', '--url', 'http://localhost:7777'],
            { stdio: ['ignore', 'pipe', 'pipe'] },
        )
        expect(context.tunnelStatus).toBe('starting')

        secondChild.stderr.emit('data', Buffer.from('https://retry-ok.trycloudflare.com\nINF Registered tunnel connection connIndex=0\n'))
        await vi.advanceTimersByTimeAsync(0)
        expect(context.tunnelStatus).toBe('running')
        expect(context.tunnelUrl).toBe('https://retry-ok.trycloudflare.com')
    })

    it('includes stderr error details when cloudflared exits during startup', () => {
        vi.useFakeTimers()
        const firstChild = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn() })
        const secondChild = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn() })
        const spawn = vi.fn()
            .mockReturnValueOnce(firstChild)
            .mockReturnValueOnce(secondChild)
        const context = {
            spawn, process: { env: {} }, DEFAULT_PORT: 7777,
            tunnelProcess: null, tunnelStatus: 'off', tunnelUrl: null, tunnelError: null,
            tunnelStartTimeout: null, setTimeout, clearTimeout,
            resolveTunnelDns: vi.fn().mockResolvedValue(true), URL,
            console: { log: vi.fn() }, logger: { error: vi.fn() },
        }
        runInNewContext(startSource + '\nstartTunnelProcess("cloudflared");', context)

        const errMsg = 'quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed'
        firstChild.stderr.emit('data', Buffer.from(errMsg + '\n'))
        firstChild.emit('exit', 1)
        secondChild.stderr.emit('data', Buffer.from(errMsg + '\n'))
        secondChild.emit('exit', 1)

        expect(context.tunnelStatus).toBe('error')
        expect(context.tunnelError).toContain(errMsg)
    })
})
