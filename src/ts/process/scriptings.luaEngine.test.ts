// @vitest-environment node
// scriptings.test.ts replaces wasmoon with a fake engine; tests here run the real Lua engine.

import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { beforeAll, expect, test, vi } from 'vitest'

vi.mock('../parser/chatVar.svelte', () => ({
  getChatVar: vi.fn(),
  getGlobalChatVar: vi.fn(),
  setChatVar: vi.fn(),
  setScriptGlobalChatVar: vi.fn(),
}))

vi.mock('../parser/parser.svelte', () => ({
  hasher: vi.fn(),
  risuChatParser: vi.fn(),
}))

vi.mock('../alert', () => ({
  alertConfirm: vi.fn(),
  alertError: vi.fn(),
  alertInput: vi.fn(),
  alertNormal: vi.fn(),
  alertSelect: vi.fn(),
}))

vi.mock('../globalApi.svelte', () => ({ fetchNative: vi.fn(), readImage: vi.fn() }))
vi.mock('../tokenizer', () => ({ tokenize: vi.fn() }))
vi.mock('../util', () => ({
  asBuffer: vi.fn(),
  getPersonaPrompt: vi.fn(),
  getUserIcon: vi.fn(),
  getUserName: vi.fn(),
}))

vi.mock('../storage/database.svelte', () => ({
  getCurrentCharacter: vi.fn(() => ({})),
  getCurrentChat: vi.fn(() => ({ message: [] })),
  getDatabase: vi.fn(() => ({ characters: [] })),
  setDatabase: vi.fn(),
}))

vi.mock('../stores.svelte', () => ({
  ReloadChatPointer: { update: vi.fn() },
  ReloadGUIPointer: { update: vi.fn() },
  selectedCharID: { subscribe: (run: (value: number) => void) => (run(0), () => undefined) },
}))

vi.mock('./modules', () => ({
  getModuleLorebooks: vi.fn(() => []),
  getModuleTriggers: vi.fn(() => []),
}))

vi.mock('./files/inlays', () => ({ getInlayAsset: vi.fn(), writeInlayImage: vi.fn() }))
vi.mock('./lorebook.svelte', () => ({ loadLoreBookV3Prompt: vi.fn() }))
vi.mock('./memory/hypamemory', () => ({ HypaProcesser: vi.fn() }))
vi.mock('./request/request', () => ({ requestChatData: vi.fn(async () => ({ type: 'success', result: 'ok' })) }))
vi.mock('./stableDiff', () => ({ generateAIImage: vi.fn() }))

let runScripted: typeof import('./scriptings').runScripted
let luaScriptMayHaveHandler: typeof import('./scriptings').luaScriptMayHaveHandler
let luaScriptMayHaveListenEdit: typeof import('./scriptings').luaScriptMayHaveListenEdit
let databaseHasLuaTriggers: typeof import('./scriptings').databaseHasLuaTriggers

beforeAll(async () => {
  const jsonLua = await readFile(resolve(process.cwd(), 'public/lua/json.lua'), 'utf8')
  vi.stubGlobal('fetch', vi.fn(async () => new Response(jsonLua, { status: 200 })))
  const scriptings = await import('./scriptings')
  runScripted = scriptings.runScripted
  luaScriptMayHaveHandler = scriptings.luaScriptMayHaveHandler
  luaScriptMayHaveListenEdit = scriptings.luaScriptMayHaveListenEdit
  databaseHasLuaTriggers = scriptings.databaseHasLuaTriggers
})

test('passes API results to Lua as plain tables without JS constructors', async () => {
  const result = await runScripted(
    `
      onStart = async(function(id)
        local response = simpleLLM(id, "prompt"):await()
        return { type = type(response), hasConstructor = response.constructor ~= nil }
      end)
    `,
    {
      char: { type: 'character' } as never,
      chat: { message: [] } as never,
      lowLevelAccess: true,
      mode: 'start',
    }
  )

  expect(result.res).toEqual({ type: 'table', hasConstructor: false })
})

