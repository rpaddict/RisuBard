import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { createPortraitAutoSave, registerPortraitAutoSaveRoutes, sanitizePortraitBase } = require('./portrait-autosave.cjs')

const SAMPLE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])

let base: string
let dataRoot: string
let outDir: string

beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'portrait-autosave-'))
    dataRoot = path.join(base, 'data')
    outDir = path.join(base, 'portraits')
    fs.mkdirSync(path.join(dataRoot, 'settings'), { recursive: true })
})

afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true })
})

it('validates folder path, creates missing directory, and persists config', () => {
    const store = createPortraitAutoSave(dataRoot)
    expect(store.getConfig()).toEqual({ enabled: false, folderPath: '' })

    expect(store.updateConfig({ enabled: true, folderPath: '' })).toMatchObject({ ok: false, reason: 'path-required' })
    expect(store.updateConfig({ enabled: true, folderPath: 'relative/portraits' })).toMatchObject({ ok: false, reason: 'not-absolute' })

    const blocker = path.join(base, 'not-a-dir')
    fs.writeFileSync(blocker, 'file')
    expect(store.updateConfig({ enabled: true, folderPath: blocker })).toMatchObject({ ok: false, reason: 'not-directory' })

    // Creates missing nested folder and strips surrounding quotes
    const saved = store.updateConfig({ enabled: true, folderPath: `"${outDir}"` })
    expect(saved.ok).toBe(true)
    expect(fs.existsSync(outDir)).toBe(true)
    expect(store.getConfig()).toEqual({ enabled: true, folderPath: fs.realpathSync.native(outDir) })

    // Disabling keeps the configured folder path intact
    const disabled = store.updateConfig({ enabled: false, folderPath: outDir })
    expect(disabled.ok).toBe(true)
    expect(store.getConfig()).toEqual({ enabled: false, folderPath: fs.realpathSync.native(outDir) })
})

it('saves portraits with sequential numbering and never overwrites existing files', () => {
    const store = createPortraitAutoSave(dataRoot)
    expect(store.savePortrait('Alice', SAMPLE_PNG)).toEqual({ saved: false, reason: 'disabled' })

    expect(store.updateConfig({ enabled: true, folderPath: outDir }).ok).toBe(true)

    const first = store.savePortrait('Alice/Bob:01', SAMPLE_PNG)
    expect(first).toMatchObject({ saved: true, filename: 'Alice_Bob_01-portrait-001.png', number: 1 })

    const second = store.savePortrait('Alice/Bob:01', SAMPLE_PNG)
    expect(second).toMatchObject({ saved: true, filename: 'Alice_Bob_01-portrait-002.png', number: 2 })

    // Existing higher-numbered file (padded or unpadded) advances the sequence past it
    const existingPath = path.join(outDir, 'Alice_Bob_01-portrait-7.png')
    fs.writeFileSync(existingPath, Buffer.from('original-file'))

    const third = store.savePortrait('Alice/Bob:01', SAMPLE_PNG)
    expect(third).toMatchObject({ saved: true, filename: 'Alice_Bob_01-portrait-008.png', number: 8 })
    expect(fs.readFileSync(existingPath, 'utf8')).toBe('original-file')

    // Rejects non-PNG payloads
    expect(store.savePortrait('Alice', Buffer.from('not-a-png'))).toMatchObject({ saved: false, reason: 'invalid-image' })
    expect(sanitizePortraitBase('   ...   ')).toBe('persona')
})

it('requires auth and active session on routes', async () => {
    const routes: Record<string, Function> = {}
    const store = createPortraitAutoSave(dataRoot)
    const deps = {
        auth: vi.fn(async () => false),
        activeSession: vi.fn(() => true),
        store,
    }
    const app = {
        get: (route: string, fn: Function) => { routes[`GET ${route}`] = fn },
        put: (route: string, fn: Function) => { routes[`PUT ${route}`] = fn },
        post: (route: string, fn: Function) => { routes[`POST ${route}`] = fn },
    }
    registerPortraitAutoSaveRoutes(app, deps)

    const res = {
        statusCode: 200,
        body: null as unknown,
        status(code: number) { this.statusCode = code; return this },
        json(payload: unknown) { this.body = payload; return this },
    }

    await routes['GET /api/persona-portrait/autosave']({}, res)
    await routes['PUT /api/persona-portrait/autosave']({ body: { enabled: true, folderPath: outDir } }, res, vi.fn())
    await routes['POST /api/persona-portrait/autosave/save']({ headers: {}, body: SAMPLE_PNG }, res, vi.fn())
    expect(res.body).toBeNull()

    deps.auth.mockResolvedValue(true)
    deps.activeSession.mockReturnValue(false)
    await routes['PUT /api/persona-portrait/autosave']({ body: { enabled: true, folderPath: outDir } }, res, vi.fn())
    await routes['POST /api/persona-portrait/autosave/save']({ headers: {}, body: SAMPLE_PNG }, res, vi.fn())
    expect(res.body).toBeNull()

    deps.activeSession.mockReturnValue(true)
    await routes['PUT /api/persona-portrait/autosave']({ body: { enabled: true, folderPath: outDir } }, res, vi.fn())
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({ enabled: true, folderPath: fs.realpathSync.native(outDir) })

    await routes['POST /api/persona-portrait/autosave/save']({
        headers: { 'x-persona-name': encodeURIComponent('카렌') },
        body: SAMPLE_PNG,
    }, res, vi.fn())
    expect(res.body).toMatchObject({ saved: true, filename: '카렌-portrait-001.png', number: 1 })
})
