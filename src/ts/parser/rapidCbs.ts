import {
    dropPanpkaRcbs,
    initPanpkaRcbs,
    rcbsChatParser,
    type RCBSArgs,
    type RCBSHost,
} from '@panpka/rapidcbs'
import { get } from 'svelte/store'
import { CurrentTriggerIdStore, DBState, selectedCharID } from '../stores.svelte'
import { appVer, getDatabase, type Chat, type Database, type character } from '../storage/database.svelte'
import { isNodeServer } from '../platform'
import { getChatVar, getGlobalChatVar, setChatVar } from './chatVar.svelte'
import { getPersonaPrompt, getUserName, type ChatContext } from '../util'
import { getModuleLorebooks, getModules } from '../process/modules'
import { getModelInfo } from '../model/modellist'
import { LLMFlags, LLMFormat } from '../model/types'
import type { CbsConditions } from './parser.svelte'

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

const OBSOLETE_BENCH_KEYS = [
    'risubard.cbsEngine',
    'risubard.cbsCompat',
    'risubard.cbsBench.v1',
] as const

let loadStatus: RapidCbsLoadStatus = 'idle'
let initPromise: Promise<boolean> | null = null
let rapidCbsBusy = false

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
    initPromise = (async () => {
        try {
            const source = customSource ?? await resolveDefaultWasmSource()
            await initPanpkaRcbs(source, rapidCbsHost)
            loadStatus = 'ready'
            return true
        } catch {
            loadStatus = 'error'
            initPromise = null
            return false
        }
    })()
    return initPromise
}

export function resetRapidCbsEngineForTest(): void {
    dropPanpkaRcbs()
    loadStatus = 'idle'
    initPromise = null
    rapidCbsBusy = false
}

export function getRapidCbsLoadStatus(): RapidCbsLoadStatus {
    return loadStatus
}

export function isLegacyJsCbsEnabled(db?: Database): boolean {
    return Boolean((db ?? DBState.db)?.useLegacyJsCbsParser)
}

export function shouldUseRapidCbs(text: string, args: RapidCbsRenderInput): boolean {
    if (isLegacyJsCbsEnabled(args.db)) return false
    if (loadStatus !== 'ready' || rapidCbsBusy) return false
    if (args.var || args.functions || (args.callStack && args.callStack > 0)) return false
    if (args.cbsConditions?.lastMessageId !== undefined) return false
    return typeof text === 'string'
}

export function runRapidCbs(text: string, args: RapidCbsRenderInput): string {
    rapidCbsBusy = true
    try {
        return rcbsChatParser(text, {
            ...args,
            compat: args.compat ?? 'compat',
        })
    } finally {
        rapidCbsBusy = false
    }
}

export function initRapidCbsOnStartup(): void {
    try {
        for (const key of OBSOLETE_BENCH_KEYS) {
            globalThis.localStorage?.removeItem(key)
        }
    } catch {
        // Ignore storage errors in restricted contexts.
    }
    void ensureRapidCbsReady()
}
