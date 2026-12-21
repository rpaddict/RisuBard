import { expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const { createUserDataRepository } = require('./user-data-repository.cjs')
const { createExternalChangeReview, diffLore } = require('./external-change-review.cjs')

function setup() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bard-external-review-'))
    const repository = createUserDataRepository({ dataRoot: root })
    const db = {
        characters: [{
            chaId: 'one', name: 'One', type: 'character', desc: 'old line\nsecond',
            globalLore: [
                { id: 'a', comment: 'Alpha', key: 'alpha', content: 'alpha body', mode: 'normal' },
                { id: 'b', comment: 'Beta', key: 'beta', content: 'beta body', mode: 'normal' },
            ],
            chats: [{ id: 'chat-1', name: 'Chat 1', message: [], localLore: [] }],
        }, {
            chaId: 'two', name: 'Two', type: 'character', desc: 'untouched', globalLore: [], chats: [],
        }],
        loreBook: [{ id: 'book', name: 'Book', data: [{ id: 'x', comment: 'X', content: 'x body' }] }],
    }
    repository.importLegacyDatabase(db, { mode: 'sync' })
    const review = createExternalChangeReview({ repository, dataRoot: root })
    const metadataFile = path.join(root, repository.characterDirectoryPath('one'), 'metadata.json')
    const bookFile = path.join(root, repository.collectionItemPath('lorebooks', repository.loadSidebarIndex().collections.loreBook[0]))
    const app = JSON.parse(JSON.stringify(db))
    return { root, repository, review, db: app, metadataFile, bookFile }
}