test('hasListenEdit skips JSON roundtrip when mode has no listener and runs when registered', async () => {
  const outputOnly = await runScripted(
    `
      listenEdit('editOutput', function(id, data)
        return data .. '!'
      end)
    `,
    {
      char: { type: 'character' } as never,
      chat: { message: [] } as never,
      mode: 'editDisplay',
      engineKey: 'editDisplay:test:output-only',
      data: 'untouched',
    }
  )
  expect(outputOnly.res).toBe('untouched')

  const displayEdited = await runScripted(
    `
      listenEdit('editDisplay', function(id, data)
        return '[' .. data .. ']'
      end)
    `,
    {
      char: { type: 'character' } as never,
      chat: { message: [] } as never,
      mode: 'editDisplay',
      engineKey: 'editDisplay:test:with-display',
      data: 'hello',
    }
  )
  expect(displayEdited.res).toBe('[hello]')

  // Direct string fast path preserves quotes, backslashes, newlines, and non-ASCII text
  const tricky = 'line1 "quoted" \\\\ \n 포트로열 교역품 ⚓'
  const trickyRes = await runScripted(
    `
      listenEdit('editDisplay', function(id, data, meta)
        return data .. ' #' .. tostring(meta.index)
      end)
    `,
    {
      char: { type: 'character' } as never,
      chat: { message: [] } as never,
      mode: 'editDisplay',
      engineKey: 'editDisplay:test:string-direct',
      data: tricky,
      meta: { index: 7 },
    }
  )
  expect(trickyRes.res).toBe(`${tricky} #7`)

  // Returning nil from string listener falls back cleanly (null -> caller keeps original)
  const nilRes = await runScripted(
    `
      listenEdit('editDisplay', function(id, data)
        return nil
      end)
    `,
    {
      char: { type: 'character' } as never,
      chat: { message: [] } as never,
      mode: 'editDisplay',
      engineKey: 'editDisplay:test:string-nil',
      data: 'keep-me',
    }
  )
  expect(nilRes.res).toBeNull()
})

test('records observed Lua handlers and listenEdit modes so dynamic globals do not spawn redundant VMs', async () => {
  const code = `
    local helper = _G
    listenEdit('editDisplay', function(id, data)
      return data .. ':ok'
    end)
  `
  // Before running, _G causes conservative true
  expect(luaScriptMayHaveHandler(code, 'display')).toBe(true)
  expect(luaScriptMayHaveHandler(code, 'onButtonClick')).toBe(true)

  const res = await runScripted(code, {
    char: { type: 'character' } as never,
    chat: { message: [] } as never,
    mode: 'editDisplay',
    engineKey: 'editDisplay:test:observed-caps',
    data: 'msg',
  })
  expect(res.res).toBe('msg:ok')

  // After running once, exact capabilities are observed
  expect(luaScriptMayHaveHandler(code, 'display')).toBe(false)
  expect(luaScriptMayHaveHandler(code, 'onButtonClick')).toBe(false)
  expect(luaScriptMayHaveListenEdit(code, 'editDisplay')).toBe(true)
  expect(luaScriptMayHaveListenEdit(code, 'editOutput')).toBe(false)
})

test('databaseHasLuaTriggers detects triggerlua across characters, modules, and persona embedded modules', () => {
  expect(databaseHasLuaTriggers({ characters: [], modules: [], personas: [] })).toBe(false)
  expect(databaseHasLuaTriggers({
    characters: [{
      type: 'character',
      triggerscript: [{ effect: [{ type: 'triggerlua', code: 'return 1' }] }],
    } as never],
    modules: [],
    personas: [],
  })).toBe(true)
  expect(databaseHasLuaTriggers({
    characters: [],
    modules: [{ trigger: [{ effect: [{ type: 'triggerlua', code: '' }] }] } as never],
    personas: [],
  })).toBe(true)
  expect(databaseHasLuaTriggers({
    characters: [],
    modules: [],
    personas: [{ embeddedModule: { trigger: [{ effect: [{ type: 'triggerlua', code: '' }] }] } } as never],
  })).toBe(true)
})
