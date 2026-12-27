import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { afterEach, describe, expect, test } from 'vitest'

const { createFileKv } = require('./file-kv.cjs')

const tempDirs: string[] = []
function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'risubard-async-asset-'))
    tempDirs.push(dir)
    return dir
}

function sha256(buf: Buffer): string {
    return crypto.createHash('sha256').update(buf).digest('hex')
}

afterEach(() => {
    while (tempDirs.length) {
        const dir = tempDirs.pop()!
        fs.rmSync(dir, { recursive: true, force: true })
    }
})

describe('P0-2: async server asset reads (kvGetAsync / characterAssets.readAsync / assetStore.readAsync)', () => {
    test('reads 30 concurrent assets in parallel and deduplicates in-flight reads for the same key', async () => {
        const dir = makeTempDir()
        const kv = createFileKv({ dataRoot: dir })
        const payloads = new Map<string, Buffer>()
        const keys: string[] = []

        for (let i = 0; i < 30; i++) {
            const data = crypto.randomBytes(64 * 1024)
            const key = `assets/${sha256(data)}.webp`
            kv.kvSet(key, data)
            payloads.set(key, data)
            keys.push(key)
        }

        // Concurrent parallel reads
        const t0 = performance.now()
        const results = await Promise.all(keys.map((k) => kv.kvGetAsync(k)))
        const coldParallelMs = performance.now() - t0
        for (let i = 0; i < keys.length; i++) {
            expect(results[i]).toEqual(payloads.get(keys[i]))
        }

        // In-flight deduplication for the exact same key
        const dupKey = keys[0]
        const p1 = kv.kvGetAsync(dupKey)
        const p2 = kv.kvGetAsync(dupKey)
        expect(p1).toBe(p2)
        const [r1, r2] = await Promise.all([p1, p2])
        expect(r1).toEqual(payloads.get(dupKey))
        expect(r2).toEqual(payloads.get(dupKey))

        // Age files past RACY_STAMP_MS so session stamp cache activates on warm reads
        const oldTime = new Date(Date.now() - 10_000)
        for (const key of keys) {
            const digest = key.slice('assets/'.length, 'assets/'.length + 64)
            const filePath = path.join(dir, 'asset-store', digest.slice(0, 2), `${digest}.webp`)
            fs.utimesSync(filePath, oldTime, oldTime)
        }
        // First read after utimes stamps them; second read hits trusted stamp cache
        await Promise.all(keys.map((k) => kv.kvGetAsync(k)))
        const t1 = performance.now()
        const warmResults = await Promise.all(keys.map((k) => kv.kvGetAsync(k)))
        const warmParallelMs = performance.now() - t1
        expect(warmResults[0]).toEqual(payloads.get(keys[0]))
        expect(coldParallelMs).toBeGreaterThanOrEqual(0)
        expect(warmParallelMs).toBeGreaterThanOrEqual(0)
    })

    test('rejects tampered asset-store file and tampered kv/objects file in async path', async () => {
        const dir = makeTempDir()
        const kv = createFileKv({ dataRoot: dir })

        // 1. Asset-store entry
        const storeBytes = Buffer.from('valid-store-image-bytes')
        const storeHash = sha256(storeBytes)
        const storeKey = `assets/${storeHash}.webp`
        kv.kvSet(storeKey, storeBytes)
        expect(await kv.kvGetAsync(storeKey)).toEqual(storeBytes)

        const storeFile = path.join(dir, 'asset-store', storeHash.slice(0, 2), `${storeHash}.webp`)
        const oldTime = new Date(Date.now() - 10_000)
        fs.utimesSync(storeFile, oldTime, oldTime)
        // Stamp it
        expect(await kv.kvGetAsync(storeKey)).toEqual(storeBytes)
        // Tamper file content (changes mtime/content -> stamp invalidated -> checksum mismatch)
        fs.writeFileSync(storeFile, Buffer.from('corrupted-store-bytes!!'))
        await expect(kv.kvGetAsync(storeKey)).rejects.toThrow(/checksum mismatch/i)

        // 2. Manifest kv/objects entry (non-content-addressed asset key)
        const objBytes = Buffer.from('valid-manifest-asset-bytes')
        const objHash = sha256(objBytes)
        const objKey = 'assets/custom-name.png'
        kv.kvSet(objKey, objBytes)
        expect(await kv.kvGetAsync(objKey)).toEqual(objBytes)

        const objFile = path.join(dir, 'kv', 'objects', objHash)
        fs.writeFileSync(objFile, Buffer.from('corrupted-manifest-bytes!!'))
        await expect(kv.kvGetAsync(objKey)).rejects.toMatchObject({ code: 'KV_CHECKSUM_MISMATCH' })
    })

    test('characterAssets.readAsync rejects tampered replica and falls back to intact KV original', async () => {
        const dir = makeTempDir()
        const kv = createFileKv({ dataRoot: dir })

        const imgBytes = Buffer.from('original-character-portrait-png')
        const key = 'assets/char-portrait.png'
        kv.kvSet(key, imgBytes)
        fs.mkdirSync(path.join(dir, 'characters', 'hero-1'), { recursive: true })
        fs.writeFileSync(path.join(dir, 'characters', 'hero-1', 'metadata.json'), '{}')

        const db = {
            characters: [{
                chaId: 'hero-1',
                name: 'Hero',
                image: key,
                additionalAssets: [],
                emotionImages: [],
            }],
        }
        kv.characterAssets.migrate(db, 'hero-1', kv.kvGet)

        // Verified async read serves from replica
        const beforeDiag = kv.characterAssets.diagnostics()
        expect(await kv.kvGetAsync(key)).toEqual(imgBytes)
        const afterValidDiag = kv.characterAssets.diagnostics()
        expect(afterValidDiag.reads).toBe(beforeDiag.reads + 1)
        expect(afterValidDiag.verified).toBe(beforeDiag.verified + 1)

        // Find replica file and tamper it (same byte length so size check passes and hash rejects it)
        const charDir = path.join(dir, 'characters')
        const subdirs = fs.readdirSync(charDir)
        const assetsDir = path.join(charDir, subdirs[0], 'assets')
        const files = fs.readdirSync(assetsDir)
        expect(files.length).toBeGreaterThan(0)
        const replicaPath = path.join(assetsDir, files[0])
        fs.writeFileSync(replicaPath, Buffer.from('TAMPERED-character-portrait-png'))

        // kvGetAsync rejects tampered replica and falls back cleanly to original KV bytes
        const fallbackBytes = await kv.kvGetAsync(key)
        expect(fallbackBytes).toEqual(imgBytes)
        const afterTamperDiag = kv.characterAssets.diagnostics()
        expect(afterTamperDiag.rejected).toBeGreaterThanOrEqual(1)
        expect(afterTamperDiag.fallbacks).toBeGreaterThanOrEqual(1)
    })

    test('rejects symlinked replica and falls back to KV original (when symlinks are permitted)', async () => {
        const dir = makeTempDir()
        const kv = createFileKv({ dataRoot: dir })
        const imgBytes = Buffer.from('symlink-test-image-bytes')
        const key = 'assets/symlink-test.png'
        kv.kvSet(key, imgBytes)
        fs.mkdirSync(path.join(dir, 'characters', 'sym-1'), { recursive: true })
        fs.writeFileSync(path.join(dir, 'characters', 'sym-1', 'metadata.json'), '{}')

        const db = {
            characters: [{
                chaId: 'sym-1',
                name: 'Sym',
                image: key,
                additionalAssets: [],
                emotionImages: [],
            }],
        }
        kv.characterAssets.migrate(db, 'sym-1', kv.kvGet)

        const charDir = path.join(dir, 'characters')
        const subdirs = fs.readdirSync(charDir)
        const assetsDir = path.join(charDir, subdirs[0], 'assets')
        const files = fs.readdirSync(assetsDir)
        const replicaPath = path.join(assetsDir, files[0])
        const outsideTarget = path.join(dir, 'outside-copy.png')
        fs.writeFileSync(outsideTarget, imgBytes)
        fs.unlinkSync(replicaPath)

        let symlinkCreated = false
        try {
            fs.symlinkSync(outsideTarget, replicaPath)
            symlinkCreated = true
        } catch (err: any) {
            if (err?.code === 'EPERM' || err?.code === 'EACCES') {
                // Windows non-elevated environment without Developer Mode cannot create file symlinks
                return
            }
            throw err
        }

        if (symlinkCreated) {
            const beforeFallbacks = kv.characterAssets.diagnostics().fallbacks
            const bytes = await kv.kvGetAsync(key)
            expect(bytes).toEqual(imgBytes)
            expect(kv.characterAssets.diagnostics().fallbacks).toBe(beforeFallbacks + 1)
        }
    })

    test('kvGetUpdatedAt ETag fast-path matches updated key and clears on delete', async () => {
        const dir = makeTempDir()
        const kv = createFileKv({ dataRoot: dir })
        const data = Buffer.from('etag-asset-bytes')
        const key = `assets/${sha256(data)}.webp`
        kv.kvSet(key, data)

        const updatedAt = kv.kvGetUpdatedAt(key)
        expect(typeof updatedAt).toBe('number')
        expect(await kv.kvGetAsync(key)).toEqual(data)

        kv.kvDel(key)
        expect(kv.kvGetUpdatedAt(key)).toBeNull()
        expect(await kv.kvGetAsync(key)).toBeNull()
    })
})
