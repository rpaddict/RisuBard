import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { createFileKv } = require('./file-kv.cjs')
const { createUserDataRepository } = require('./user-data-repository.cjs')
const { encodeRisuSaveLegacyBuffer } = require('./utils.cjs')

const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })))

describe('database.bin compatibility cache recovery', () => {
    it('rebuilds a deleted cache from canonical entity files', () => {
        const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'risubard-cache-recovery-'))
        roots.push(dataRoot)
        createUserDataRepository({ dataRoot }).importLegacyDatabase({
            language: 'ko', botPresets: [], modules: [], personas: [], loreBook: [],
            characters: [{ chaId: 'character-1', name: 'Canonical', chats: [] }],
        }, { mode: 'replace' })

        const script = [
            "const db = require('./server/node/db.cjs')",
            "const value = db.kvGet('database/database.bin')",
            "if (!value || !db.kvGet('database/database.bin')) process.exit(2)",
            "process.stdout.write(String(value.length))",
        ].join(';')
        const output = execFileSync(process.execPath, ['-e', script], {
            cwd: path.resolve(__dirname, '../..'),
            env: { ...process.env, RISUBARD_DATA_ROOT: dataRoot },
            encoding: 'utf8',
        })
        expect(Number(output)).toBeGreaterThan(0)
    })

    it('rebuilds a corrupted database.bin object on startup when canonical files exist', () => {
        const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'risubard-cache-corrupt-'))
        roots.push(dataRoot)
        const database = {
            language: 'ko', botPresets: [], modules: [], personas: [], loreBook: [],
            characters: [{ chaId: 'character-1', name: 'CanonicalRecovered', chats: [] }],
        }
        createUserDataRepository({ dataRoot }).importLegacyDatabase(database, { mode: 'replace' })
        const store = createFileKv({ dataRoot })
        store.kvSet('database/database.bin', encodeRisuSaveLegacyBuffer(database))
        const manifest = JSON.parse(fs.readFileSync(path.join(dataRoot, 'kv', 'manifest.json'), 'utf8'))
        const objectHash = manifest.entries['database/database.bin'].object
        fs.writeFileSync(path.join(dataRoot, 'kv', 'objects', objectHash), Buffer.from('corrupted-bytes'))
        // Even if a stale legacy risuai.db file exists, canonical data must win without crashing.
        fs.writeFileSync(path.join(dataRoot, 'risuai.db'), 'stale-sqlite-placeholder')

        const script = [
            "const db = require('./server/node/db.cjs')",
            "const { decodeRisuSave } = require('./server/node/utils.cjs')",
            "const value = db.kvGet('database/database.bin')",
            "if (!value) process.exit(2)",
            "decodeRisuSave(value).then(decoded => process.stdout.write(decoded.characters[0].name))",
        ].join(';')
        const output = execFileSync(process.execPath, ['-e', script], {
            cwd: path.resolve(__dirname, '../..'),
            env: { ...process.env, RISUBARD_DATA_ROOT: dataRoot },
            encoding: 'utf8',
        })
        expect(output).toBe('CanonicalRecovered')
        // Verify the repaired object itself passes checksum verification on a subsequent read.
        expect(createFileKv({ dataRoot }).kvGet('database/database.bin')).not.toBeNull()
    })

    it('still fails on checksum mismatch when no canonical data exists', () => {
        const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'risubard-cache-no-canonical-'))
        roots.push(dataRoot)
        const store = createFileKv({ dataRoot })
        store.kvSet('database/database.bin', Buffer.from('only-legacy-copy'))
        const manifest = JSON.parse(fs.readFileSync(path.join(dataRoot, 'kv', 'manifest.json'), 'utf8'))
        const objectHash = manifest.entries['database/database.bin'].object
        fs.writeFileSync(path.join(dataRoot, 'kv', 'objects', objectHash), Buffer.from('corrupted-bytes'))

        const script = [
            "const db = require('./server/node/db.cjs')",
            "db.kvGet('database/database.bin')",
        ].join(';')
        expect(() => execFileSync(process.execPath, ['-e', script], {
            cwd: path.resolve(__dirname, '../..'),
            env: { ...process.env, RISUBARD_DATA_ROOT: dataRoot },
            encoding: 'utf8',
            stdio: 'pipe',
        })).toThrow(/Content object checksum mismatch for database\/database\.bin/)
    })
})
