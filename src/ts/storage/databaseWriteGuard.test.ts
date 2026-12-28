import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('src/lang', () => ({
    language: {
        storageConnectionTimeout: 'connection timeout',
        storageWriteTimeout: 'write timeout',
        unexpectedEmptyDatabaseRead: 'unexpected empty database read',
    },
}))
vi.mock('../alert', () => ({ alertInput: vi.fn(), waitAlert: vi.fn(), notifyError: vi.fn() }))
vi.mock('./database.svelte', () => ({ normalizeChat: (v: unknown) => v, getDatabase: () => ({}) }))
vi.mock('./risuSave', () => ({ decodeRisuSave: vi.fn(), encodeRisuSaveLegacy: () => new Uint8Array([1]) }))

import { ConflictError, NodeStorage } from './nodeStorage'

beforeEach(() => {
    ;(NodeStorage as any).sessionInitialized = true
    ;(NodeStorage as any).sessionPending = null
})

afterEach(() => {
    ;(NodeStorage as any).sessionInitialized = false
    ;(NodeStorage as any).sessionPending = null
})

it('throws instead of returning null when database/database.bin returns an empty 200 without x-storage-missing', async () => {
    const storage = new NodeStorage()
    ;(storage as any).authFetch = vi.fn(async () => new Response(new Uint8Array(0), { status: 200 }))
    await expect(storage.getItemWithEtag('database/database.bin')).rejects.toThrow('unexpected empty database read')
})

it('returns null when database/database.bin explicitly signals x-storage-missing: 1', async () => {
    const storage = new NodeStorage()
    ;(storage as any).authFetch = vi.fn(async () => new Response(new Uint8Array(0), {
        status: 200,
        headers: { 'x-storage-missing': '1' },
    }))
    await expect(storage.getItemWithEtag('database/database.bin')).resolves.toEqual({ value: null, etag: null })
})

it('sends x-create-only and parses DATABASE_ALREADY_EXISTS on setItem 409', async () => {
    const storage = new NodeStorage()
    const authFetch = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json({
        error: 'already exists',
        code: 'DATABASE_ALREADY_EXISTS',
        databaseAlreadyExists: true,
        currentEtag: 'etag-existing',
    }, { status: 409 }))
    ;(storage as any).authFetch = authFetch

    let caught: unknown
    try {
        await storage.setItem('database/database.bin', new Uint8Array([1]), undefined, { createOnly: true })
    } catch (err) {
        caught = err
    }
    expect(caught).toBeInstanceOf(ConflictError)
    expect(caught).toMatchObject({
        code: 'DATABASE_ALREADY_EXISTS',
        databaseAlreadyExists: true,
        currentEtag: 'etag-existing',
    })
    expect((authFetch.mock.calls[0][1] as RequestInit).headers).toMatchObject({ 'x-create-only': '1' })
})

it('sends confirmation token and parses destructiveWriteConfirmation on setItem and patchItem', async () => {
    const payload = {
        error: 'confirm required',
        code: 'DESTRUCTIVE_WRITE_CONFIRMATION_REQUIRED',
        destructiveWriteConfirmation: true,
        confirmationToken: 'tok-123',
        destructiveChange: {
            reasons: ['all_characters_removed'],
            before: { characterCount: 3, chatCount: 6, collections: { botPresets: 1, modules: 0, personas: 0, loreBook: 0 } },
            after: { characterCount: 0, chatCount: 0, collections: { botPresets: 1, modules: 0, personas: 0, loreBook: 0 } },
        },
        currentEtag: 'etag-1',
    }
    const storage = new NodeStorage()
    const authFetch = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json(payload, { status: 409 }))
    ;(storage as any).authFetch = authFetch

    const patchResult = await storage.patchItem('database/database.bin', { patch: [], expectedHash: 'h1' }, { confirmDestructiveToken: 'prev-tok' })
    expect(patchResult).toMatchObject({
        success: false,
        etag: 'etag-1',
        destructiveConfirmation: {
            confirmationToken: 'tok-123',
            change: {
                reasons: ['all_characters_removed'],
                before: { characterCount: 3, chatCount: 6 },
                after: { characterCount: 0, chatCount: 0 },
            },
        },
    })
    expect((authFetch.mock.calls[0][1] as RequestInit).headers).toMatchObject({ 'x-confirm-destructive-write': 'prev-tok' })

    let writeCaught: unknown
    try {
        await storage.setItem('database/database.bin', new Uint8Array([1]), 'etag-1', { confirmDestructiveToken: 'tok-123' })
    } catch (err) {
        writeCaught = err
    }
    expect(writeCaught).toBeInstanceOf(ConflictError)
    expect(writeCaught).toMatchObject({
        code: 'DESTRUCTIVE_WRITE_CONFIRMATION_REQUIRED',
        destructiveConfirmation: { confirmationToken: 'tok-123' },
    })
    expect((authFetch.mock.calls[1][1] as RequestInit).headers).toMatchObject({ 'x-confirm-destructive-write': 'tok-123' })
})
