import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn } from 'node:child_process'

const {
    evaluateDatabaseWrite,
    summarizeExistingData,
    createDestructiveWriteConfirmations,
} = require('./database-write-guard.cjs')
const { createUserDataRepository } = require('./user-data-repository.cjs')
const { encodeRisuSaveLegacyBuffer, decodeRisuSave, calculateHash } = require('./utils.cjs')

const DB_HEX_KEY = Buffer.from('database/database.bin', 'utf8').toString('hex')

function makeChar(id: string, chatCount = 1) {
    return {
        chaId: id,
        type: 'character',
        name: `Char ${id}`,
        chats: Array.from({ length: chatCount }, (_, idx) => ({
            id: `${id}-chat-${idx}`,
            name: `Chat ${idx}`,
            message: [{ role: 'user', data: `hello ${id} ${idx}` }],
        })),
    }
}

describe('database-write-guard unit rules', () => {
    it('allows initial empty write on a brand-new empty data root', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bard-guard-empty-'))
        try {
            const existing = summarizeExistingData({ dataRoot: root, sidebarIndex: null, cachedDatabase: null, hasCompatibilityBlob: false })
            expect(existing.hasExistingData).toBe(false)
            expect(evaluateDatabaseWrite({ existing, incomingDb: {}, createOnly: true })).toEqual({ allowed: true })
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    })

    it('blocks createOnly and bare empty {} over existing saved data unconditionally', () => {
        const existing = {
            characterCount: 2,
            chatCount: 4,
            collections: { botPresets: 1, modules: 1, personas: 0, loreBook: 0 },
            totalCollections: 2,
            nonEmptyCollectionKinds: 2,
            hasExistingData: true,
        }
        expect(evaluateDatabaseWrite({ existing, incomingDb: {}, createOnly: true })).toMatchObject({
            allowed: false,
            code: 'DATABASE_ALREADY_EXISTS',
            requiresConfirmation: false,
        })
        expect(evaluateDatabaseWrite({ existing, incomingDb: {}, createOnly: false })).toMatchObject({
            allowed: false,
            code: 'EMPTY_DATABASE_REJECTED',
            requiresConfirmation: false,
        })
    })

    it('allows ordinary single-character deletion when collections remain intact', () => {
        const existing = {
            characterCount: 1,
            chatCount: 2,
            collections: { botPresets: 2, modules: 1, personas: 1, loreBook: 0 },
            totalCollections: 4,
            nonEmptyCollectionKinds: 3,
            hasExistingData: true,
        }
        const incomingDb = {
            characters: [],
            botPresets: [{ id: 'p1' }, { id: 'p2' }],
            modules: [{ id: 'm1' }],
            personas: [{ id: 'u1' }],
            loreBook: [],
        }
        expect(evaluateDatabaseWrite({ existing, incomingDb })).toEqual({ allowed: true })
    })

    it('requires confirmation when 1 character and collections are wiped together, or 2+ characters are wiped, or bulk chars/chats/collections drop', () => {
        const oneCharExisting = {
            characterCount: 1,
            chatCount: 2,
            collections: { botPresets: 2, modules: 1, personas: 0, loreBook: 0 },
            totalCollections: 3,
            nonEmptyCollectionKinds: 2,
            hasExistingData: true,
        }
        expect(evaluateDatabaseWrite({
            existing: oneCharExisting,
            incomingDb: { characters: [], botPresets: [], modules: [], personas: [], loreBook: [] },
        })).toMatchObject({
            allowed: false,
            code: 'DESTRUCTIVE_WRITE_CONFIRMATION_REQUIRED',
            requiresConfirmation: true,
        })

        const fourCharsExisting = {
            characterCount: 4,
            chatCount: 4,
            collections: { botPresets: 1, modules: 0, personas: 0, loreBook: 0 },
            totalCollections: 1,
            nonEmptyCollectionKinds: 1,
            hasExistingData: true,
        }
        // Deleting 1 of 4 characters is ordinary
        expect(evaluateDatabaseWrite({
            existing: fourCharsExisting,
            incomingDb: { characters: [makeChar('a'), makeChar('b'), makeChar('c')], botPresets: [{ id: 'p1' }] },
        })).toEqual({ allowed: true })
        // Deleting 2 of 4 characters (50%) requires confirmation
        expect(evaluateDatabaseWrite({
            existing: fourCharsExisting,
            incomingDb: { characters: [makeChar('a'), makeChar('b')], botPresets: [{ id: 'p1' }] },
        })).toMatchObject({
            allowed: false,
            code: 'DESTRUCTIVE_WRITE_CONFIRMATION_REQUIRED',
            reasons: ['bulk_characters_removed'],
        })

        // Deleting 5 of 6 chats in one character requires confirmation
        const manyChatsExisting = {
            characterCount: 1,
            chatCount: 6,
            collections: { botPresets: 1, modules: 0, personas: 0, loreBook: 0 },
            totalCollections: 1,
            nonEmptyCollectionKinds: 1,
            hasExistingData: true,
        }
        expect(evaluateDatabaseWrite({
            existing: manyChatsExisting,
            incomingDb: { characters: [makeChar('a', 1)], botPresets: [{ id: 'p1' }] },
        })).toMatchObject({
            allowed: false,
            code: 'DESTRUCTIVE_WRITE_CONFIRMATION_REQUIRED',
            reasons: ['bulk_chats_removed'],
        })
    })

    it('issues single-use digest-bound confirmation tokens with expiration', () => {
        let clock = 1000
        const tokens = createDestructiveWriteConfirmations({ now: () => clock, ttlMs: 5000 })
        const token = tokens.issue('digest-a')
        expect(tokens.consume(token, 'digest-b')).toBe(false)
        expect(tokens.consume(token, 'digest-a')).toBe(true)
        // Single-use: second consume fails
        expect(tokens.consume(token, 'digest-a')).toBe(false)

        const expiring = tokens.issue('digest-c')
        clock += 6000
        expect(tokens.consume(expiring, 'digest-c')).toBe(false)
    })
})

