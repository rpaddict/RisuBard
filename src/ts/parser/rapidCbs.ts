import {
    dropPanpkaRcbs,
    initPanpkaRcbs,
    rcbsChatParser,
    type RCBSArgs,
    type RCBSHost,
} from '@panpka/rapidcbs'
import { get } from 'svelte/store'
import { CurrentTriggerIdStore, selectedCharID } from '../stores.svelte'
import { appVer, getDatabase, type Chat, type Database, type character } from '../storage/database.svelte'
import { isNodeServer } from '../platform'
import { getChatVar, getGlobalChatVar, setChatVar } from './chatVar.svelte'
import { getPersonaPrompt, getUserName, type ChatContext } from '../util'
import { getModuleLorebooks, getModules } from '../process/modules'
import { getModelInfo } from '../model/modellist'
import { LLMFlags, LLMFormat } from '../model/types'
import type { CbsConditions } from './parser.svelte'

export type CbsEngineMode = 'js' | 'rapidcbs'
export type CbsCompatMode = 'compat' | 'panpka'
export type RapidCbsLoadStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface RapidCbsRenderInput extends RCBSArgs {
    chatID?: number
    chat?: Chat
    db?: Database
    chara?: string | character
    var?: { [key: string]: string }
    consistantChar?: boolean
    role?: string
    functions?: Map<string, { data: string, arg: string[] }>
    callStack?: number
    cbsConditions?: CbsConditions
    globalChatVariables?: Record<string, string>
}

export interface CbsTurnRecord {
    id: number
    timestamp: number
    engine: CbsEngineMode
    calls: number
    totalMs: number
    maxCallMs: number
    inputChars: number
    fallbacks: number
    promptCalls: number
    postCalls: number
}

export interface CbsEngineTotals {
    calls: number
    totalMs: number
    maxCallMs: number
    inputChars: number
    fallbacks: number
}

export interface CbsEngineTurnSummary {
    turns: number
    totalCalls: number
    totalMs: number
    avgMsPerTurn: number
    avgCallsPerTurn: number
    avgMsPer1kCalls: number
    maxCallMs: number
    totalInputChars: number
    fallbacks: number
}

export interface CbsBenchmarkSnapshot {
    engine: CbsEngineMode
    compat: CbsCompatMode
    status: RapidCbsLoadStatus
    lastError: string | null
    activeTurnEngine: CbsEngineMode | null
    turns: CbsTurnRecord[]
    totals: Record<CbsEngineMode, CbsEngineTotals>
    summary: Record<CbsEngineMode, CbsEngineTurnSummary>
}

const ENGINE_STORAGE_KEY = 'risubard.cbsEngine'
const COMPAT_STORAGE_KEY = 'risubard.cbsCompat'
const BENCH_STORAGE_KEY = 'risubard.cbsBench.v1'
const MAX_STORED_TURNS = 40
const POST_TURN_SETTLE_MS = 450

function createEmptyTotals(): CbsEngineTotals {
    return { calls: 0, totalMs: 0, maxCallMs: 0, inputChars: 0, fallbacks: 0 }
}

function readStorage(key: string): string | null {
    try {
        return globalThis.localStorage?.getItem(key) ?? null
    } catch {
        return null
    }
}

function writeStorage(key: string, value: string): void {
    try {
        globalThis.localStorage?.setItem(key, value)
    } catch {
        // Ignore storage errors in restricted contexts or SSR/Node tests.
    }
}

let engineMode: CbsEngineMode = readStorage(ENGINE_STORAGE_KEY) === 'rapidcbs' ? 'rapidcbs' : 'js'
let compatMode: CbsCompatMode = readStorage(COMPAT_STORAGE_KEY) === 'panpka' ? 'panpka' : 'compat'
let loadStatus: RapidCbsLoadStatus = 'idle'
let lastLoadError: string | null = null
let initPromise: Promise<boolean> | null = null
let rapidCbsBusy = false

let nextTurnId = 1
let turnRecords: CbsTurnRecord[] = []
let sessionTotals: Record<CbsEngineMode, CbsEngineTotals> = {
    js: createEmptyTotals(),
    rapidcbs: createEmptyTotals(),
}

