import { afterEach, describe, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { spawn, type ChildProcess } from 'node:child_process'

const spawned: Array<{ child: ChildProcess; root: string }> = []

async function getFreePort(): Promise<number> {
    const reservation = net.createServer()
    await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve))
    const port = (reservation.address() as net.AddressInfo).port
    await new Promise<void>(resolve => reservation.close(() => resolve()))
    return port
}

async function startTestServer(extraEnv: Record<string, string> = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bard-local-auth-'))
    const dataRoot = path.join(root, 'save')
    fs.mkdirSync(dataRoot, { recursive: true })
    const port = await getFreePort()
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        RISUBARD_DATA_ROOT: dataRoot,
        PORT: String(port),
        OPEN_BROWSER: '0',
        ...extraEnv,
    }
    if (!('RISUBARD_HOST' in extraEnv)) {
        delete env.RISUBARD_HOST
    }
    const child = spawn(process.execPath, [path.join(process.cwd(), 'server/node/server.cjs')], {
        cwd: root,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    })
    spawned.push({ child, root })
    let logs = ''
    child.stdout?.on('data', value => { logs += value })
    child.stderr?.on('data', value => { logs += value })
    const base = `http://127.0.0.1:${port}`
    for (let attempt = 0; attempt < 100; attempt++) {
        if (child.exitCode !== null) throw new Error(logs)
        try {
            if ((await fetch(`${base}/api/test_auth`)).ok) return { base, port, dataRoot, getLogs: () => logs }
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw new Error(`Server did not start in time:\n${logs}`)
}

function rawGetJson(port: number, reqPath: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; body: any }>((resolve, reject) => {
        const req = http.request(
            { host: '127.0.0.1', port, path: reqPath, method: 'GET', headers },
            res => {
                let raw = ''
                res.setEncoding('utf8')
                res.on('data', chunk => { raw += chunk })
                res.on('end', () => {
                    try {
                        resolve({ status: res.statusCode ?? 0, body: JSON.parse(raw) })
                    } catch (err) {
                        reject(new Error(`Invalid JSON (${res.statusCode}): ${raw}`))
                    }
                })
            },
        )
        req.on('error', reject)
        req.end()
    })
}

afterEach(async () => {
    while (spawned.length > 0) {
        const entry = spawned.pop()!
        if (entry.child.exitCode === null) {
            entry.child.kill()
            await new Promise<void>(resolve => entry.child.once('exit', () => resolve()))
        }
        fs.rmSync(entry.root, { recursive: true, force: true })
    }
})

describe('Local loopback auto-auth without password', () => {
    test('skips password setup on default loopback bind and blocks Quick Tunnel until password is set', async () => {
        const { base, port, getLogs } = await startTestServer()

        const authRes = await fetch(`${base}/api/test_auth`)
        expect(authRes.ok, getLogs()).toBe(true)
        const authBody = await authRes.json()
        expect(authBody.status).toBe('success')
        expect(authBody.passwordSet).toBe(false)
        expect(typeof authBody.token).toBe('string')
        expect(authBody.token.split('.').length).toBe(3)

        const headers = { 'risu-auth': authBody.token }
        const statusRes = await fetch(`${base}/api/tunnel/status`, { headers })
        expect(statusRes.ok).toBe(true)
        const statusBody = await statusRes.json()
        expect(statusBody.passwordSet).toBe(false)

        const tunnelStartRes = await fetch(`${base}/api/tunnel/start`, { method: 'POST', headers })
        expect(tunnelStartRes.status).toBe(400)
        const tunnelStartBody = await tunnelStartRes.json()
        expect(tunnelStartBody.code).toBe('PASSWORD_REQUIRED')

        // Proxy headers or non-loopback Host headers must never get auto-auth.
        const xffRes = await rawGetJson(port, '/api/test_auth', { 'x-forwarded-for': '203.0.113.5' })
        expect(xffRes.body.status).toBe('unset')
        expect(xffRes.body.token).toBeUndefined()

        const cfRes = await rawGetJson(port, '/api/test_auth', { 'cf-connecting-ip': '203.0.113.5' })
        expect(cfRes.body.status).toBe('unset')
        expect(cfRes.body.token).toBeUndefined()

        const foreignHostRes = await rawGetJson(port, '/api/test_auth', { host: 'example.trycloudflare.com' })
        expect(foreignHostRes.body.status).toBe('unset')
        expect(foreignHostRes.body.token).toBeUndefined()

        // Once a password is set, unauthenticated requests require login, while existing JWT remains valid.
        const setPwRes = await fetch(`${base}/api/set_password`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ password: 'hashed-test-password' }),
        })
        expect(setPwRes.ok).toBe(true)

        const unauthAfterSet = await (await fetch(`${base}/api/test_auth`)).json()
        expect(unauthAfterSet.status).toBe('incorrect')

        const statusAfterSet = await (await fetch(`${base}/api/tunnel/status`, { headers })).json()
        expect(statusAfterSet.passwordSet).toBe(true)
    })

    test('still requires password setup when bound to a non-loopback RISUBARD_HOST', async () => {
        const { base, getLogs } = await startTestServer({ RISUBARD_HOST: '0.0.0.0' })
        const authRes = await fetch(`${base}/api/test_auth`)
        expect(authRes.ok, getLogs()).toBe(true)
        const authBody = await authRes.json()
        expect(authBody.status).toBe('unset')
        expect(authBody.token).toBeUndefined()
    })
})