describe('server HTTP database write guard integration', () => {
    it('sets no-store and x-storage-missing on /api/read and guards /api/write and /api/patch', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bard-guard-http-'))
        const dataRoot = path.join(root, 'save')
        fs.mkdirSync(dataRoot, { recursive: true })
        fs.writeFileSync(path.join(dataRoot, '__password'), 'guard-test-password')

        const reservation = net.createServer()
        await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve))
        const port = (reservation.address() as net.AddressInfo).port
        await new Promise<void>(resolve => reservation.close(() => resolve()))

        const child = spawn(process.execPath, [path.join(process.cwd(), 'server/node/server.cjs')], {
            cwd: root,
            env: { ...process.env, RISUBARD_DATA_ROOT: dataRoot, PORT: String(port), OPEN_BROWSER: '0' },
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        let logs = ''
        child.stdout.on('data', value => { logs += value })
        child.stderr.on('data', value => { logs += value })
        const base = `http://127.0.0.1:${port}`

        try {
            for (let attempt = 0; attempt < 100; attempt++) {
                if (child.exitCode !== null) throw new Error(logs)
                try { if ((await fetch(`${base}/api/test_auth`)).ok) break } catch {}
                await new Promise(resolve => setTimeout(resolve, 100))
            }
            const login = await fetch(`${base}/api/login`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ password: 'guard-test-password' }),
            })
            expect(login.ok, logs).toBe(true)
            const { token } = await login.json()
            const auth = { 'risu-auth': token, 'x-session-id': 'guard-session', 'x-user-active': '1' }

            // 1. Fresh server: /api/read returns Cache-Control: no-store and x-storage-missing: 1
            const emptyRead = await fetch(`${base}/api/read`, { headers: { ...auth, 'file-path': DB_HEX_KEY } })
            expect(emptyRead.status).toBe(200)
            expect(emptyRead.headers.get('cache-control')).toBe('no-store')
            expect(emptyRead.headers.get('x-storage-missing')).toBe('1')
            expect((await emptyRead.arrayBuffer()).byteLength).toBe(0)

            // 2. Fresh server accepts x-create-only initial empty {} write
            const initialCreate = await fetch(`${base}/api/write`, {
                method: 'POST',
                headers: { ...auth, 'content-type': 'application/octet-stream', 'file-path': DB_HEX_KEY, 'x-create-only': '1' },
                body: encodeRisuSaveLegacyBuffer({}),
            })
            expect(initialCreate.status, await initialCreate.clone().text()).toBe(200)

            // 3. Populate real saved data (2 characters with chats + presets/modules)
            const populatedDb = {
                language: 'ko',
                botPresets: [{ id: 'preset-1', name: 'Main' }],
                modules: [{ id: 'mod-1', name: 'Mod' }],
                personas: [],
                loreBook: [],
                characters: [makeChar('alice', 2), makeChar('bob', 2)],
            }
            const populateWrite = await fetch(`${base}/api/write`, {
                method: 'POST',
                headers: { ...auth, 'content-type': 'application/octet-stream', 'file-path': DB_HEX_KEY },
                body: encodeRisuSaveLegacyBuffer(populatedDb),
            })
            expect(populateWrite.status, await populateWrite.clone().text()).toBe(200)

            // Read back: Cache-Control: no-store and no x-storage-missing header
            const populatedRead = await fetch(`${base}/api/read`, { headers: { ...auth, 'file-path': DB_HEX_KEY } })
            expect(populatedRead.status).toBe(200)
            expect(populatedRead.headers.get('cache-control')).toBe('no-store')
            expect(populatedRead.headers.get('x-storage-missing')).toBeNull()
            const loadedStripped = await decodeRisuSave(Buffer.from(await populatedRead.arrayBuffer()))
            expect(loadedStripped.characters).toHaveLength(2)

            // 4. x-create-only on populated server is rejected with 409 DATABASE_ALREADY_EXISTS
            const dupCreate = await fetch(`${base}/api/write`, {
                method: 'POST',
                headers: { ...auth, 'content-type': 'application/octet-stream', 'file-path': DB_HEX_KEY, 'x-create-only': '1' },
                body: encodeRisuSaveLegacyBuffer({}),
            })
            expect(dupCreate.status).toBe(409)
            expect(await dupCreate.json()).toMatchObject({ code: 'DATABASE_ALREADY_EXISTS', databaseAlreadyExists: true })

            // 5. Bare empty {} full-write without ETag is rejected with 409 EMPTY_DATABASE_REJECTED
            const bareEmptyWrite = await fetch(`${base}/api/write`, {
                method: 'POST',
                headers: { ...auth, 'content-type': 'application/octet-stream', 'file-path': DB_HEX_KEY },
                body: encodeRisuSaveLegacyBuffer({}),
            })
            expect(bareEmptyWrite.status).toBe(409)
            expect(await bareEmptyWrite.json()).toMatchObject({ code: 'EMPTY_DATABASE_REJECTED', emptyDatabaseRejected: true })

            // Verify existing canonical data on disk is completely untouched
            const repoAfterBlocks = createUserDataRepository({ dataRoot }).exportLegacyDatabase()
            expect(repoAfterBlocks.characters.map((c: any) => c.chaId)).toEqual(['alice', 'bob'])

            // 6. Destructive /api/patch wiping all characters is paused for confirmation and does NOT mutate cache or disk
            const wipePatchBody = JSON.stringify({
                expectedHash: calculateHash(loadedStripped).toString(16),
                patch: [{ op: 'replace', path: '/characters', value: [] }],
            })
            const blockedPatch = await fetch(`${base}/api/patch`, {
                method: 'POST',
                headers: { ...auth, 'content-type': 'application/json', 'file-path': DB_HEX_KEY },
                body: wipePatchBody,
            })
            expect(blockedPatch.status).toBe(409)
            const blockedPatchJson = await blockedPatch.json()
            expect(blockedPatchJson).toMatchObject({
                code: 'DESTRUCTIVE_WRITE_CONFIRMATION_REQUIRED',
                destructiveWriteConfirmation: true,
                destructiveChange: {
                    before: { characterCount: 2, chatCount: 4 },
                    after: { characterCount: 0, chatCount: 0 },
                },
            })
            expect(typeof blockedPatchJson.confirmationToken).toBe('string')

            // Disk and cached read still have both characters
            const readAfterBlockedPatch = await fetch(`${base}/api/read`, { headers: { ...auth, 'file-path': DB_HEX_KEY } })
            const afterBlockedDb = await decodeRisuSave(Buffer.from(await readAfterBlockedPatch.arrayBuffer()))
            expect(afterBlockedDb.characters).toHaveLength(2)

            // 7. Destructive /api/write wiping all characters requires confirmation, then succeeds once confirmed
            const wipeFullPayload = encodeRisuSaveLegacyBuffer({ ...populatedDb, characters: [] })
            const blockedWrite = await fetch(`${base}/api/write`, {
                method: 'POST',
                headers: { ...auth, 'content-type': 'application/octet-stream', 'file-path': DB_HEX_KEY },
                body: wipeFullPayload,
            })
            expect(blockedWrite.status).toBe(409)
            const blockedWriteJson = await blockedWrite.json()
            expect(blockedWriteJson.code).toBe('DESTRUCTIVE_WRITE_CONFIRMATION_REQUIRED')

            // Bogus token still rejected
            const wrongTokenWrite = await fetch(`${base}/api/write`, {
                method: 'POST',
                headers: {
                    ...auth,
                    'content-type': 'application/octet-stream',
                    'file-path': DB_HEX_KEY,
                    'x-confirm-destructive-write': 'wrong-token',
                },
                body: wipeFullPayload,
            })
            expect(wrongTokenWrite.status).toBe(409)

            // Valid single-use confirmation token succeeds
            const confirmedWrite = await fetch(`${base}/api/write`, {
                method: 'POST',
                headers: {
                    ...auth,
                    'content-type': 'application/octet-stream',
                    'file-path': DB_HEX_KEY,
                    'x-confirm-destructive-write': blockedWriteJson.confirmationToken,
                },
                body: wipeFullPayload,
            })
            expect(confirmedWrite.status, await confirmedWrite.clone().text()).toBe(200)
            expect(createUserDataRepository({ dataRoot }).exportLegacyDatabase().characters).toEqual([])
        } finally {
            child.kill()
            if (child.exitCode === null) await new Promise(resolve => child.once('exit', resolve))
            fs.rmSync(root, { recursive: true, force: true })
        }
    }, 25000)
})