interface ActiveTurnState {
    id: number
    timestamp: number
    engine: CbsEngineMode
    depth: number
    phase: 'prompt' | 'post'
    calls: number
    totalMs: number
    maxCallMs: number
    inputChars: number
    fallbacks: number
    promptCalls: number
    postCalls: number
    settleTimer: ReturnType<typeof setTimeout> | null
}

let activeTurn: ActiveTurnState | null = null
let persistTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

function loadPersistedBenchmark(): void {
    const raw = readStorage(BENCH_STORAGE_KEY)
    if (!raw) return
    try {
        const parsed = JSON.parse(raw) as {
            nextTurnId?: number
            turns?: CbsTurnRecord[]
            totals?: Partial<Record<CbsEngineMode, Partial<CbsEngineTotals>>>
        }
        if (Array.isArray(parsed.turns)) {
            turnRecords = parsed.turns
                .filter((item): item is CbsTurnRecord => (
                    Boolean(item)
                    && (item.engine === 'js' || item.engine === 'rapidcbs')
                    && typeof item.totalMs === 'number'
                    && typeof item.calls === 'number'
                ))
                .slice(-MAX_STORED_TURNS)
        }
        const maxId = turnRecords.reduce((acc, item) => Math.max(acc, item.id || 0), 0)
        nextTurnId = Math.max(maxId + 1, typeof parsed.nextTurnId === 'number' ? parsed.nextTurnId : 1)
        for (const mode of ['js', 'rapidcbs'] as const) {
            const saved = parsed.totals?.[mode]
            if (saved) {
                sessionTotals[mode] = {
                    calls: Number(saved.calls) || 0,
                    totalMs: Number(saved.totalMs) || 0,
                    maxCallMs: Number(saved.maxCallMs) || 0,
                    inputChars: Number(saved.inputChars) || 0,
                    fallbacks: Number(saved.fallbacks) || 0,
                }
            }
        }
    } catch {
        // Ignore malformed persisted benchmark data.
    }
}

loadPersistedBenchmark()

function schedulePersistAndNotify(): void {
    if (persistTimer) return
    persistTimer = setTimeout(() => {
        persistTimer = null
        persistBenchmarkNow()
        notifyListeners()
    }, 150)
}

function persistBenchmarkNow(): void {
    writeStorage(BENCH_STORAGE_KEY, JSON.stringify({
        nextTurnId,
        turns: turnRecords.slice(-MAX_STORED_TURNS),
        totals: sessionTotals,
    }))
}

function notifyListeners(): void {
    for (const listener of listeners) {
        try {
            listener()
        } catch {
            // Keep UI notification isolated.
        }
    }
}