test('unedited files produce no differences', () => {
    const { root, review, db } = setup()
    try {
        const result = review.inspect('r1', db)
        expect(result.changes).toEqual([])
        expect(result.errors).toEqual([])
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an edited character reports changed fields and lore without blessing the checksum', () => {
    const { root, review, db, metadataFile } = setup()
    try {
        const original = fs.readFileSync(`${metadataFile}.sha256`, 'utf8')
        const edited = JSON.parse(fs.readFileSync(metadataFile, 'utf8'))
        edited.desc = 'new line\nsecond'
        edited.globalLore = [
            { ...edited.globalLore[0], content: 'alpha changed' },
            { id: 'c', comment: 'Gamma', key: 'gamma', content: 'gamma body', mode: 'normal' },
        ]
        fs.writeFileSync(metadataFile, JSON.stringify(edited, null, 2))

        const result = review.inspect('r2', db)
        expect(result.changes).toHaveLength(1)
        const change = result.changes[0]
        expect(change).toMatchObject({ kind: 'character', id: 'one', name: 'One' })
        expect(change.fields.map((field: any) => field.field)).toEqual(['desc'])
        expect(change.fields[0]).toMatchObject({ before: 'old line\nsecond', after: 'new line\nsecond' })
        expect(change.lore.changed.map((entry: any) => entry.name)).toEqual(['Alpha'])
        expect(change.lore.added.map((entry: any) => entry.name)).toEqual(['Gamma'])
        expect(change.lore.removed.map((entry: any) => entry.name)).toEqual(['Beta'])
        // Inspection must not accept the external bytes.
        expect(fs.readFileSync(`${metadataFile}.sha256`, 'utf8')).toBe(original)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('accepting replaces only the edited entities and keeps chats', () => {
    const { root, review, db, metadataFile, bookFile } = setup()
    try {
        const edited = JSON.parse(fs.readFileSync(metadataFile, 'utf8'))
        edited.desc = 'from editor'
        fs.writeFileSync(metadataFile, JSON.stringify(edited))
        const book = JSON.parse(fs.readFileSync(bookFile, 'utf8'))
        book.name = 'Renamed book'
        fs.writeFileSync(bookFile, JSON.stringify(book))
        db.characters[1].desc = 'app-only edit'

        const result = review.inspect('r3', db)
        expect(result.changes.map((change: any) => change.kind)).toEqual(['character', 'lorebook'])
        const next = review.applyExternal(db, result)
        expect(next.characters[0].desc).toBe('from editor')
        expect(next.characters[0].chats).toEqual(db.characters[0].chats)
        expect(next.characters[1].desc).toBe('app-only edit')
        expect(next.loreBook[0].name).toBe('Renamed book')
        expect(db.characters[0].desc).toBe('old line\nsecond')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('invalid JSON is reported with its location and backed up when keeping the app version', () => {
    const { root, review, db, metadataFile } = setup()
    try {
        fs.writeFileSync(metadataFile, '{\n  "name": "One",\n  "desc": oops\n}')
        const result = review.inspect('r4', db)
        expect(result.changes).toEqual([])
        expect(result.errors).toHaveLength(1)
        expect(result.errors[0].error).toMatch(/^line \d+, column \d+: /)
        const backup = review.backup(result)
        const copied = path.join(root, backup, path.relative(root, metadataFile))
        expect(fs.readFileSync(copied, 'utf8')).toContain('oops')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('inspection is cached per revision', () => {
    const { root, review, db, metadataFile } = setup()
    try {
        const edited = JSON.parse(fs.readFileSync(metadataFile, 'utf8'))
        edited.desc = 'first edit'
        fs.writeFileSync(metadataFile, JSON.stringify(edited))
        const first = review.inspect('same', db)
        edited.desc = 'second edit'
        fs.writeFileSync(metadataFile, JSON.stringify(edited))
        expect(review.inspect('same', db)).toBe(first)
        expect(review.inspect('next', db).changes[0].fields[0].after).toBe('second edit')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('lore entries without ids are matched by name and position', () => {
    const result = diffLore([{ comment: 'A', content: '1' }], [{ comment: 'A', content: '2' }])
    expect(result.changed.map((entry: any) => entry.name)).toEqual(['A'])
    expect(result.added).toEqual([])
    expect(result.removed).toEqual([])
})

test('acknowledging reviewed files lets the decided version replace them', () => {
    const { root, review, db, metadataFile } = setup()
    try {
        const edited = JSON.parse(fs.readFileSync(metadataFile, 'utf8'))
        edited.desc = 'unseen edit'
        fs.writeFileSync(metadataFile, JSON.stringify(edited))
        const result = review.inspect('r5', db)
        review.acknowledge(result)
        const crypto = require('node:crypto')
        const digest = crypto.createHash('sha256').update(fs.readFileSync(metadataFile)).digest('hex')
        expect(fs.readFileSync(`${metadataFile}.sha256`, 'utf8').trim()).toBe(digest)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('every changed file is reviewed, with credentials masked', () => {
    const { root, repository, review, db } = setup()
    try {
        const settingsFile = path.join(root, 'settings/app.json')
        const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
        fs.writeFileSync(settingsFile, JSON.stringify({ ...settings, customCSS: 'body {}' }))
        fs.mkdirSync(path.join(root, 'secrets'), { recursive: true })
        fs.writeFileSync(path.join(root, 'secrets/credentials.json'), JSON.stringify({ openAIKey: 'sk-new' }))
        const chatDirectory = path.posix.join(repository.characterDirectoryPath('one').split(path.sep).join('/'), 'chats/chat-1')
        const result = review.inspect('r6', db, [
            { path: 'secrets/credentials.json', status: 'added' },
            { path: 'settings/app.json', status: 'changed' },
            { path: `${chatDirectory}/messages.jsonl`, status: 'changed' },
            { path: `${chatDirectory}/metadata.json`, status: 'changed' },
            { path: 'presets/new.json', status: 'removed' },
        ])
        expect(result.errors).toEqual([])
        expect(result.changes.map((change: any) => change.kind)).toEqual(['secrets', 'settings', 'chat', 'preset'])
        expect(result.changes[0].fields).toEqual([{ field: 'openAIKey', before: '', after: '••••••' }])
        expect(JSON.stringify(result.changes)).not.toContain('sk-new')
        expect(result.changes[1].fields.map((field: any) => field.field)).toEqual(['customCSS'])
        expect(result.reload).toBe(true)
        const backup = review.backup(result)
        expect(fs.readFileSync(path.join(root, backup, 'settings/app.json'), 'utf8')).toContain('body {}')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a checksum-consistent character rewrite listed as changed is still compared', () => {
    const { root, review, db, metadataFile } = setup()
    try {
        const edited = JSON.parse(fs.readFileSync(metadataFile, 'utf8'))
        edited.desc = 'tool edit'
        const bytes = JSON.stringify(edited)
        fs.writeFileSync(metadataFile, bytes)
        fs.writeFileSync(`${metadataFile}.sha256`, require('node:crypto').createHash('sha256').update(bytes).digest('hex'))
        const relative = path.relative(root, metadataFile).split(path.sep).join('/')
        const result = review.inspect('r7', db, [{ path: relative, status: 'changed' }])
        expect(result.changes.map((change: any) => change.kind)).toEqual(['character'])
        expect(result.reload).toBe(false)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an edited module lorebook is applied in place without a reload', () => {
    const { root, repository, review, db } = setup()
    try {
        const module = { id: 'mod-1', name: 'World', description: 'd', lorebook: [{ id: 'm1', comment: 'Town', key: 'town', content: 'old town', mode: 'normal' }] }
        repository.importLegacyDatabase({ ...db, modules: [module] }, { mode: 'sync' })
        const app = { ...db, modules: [JSON.parse(JSON.stringify(module))] }
        const moduleFile = path.join(root, repository.collectionItemPath('modules', repository.loadSidebarIndex().collections.modules[0]))
        const edited = JSON.parse(fs.readFileSync(moduleFile, 'utf8'))
        edited.lorebook[0].content = 'new town'
        fs.writeFileSync(moduleFile, JSON.stringify(edited))
        const relative = path.relative(root, moduleFile).split(path.sep).join('/')

        const result = review.inspect('m1', app, [{ path: relative, status: 'changed' }])
        expect(result.errors).toEqual([])
        expect(result.changes).toHaveLength(1)
        expect(result.changes[0]).toMatchObject({ kind: 'module', name: 'World', fields: [] })
        expect(result.changes[0].lore.changed.map((entry: any) => entry.name)).toEqual(['Town'])
        expect(result.reload).toBe(false)
        const next = review.applyExternal(app, result)
        expect(next.modules[0].lorebook[0].content).toBe('new town')
        expect(app.modules[0].lorebook[0].content).toBe('old town')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('newly added personas and modules are applied in place without a reload', () => {
    const { root, repository, review, db } = setup()
    try {
        const existingPersona = { id: 'p-1', name: 'Main', icon: 'main.png', personaPrompt: 'main prompt', note: 'main note' }
        const baseDb = {
            ...db,
            modules: [],
            personas: [existingPersona],
            selectedPersona: 0,
            username: 'Main',
            userIcon: 'main.png',
            personaPrompt: 'main prompt',
            userNote: 'main note',
        }
        repository.importLegacyDatabase(baseDb, { mode: 'sync' })
        const app = JSON.parse(JSON.stringify(baseDb))

        fs.mkdirSync(path.join(root, 'modules'), { recursive: true })
        fs.mkdirSync(path.join(root, 'personas'), { recursive: true })
        fs.writeFileSync(path.join(root, 'modules/mod-new.json'), JSON.stringify({ id: 'mod-new', name: 'Added Module', description: '', lorebook: [] }))
        fs.writeFileSync(path.join(root, 'personas/p-new.json'), JSON.stringify({ name: 'Added Persona', icon: '', personaPrompt: 'hello', note: '' }))

        const result = review.inspect('add-1', app, [
            { path: 'modules/mod-new.json', status: 'added' },
            { path: 'personas/p-new.json', status: 'added' },
        ])
        expect(result.errors).toEqual([])
        expect(result.reload).toBe(false)
        expect(result.changes.map((c: any) => ({ kind: c.kind, status: c.status, name: c.name }))).toEqual([
            { kind: 'module', status: 'added', name: 'Added Module' },
            { kind: 'persona', status: 'added', name: 'Added Persona' },
        ])

        const next = review.applyExternal(app, result)
        expect(next.modules).toHaveLength(1)
        expect(next.modules[0]).toMatchObject({ id: 'mod-new', name: 'Added Module' })
        expect(next.personas).toHaveLength(2)
        expect(next.personas[1]).toMatchObject({ id: 'p-new', name: 'Added Persona', personaPrompt: 'hello' })
        expect(next.selectedPersona).toBe(0)
        expect(next.username).toBe('Main')
        expect(next.personaPrompt).toBe('main prompt')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('editing or deleting personas keeps selectedPersona and mirrored root fields in sync', () => {
    const { root, repository, review, db } = setup()
    try {
        const p1 = { id: 'p-1', name: 'First', icon: '1.png', personaPrompt: 'first prompt', note: 'n1' }
        const p2 = { id: 'p-2', name: 'Second', icon: '2.png', personaPrompt: 'second prompt', note: 'n2' }
        const baseDb = {
            ...db,
            personas: [p1, p2],
            selectedPersona: 1,
            username: 'Second',
            userIcon: '2.png',
            personaPrompt: 'second prompt',
            userNote: 'n2',
        }
        repository.importLegacyDatabase(baseDb, { mode: 'sync' })
        const app = JSON.parse(JSON.stringify(baseDb))

        // Delete the persona before the selected one and edit the selected persona at the same time.
        const p1Path = path.join(root, 'personas/p-1.json')
        const p2Path = path.join(root, 'personas/p-2.json')
        fs.rmSync(p1Path)
        fs.writeFileSync(p2Path, JSON.stringify({ ...p2, name: 'Second Edited', personaPrompt: 'updated prompt' }))

        const result = review.inspect('p-edit', app, [
            { path: 'personas/p-1.json', status: 'removed' },
            { path: 'personas/p-2.json', status: 'changed' },
        ])
        expect(result.errors).toEqual([])
        expect(result.reload).toBe(false)
        const next = review.applyExternal(app, result)
        expect(next.personas).toHaveLength(1)
        expect(next.personas[0].id).toBe('p-2')
        expect(next.selectedPersona).toBe(0)
        expect(next.username).toBe('Second Edited')
        expect(next.personaPrompt).toBe('updated prompt')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('added collection file whose id disagrees with its filename falls back to reload, and discardAdded cleans kept files', () => {
    const { root, repository, review, db } = setup()
    try {
        repository.importLegacyDatabase({ ...db, personas: [] }, { mode: 'sync' })
        const app = { ...db, personas: [] }
        fs.mkdirSync(path.join(root, 'personas'), { recursive: true })
        const badFile = path.join(root, 'personas/file-name.json')
        fs.writeFileSync(badFile, JSON.stringify({ id: 'other-id', name: 'Mismatch', personaPrompt: '' }))
        fs.writeFileSync(`${badFile}.sha256`, '0'.repeat(64))

        const result = review.inspect('mismatch', app, [{ path: 'personas/file-name.json', status: 'added' }])
        expect(result.reload).toBe(true)

        const backup = review.backup(result)
        expect(fs.existsSync(path.join(root, backup, 'personas/file-name.json'))).toBe(true)
        review.discardAdded(result)
        expect(fs.existsSync(badFile)).toBe(false)
        expect(fs.existsSync(`${badFile}.sha256`)).toBe(false)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