export function subscribeCbsBenchmark(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

function resolveCharAndChat(args: RapidCbsRenderInput): {
    db: Database
    argChara: character | string | undefined
    selectedChar: character | undefined
    chat: Chat | undefined
    chatCtx: ChatContext | undefined
} {
    const db = args.db ?? getDatabase()
    const selectedFromStore = db?.characters?.[get(selectedCharID)]
    const argChara = args.chara
    const objectChara = argChara && typeof argChara !== 'string' ? argChara : undefined
    const selectedChar = objectChara ?? selectedFromStore
    const chat = args.chat ?? selectedChar?.chats?.[selectedChar.chatPage]
    const chatCtx: ChatContext | undefined = args.chat
        ? {
            character: objectChara ?? selectedFromStore,
            chat: args.chat,
        }
        : undefined
    return { db, argChara, selectedChar, chat, chatCtx }
}

function resolveAuthorNote(db: Database, chat: Chat | undefined): string {
    if (chat?.note) {
        return chat.note
    }
    const template = db?.promptTemplate
    if (template) {
        for (const item of template) {
            if (item.type === 'authornote' && item.defaultText) {
                return item.defaultText
            }
        }
    }
    return ''
}

function getDisplayAssets(char: character | undefined): string[] {
    if (!char?.prebuiltAssetCommand) {
        return []
    }
    const excludes = char.prebuiltAssetExclude ?? []
    return (char.additionalAssets ?? [])
        .filter((asset) => !excludes.includes(asset[1]))
        .map((asset) => asset[0])
}

const rapidCbsHost: RCBSHost<RapidCbsRenderInput> = {
    getText(key, args) {
        const { db, argChara, selectedChar, chat, chatCtx } = resolveCharAndChat(args)
        const storeChar = db?.characters?.[get(selectedCharID)]
        switch (key) {
            case 'userName':
                return args.consistantChar ? 'username' : getUserName(chatCtx)
            case 'persona':
                return getPersonaPrompt(chatCtx)
            case 'charName': {
                if (args.consistantChar) return 'botname'
                if (storeChar) return storeChar.nickname || storeChar.name
                if (argChara) {
                    return typeof argChara === 'string' ? argChara : (argChara.nickname || argChara.name)
                }
                return selectedChar?.nickname || selectedChar?.name
            }
            case 'charId':
                return selectedChar?.chaId
            case 'personality':
                return selectedChar?.personality
            case 'description':
                return selectedChar?.desc
            case 'scenario':
                return selectedChar?.scenario
            case 'exampleMsg':
                return selectedChar?.exampleMessage
            case 'chatId':
                return chat?.id ?? ''
            case 'authorNote':
                return resolveAuthorNote(db, chat)
            case 'currentRole':
                return args.cbsConditions?.chatRole
            case 'defaultRole':
                return args.role
            case 'greeting': {
                if (!selectedChar) return undefined
                if (!chat || chat.fmIndex === -1) return selectedChar.firstMessage
                return selectedChar.alternateGreetings?.[chat.fmIndex] ?? selectedChar.firstMessage
            }
            case 'greetingIndex':
                return chat ? String(chat.fmIndex) : undefined
            case 'mainPrompt':
                return db?.mainPrompt
            case 'jailbreak':
                return db?.jailbreak
            case 'globalNote':
                return db?.globalNote
            case 'triggerId':
                return get(CurrentTriggerIdStore) ?? undefined
            case 'version':
                return appVer
            case 'platform':
                return isNodeServer ? 'node' : 'web'
            case 'hostLanguage':
                return db?.language
            case 'browserLanguage':
                return typeof navigator !== 'undefined' ? navigator.language : ''
            case 'screenWidth':
                return typeof window !== 'undefined' ? String(window.innerWidth) : '0'
            case 'screenHeight':
                return typeof window !== 'undefined' ? String(window.innerHeight) : '0'
            case 'maxContext':
                return db?.maxContext !== undefined ? String(db.maxContext) : undefined
            case 'modelFullName': {
                const info = getModelInfo(db?.aiModel)
                return info.name ?? info.id
            }
            case 'modelShortName': {
                const info = getModelInfo(db?.aiModel)
                return info.shortName ?? info.name ?? info.id
            }
            case 'modelInternalId': {
                const info = getModelInfo(db?.aiModel)
                return info.internalID ?? info.id
            }
            case 'mainModel':
                return db?.aiModel
            case 'auxModel':
                return db?.subModel
            case 'modelFormat':
                return String(getModelInfo(db?.aiModel).format)
            case 'modelProvider':
                return String(getModelInfo(db?.aiModel).provider)
            case 'modelTokenizer':
                return String(getModelInfo(db?.aiModel).tokenizer)
            default:
                return undefined
        }
    },

    getBool(key, args) {
        const { db, selectedChar } = resolveCharAndChat(args)
        switch (key) {
            case 'isGroup':
                return (selectedChar as { type?: string } | undefined)?.type === 'group'
            case 'isGreeting':
                return Boolean(args.cbsConditions?.firstmsg)
            case 'jailbreakOn':
                return Boolean(db?.jailbreakToggle)
            case 'canPrefill': {
                const modelInfo = getModelInfo(db?.aiModel)
                if (modelInfo.format === LLMFormat.Anthropic || modelInfo.format === LLMFormat.AnthropicLegacy) {
                    return Boolean(modelInfo.flags?.includes(LLMFlags.hasPrefill))
                }
                return Boolean(db?.aiModel?.startsWith('claude'))
            }
            default:
                return false
        }
    },

    getListItem(key, at, args) {
        const { selectedChar, chat, chatCtx } = resolveCharAndChat(args)
        switch (key) {
            case 'messages': {
                const msg = chat?.message?.[at]
                return msg ? JSON.stringify(msg) : undefined
            }
            case 'messageTexts':
                return chat?.message?.[at]?.data
            case 'messageRoles':
                return chat?.message?.[at]?.role
            case 'emotions':
                return selectedChar?.emotionImages?.[at]?.[0]
            case 'displays':
                return getDisplayAssets(selectedChar)[at]
            case 'assets':
                return selectedChar?.additionalAssets?.[at]?.[0]
            case 'charLorebooks': {
                const item = selectedChar?.globalLore?.[at]
                return item ? JSON.stringify(item) : undefined
            }
            case 'chatLorebooks': {
                const item = chat?.localLore?.[at]
                return item ? JSON.stringify(item) : undefined
            }
            case 'moduleLorebooks': {
                const item = getModuleLorebooks(chatCtx)?.[at]
                return item ? JSON.stringify(item) : undefined
            }
            default:
                return undefined
        }
    },

    getListLen(key, args) {
        const { selectedChar, chat, chatCtx } = resolveCharAndChat(args)
        switch (key) {
            case 'messages':
            case 'messageTexts':
            case 'messageRoles':
                return chat?.message?.length
            case 'emotions':
                return selectedChar?.emotionImages?.length
            case 'displays':
                return getDisplayAssets(selectedChar).length
            case 'assets':
                return selectedChar?.additionalAssets?.length
            case 'charLorebooks':
                return selectedChar?.globalLore?.length ?? 0
            case 'chatLorebooks':
                return chat?.localLore?.length ?? 0
            case 'moduleLorebooks':
                return getModuleLorebooks(chatCtx)?.length ?? 0
            default:
                return undefined
        }
    },

    setChatVar(key, value, args) {
        setChatVar(key, value ?? '', args.chat)
    },

    getChatVar(key, args) {
        const { chatCtx } = resolveCharAndChat(args)
        const val = getChatVar(key, chatCtx?.character, args.chat)
        return val === 'null' ? undefined : val
    },

    getGlobalVar(key, args) {
        if (args.globalChatVariables && Object.hasOwn(args.globalChatVariables, key)) {
            const val = args.globalChatVariables[key]
            return val === 'null' ? undefined : val
        }
        const val = getGlobalChatVar(key, args.chat)
        return val === 'null' ? undefined : val
    },

    getCurrIndex(args) {
        const chatID = args.chatID ?? -1
        return chatID >= 0 ? chatID : undefined
    },

    getLastMsg(role, end, args) {
        const { chat } = resolveCharAndChat(args)
        const messages = chat?.message
        if (!messages) return undefined
        const limit = Math.min(end, messages.length)
        for (let i = limit - 1; i >= 0; i--) {
            if (messages[i]?.role === role) {
                return i
            }
        }
        return undefined
    },

    getMsgTime(at, args) {
        const { chat } = resolveCharAndChat(args)
        const messages = chat?.message
        if (!messages || at < 0 || at >= messages.length) {
            return undefined
        }
        const time = messages[at]?.time
        return typeof time === 'number' && time > 0 ? time : null
    },

    isModuleEnabled(name, args) {
        const { chatCtx } = resolveCharAndChat(args)
        const modules = getModules(chatCtx)
        return modules.some((mod) => (mod.namespace ?? undefined) === name)
    },

    getModuleAsset(name, at, args) {
        const { chatCtx } = resolveCharAndChat(args)
        const mod = getModules(chatCtx)?.find((item) => (item.namespace ?? undefined) === name)
        return mod?.assets?.[at]?.[0]
    },

    getModuleAssetLen(name, args) {
        const { chatCtx } = resolveCharAndChat(args)
        const mod = getModules(chatCtx)?.find((item) => (item.namespace ?? undefined) === name)
        return mod?.assets?.length
    },
}

async function resolveDefaultWasmSource(): Promise<string | URL | BufferSource> {
    const mod = await import('@panpka/rapidcbs/rcbs.wasm?url')
    return mod.default
}

export async function ensureRapidCbsReady(
    customSource?: string | URL | BufferSource | WebAssembly.Module,
): Promise<boolean> {
    if (loadStatus === 'ready') return true
    if (initPromise) return initPromise
    loadStatus = 'loading'
    lastLoadError = null
    notifyListeners()
    initPromise = (async () => {
        try {
            const source = customSource ?? await resolveDefaultWasmSource()
            await initPanpkaRcbs(source, rapidCbsHost)
            loadStatus = 'ready'
            lastLoadError = null
            notifyListeners()
            return true
        } catch (error) {
            loadStatus = 'error'
            lastLoadError = error instanceof Error ? error.message : String(error)
            initPromise = null
            notifyListeners()
            return false
        }
    })()
    return initPromise
}

export function resetRapidCbsEngineForTest(): void {
    dropPanpkaRcbs()
    loadStatus = 'idle'
    lastLoadError = null
    initPromise = null
    rapidCbsBusy = false
}

export function getCbsEngineMode(): CbsEngineMode {
    return engineMode
}

export function setCbsEngineMode(mode: CbsEngineMode): void {
    if (engineMode === mode) {
        if (mode === 'rapidcbs' && loadStatus !== 'ready') {
            void ensureRapidCbsReady()
        }
        return
    }
    engineMode = mode
    writeStorage(ENGINE_STORAGE_KEY, mode)
    if (mode === 'rapidcbs') {
        void ensureRapidCbsReady()
    }
    notifyListeners()
}

export function getCbsCompatMode(): CbsCompatMode {
    return compatMode
}

export function setCbsCompatMode(mode: CbsCompatMode): void {
    if (compatMode === mode) return
    compatMode = mode
    writeStorage(COMPAT_STORAGE_KEY, mode)
    notifyListeners()
}

export function getRapidCbsLoadStatus(): RapidCbsLoadStatus {
    return loadStatus
}

export function shouldUseRapidCbs(text: string, args: RapidCbsRenderInput): boolean {
    if (engineMode !== 'rapidcbs') return false
    if (loadStatus !== 'ready' || rapidCbsBusy) return false
    if (args.var || args.functions || (args.callStack && args.callStack > 0)) return false
    if (args.cbsConditions?.lastMessageId !== undefined) return false
    // Strings with no CBS delimiters are handled identically and fast by rcbsChatParser.
    return typeof text === 'string'
}

export function runRapidCbs(text: string, args: RapidCbsRenderInput): string {
    rapidCbsBusy = true
    try {
        return rcbsChatParser(text, {
            ...args,
            compat: args.compat ?? compatMode,
        })
    } finally {
        rapidCbsBusy = false
    }
}

export function recordCbsCall(
    engine: CbsEngineMode,
    durationMs: number,
    inputChars: number,
    fallback: boolean,
): void {
    const totals = sessionTotals[engine]
    totals.calls += 1
    totals.totalMs += durationMs
    if (durationMs > totals.maxCallMs) {
        totals.maxCallMs = durationMs
    }
    totals.inputChars += inputChars
    if (fallback) {
        totals.fallbacks += 1
    }

    if (activeTurn) {
        activeTurn.calls += 1
        activeTurn.totalMs += durationMs
        if (durationMs > activeTurn.maxCallMs) {
            activeTurn.maxCallMs = durationMs
        }
        activeTurn.inputChars += inputChars
        if (fallback) {
            activeTurn.fallbacks += 1
        }
        if (activeTurn.phase === 'prompt') {
            activeTurn.promptCalls += 1
        } else {
            activeTurn.postCalls += 1
        }
    }

    schedulePersistAndNotify()
}

function finalizeActiveTurn(): void {
    if (!activeTurn) return
    if (activeTurn.settleTimer) {
        clearTimeout(activeTurn.settleTimer)
        activeTurn.settleTimer = null
    }
    const finished = activeTurn
    activeTurn = null

    if (finished.calls > 0) {
        turnRecords.push({
            id: finished.id,
            timestamp: finished.timestamp,
            engine: finished.engine,
            calls: finished.calls,
            totalMs: finished.totalMs,
            maxCallMs: finished.maxCallMs,
            inputChars: finished.inputChars,
            fallbacks: finished.fallbacks,
            promptCalls: finished.promptCalls,
            postCalls: finished.postCalls,
        })
        if (turnRecords.length > MAX_STORED_TURNS) {
            turnRecords = turnRecords.slice(-MAX_STORED_TURNS)
        }
        persistBenchmarkNow()
    }
    notifyListeners()
}

export function beginCbsBenchmarkTurn(): number {
    if (activeTurn && activeTurn.depth > 0) {
        activeTurn.depth += 1
        return activeTurn.id
    }
    if (activeTurn) {
        finalizeActiveTurn()
    }
    const id = nextTurnId++
    activeTurn = {
        id,
        timestamp: Date.now(),
        engine: engineMode,
        depth: 1,
        phase: 'prompt',
        calls: 0,
        totalMs: 0,
        maxCallMs: 0,
        inputChars: 0,
        fallbacks: 0,
        promptCalls: 0,
        postCalls: 0,
        settleTimer: null,
    }
    notifyListeners()
    return id
}

export function endCbsBenchmarkTurn(token: number, settleMs = POST_TURN_SETTLE_MS): void {
    if (!activeTurn || activeTurn.id !== token) return
    activeTurn.depth = Math.max(0, activeTurn.depth - 1)
    if (activeTurn.depth > 0) return

    activeTurn.phase = 'post'
    if (settleMs <= 0) {
        finalizeActiveTurn()
        return
    }
    if (activeTurn.settleTimer) {
        clearTimeout(activeTurn.settleTimer)
    }
    activeTurn.settleTimer = setTimeout(() => {
        if (activeTurn && activeTurn.id === token) {
            finalizeActiveTurn()
        }
    }, settleMs)
}

export function flushCbsBenchmarkTurn(): void {
    finalizeActiveTurn()
}

export function resetCbsBenchmark(): void {
    if (activeTurn?.settleTimer) {
        clearTimeout(activeTurn.settleTimer)
    }
    activeTurn = null
    turnRecords = []
    nextTurnId = 1
    sessionTotals = {
        js: createEmptyTotals(),
        rapidcbs: createEmptyTotals(),
    }
    persistBenchmarkNow()
    notifyListeners()
}

function summarizeTurns(records: CbsTurnRecord[], mode: CbsEngineMode): CbsEngineTurnSummary {
    const filtered = records.filter((item) => item.engine === mode)
    const turns = filtered.length
    if (turns === 0) {
        return {
            turns: 0,
            totalCalls: 0,
            totalMs: 0,
            avgMsPerTurn: 0,
            avgCallsPerTurn: 0,
            avgMsPer1kCalls: 0,
            maxCallMs: 0,
            totalInputChars: 0,
            fallbacks: 0,
        }
    }
    let totalCalls = 0
    let totalMs = 0
    let maxCallMs = 0
    let totalInputChars = 0
    let fallbacks = 0
    for (const item of filtered) {
        totalCalls += item.calls
        totalMs += item.totalMs
        if (item.maxCallMs > maxCallMs) maxCallMs = item.maxCallMs
        totalInputChars += item.inputChars
        fallbacks += item.fallbacks
    }
    return {
        turns,
        totalCalls,
        totalMs,
        avgMsPerTurn: totalMs / turns,
        avgCallsPerTurn: totalCalls / turns,
        avgMsPer1kCalls: totalCalls > 0 ? (totalMs / totalCalls) * 1000 : 0,
        maxCallMs,
        totalInputChars,
        fallbacks,
    }
}

export function getCbsBenchmarkSnapshot(): CbsBenchmarkSnapshot {
    const turnsCopy = turnRecords.map((item) => ({ ...item }))
    return {
        engine: engineMode,
        compat: compatMode,
        status: loadStatus,
        lastError: lastLoadError,
        activeTurnEngine: activeTurn?.engine ?? null,
        turns: turnsCopy,
        totals: {
            js: { ...sessionTotals.js },
            rapidcbs: { ...sessionTotals.rapidcbs },
        },
        summary: {
            js: summarizeTurns(turnsCopy, 'js'),
            rapidcbs: summarizeTurns(turnsCopy, 'rapidcbs'),
        },
    }
}

export function formatCbsBenchmarkMarkdown(snapshot = getCbsBenchmarkSnapshot()): string {
    const js = snapshot.summary.js
    const rapid = snapshot.summary.rapidcbs
    const turnRatio = js.turns > 0 && rapid.turns > 0 && rapid.avgMsPerTurn > 0
        ? `${(js.avgMsPerTurn / rapid.avgMsPerTurn).toFixed(2)}x`
        : '-'
    const normRatio = js.totalCalls > 0 && rapid.totalCalls > 0 && rapid.avgMsPer1kCalls > 0
        ? `${(js.avgMsPer1kCalls / rapid.avgMsPer1kCalls).toFixed(2)}x`
        : '-'

    const lines = [
        '### RisuBard CBS 엔진 A/B 측정 결과',
        '',
        '| 항목 | 기존 JS (`risuChatParser`) | RapidCBS (`@panpka/rapidcbs`) | 배수 |',
        '| --- | ---: | ---: | ---: |',
        `| 측정 턴 수 | ${js.turns}턴 | ${rapid.turns}턴 | - |`,
        `| 턴당 평균 CBS 시간 | ${js.avgMsPerTurn.toFixed(2)} ms | ${rapid.avgMsPerTurn.toFixed(2)} ms | ${turnRatio} |`,
        `| 1,000호출당 시간 (정규화) | ${js.avgMsPer1kCalls.toFixed(2)} ms | ${rapid.avgMsPer1kCalls.toFixed(2)} ms | ${normRatio} |`,
        `| 턴당 평균 호출 수 | ${js.avgCallsPerTurn.toFixed(1)}회 | ${rapid.avgCallsPerTurn.toFixed(1)}회 | - |`,
        `| 최대 단일 호출 시간 | ${js.maxCallMs.toFixed(2)} ms | ${rapid.maxCallMs.toFixed(2)} ms | - |`,
        `| 총 입력 문자 수 | ${js.totalInputChars.toLocaleString()} | ${rapid.totalInputChars.toLocaleString()} | - |`,
        `| 폴백 횟수 | ${js.fallbacks} | ${rapid.fallbacks} | - |`,
    ]

    if (snapshot.turns.length > 0) {
        lines.push('', '#### 턴별 상세 기록', '', '| 턴 | 엔진 | 호출 수 | 총 시간 (ms) | 최대 호출 (ms) | 입력 글자 수 | 폴백 |', '| ---: | --- | ---: | ---: | ---: | ---: | ---: |')
        for (const turn of snapshot.turns) {
            lines.push(`| #${turn.id} | ${turn.engine === 'rapidcbs' ? 'RapidCBS' : 'JS'} | ${turn.calls} | ${turn.totalMs.toFixed(2)} | ${turn.maxCallMs.toFixed(2)} | ${turn.inputChars.toLocaleString()} | ${turn.fallbacks} |`)
        }
    }

    return lines.join('\n')
}

export function initRapidCbsOnStartup(): void {
    if (engineMode === 'rapidcbs') {
        void ensureRapidCbsReady()
    }
    if (typeof globalThis !== 'undefined') {
        ;(globalThis as Record<string, unknown>).__risubardCbsBench = {
            getSnapshot: getCbsBenchmarkSnapshot,
            setEngine: setCbsEngineMode,
            setCompat: setCbsCompatMode,
            reset: resetCbsBenchmark,
            toMarkdown: formatCbsBenchmarkMarkdown,
        }
    }
}
