import { asBuffer } from 'src/ts/util';
import { getChatVar, getGlobalChatVar, setChatVar, setScriptGlobalChatVar } from "../parser/chatVar.svelte";
import { hasher, type simpleCharacterArgument, risuChatParser } from "../parser/parser.svelte";
import { LuaEngine, LuaFactory } from "wasmoon";
import { getCurrentCharacter, getCurrentChat, getDatabase, setDatabase, type Chat, type Database, type character, type triggerscript } from "../storage/database.svelte";
import { get } from "svelte/store";
import { ReloadChatPointer, ReloadGUIPointer, selectedCharID } from "../stores.svelte";
import { alertSelect, alertError, alertInput, alertNormal, alertConfirm } from "../alert";
import { HypaProcesser } from "./memory/hypamemory";
import { generateAIImage, type ImageGenerationOptions } from "./stableDiff";
import { isNAICharacterList } from "./naiCharacterPrompts";
import { writeInlayImage, getInlayAsset } from "./files/inlays";
import type { OpenAIChat, MultiModal } from "./index.svelte";
import { requestChatData, type StreamResponseChunk } from "./request/request";
import { v4 } from "uuid";
import { getModuleLorebooks, getModuleTriggers } from "./modules";
import { Mutex } from "../mutex";
import { tokenize } from "../tokenizer";
import { fetchNative, readImage } from "../globalApi.svelte";
import { loadLoreBookV3Prompt } from './lorebook.svelte';
import { getPersonaPrompt, getUserName, getUserIcon } from '../util';
import { resolveGenerationTarget, type GenerationTarget } from './generationTarget';
import { mergeLuaFullChat } from './luaFullChat';
import { debugTiming } from '../debugTiming';
let luaFactory:LuaFactory
let ScriptingSafeIds = new Set<string>()
let ScriptingEditDisplayIds = new Set<string>()
let ScriptingLowLevelIds = new Set<string>()
let lastRequestResetTime = 0
let lastRequestsCount = 0

interface BasicScriptingEngineState {
    code?: string;
    permissionFingerprint?: string;
    mutex: Mutex;
    activeRuns: number;
    retired?: boolean;
    chat?: Chat;
    char?: character|simpleCharacterArgument;
    stopSending?: boolean;
    setVar?: (key:string, value:string) => boolean | void,
    getVar?: (key:string) => string,
    ensureMutableMessages?: () => Chat['message'],
    /**
     * Module that owns the currently running script, for per-module model
     * binding (db.moduleModelBindings). Engines are cached per `mode`, so this
     * is re-assigned on every run alongside chat/setVar/getVar — safe because
     * the whole run is held under `mutex.runExclusive`.
     */
    moduleId?: string,
}

interface LuaScriptingEngineState extends BasicScriptingEngineState {
    engine?: LuaEngine;
    type: 'lua';
}

interface PythonScriptingEngineState extends BasicScriptingEngineState {
    pyodide?: PyodideContext
    type: 'py';
}

type ScriptingEngineState = LuaScriptingEngineState | PythonScriptingEngineState;

let ScriptingEngines = new Map<string, ScriptingEngineState>()
let luaFactoryPromise: Promise<void> | null = null;
let pendingEngineCreations = new Map<string, Promise<ScriptingEngineState>>();
export const MAX_SCRIPTING_ENGINES = 20

const DYNAMIC_LUA_GLOBAL_RE = /\b(?:_G|_ENV|rawget|rawset|load|loadstring)\b/
const INSPECTED_LUA_HANDLERS = ['display', 'onButtonClick', 'onFormSubmit', 'onInput', 'onOutput', 'onStart'] as const
const INSPECTED_LUA_EDIT_MODES = ['editDisplay', 'editInput', 'editOutput', 'editRequest'] as const
const MAX_OBSERVED_LUA_CAPABILITIES = 64

interface ObservedLuaCapabilities {
    handlers: Set<string>
    listenEditModes: Set<string>
}

const observedLuaCapabilities = new Map<string, ObservedLuaCapabilities>()

function recordObservedLuaCapabilities(code: string, luaEngine: LuaEngine) {
    const hasListenEdit = luaEngine.global.get('hasListenEdit')
    // Only record when running inside a real Lua runtime that loaded luaCodeWrapper.
    if (typeof hasListenEdit !== 'function') {
        return
    }
    const handlers = new Set<string>()
    for (const name of INSPECTED_LUA_HANDLERS) {
        if (typeof luaEngine.global.get(name) === 'function') {
            handlers.add(name)
        }
    }
    const listenEditModes = new Set<string>()
    for (const editMode of INSPECTED_LUA_EDIT_MODES) {
        try {
            if (hasListenEdit(editMode)) {
                listenEditModes.add(editMode)
            }
        } catch {
            listenEditModes.add(editMode)
        }
    }
    observedLuaCapabilities.delete(code)
    observedLuaCapabilities.set(code, { handlers, listenEditModes })
    if (observedLuaCapabilities.size > MAX_OBSERVED_LUA_CAPABILITIES) {
        const oldestKey = observedLuaCapabilities.keys().next().value
        if (oldestKey !== undefined) {
            observedLuaCapabilities.delete(oldestKey)
        }
    }
}

export function buildTriggerEngineKey(
    mode: string,
    trigger: { moduleId?: string },
    slotIndex: number,
    lowLevelAccess?: boolean,
): string {
    // Group into two lanes so render-time display scripts never contend with
    // slow turn/action triggers (e.g. async LLM() calls), while avoiding a
    // separate WASM VM per trigger mode for the exact same Lua script.
    // Separate low-level engines from standard ones so lowLevelAccess=false
    // listenEdit runs (editOutput/editDisplay) never thrash and recompile a
    // lowLevelAccess=true action/display VM on every turn.
    const lane = mode === 'editDisplay' || mode === 'editdisplay' || mode === 'display'
        ? 'display'
        : 'action'
    const permSuffix = lowLevelAccess ? ':ll' : ''
    return trigger.moduleId
        ? `${lane}:module:${trigger.moduleId}:${slotIndex}${permSuffix}`
        : `${lane}:char:${slotIndex}${permSuffix}`
}

export function mightUseLuaListenEdit(code: string): boolean {
    return /\blistenEdit\b/.test(code) || DYNAMIC_LUA_GLOBAL_RE.test(code)
}

export function luaScriptMayHaveListenEdit(code: string, mode: string): boolean {
    const observed = observedLuaCapabilities.get(code)
    if (observed) {
        return observed.listenEditModes.has(mode)
    }
    return mightUseLuaListenEdit(code)
}

export function mightDefineLuaGlobalFunction(code: string, name: string): boolean {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const defRe = new RegExp(`\\bfunction\\s+${escaped}\\b|\\b${escaped}\\s*=`)
    return defRe.test(code) || DYNAMIC_LUA_GLOBAL_RE.test(code)
}

export function luaScriptMayHaveHandler(code: string, name: string): boolean {
    const observed = observedLuaCapabilities.get(code)
    if (observed && (INSPECTED_LUA_HANDLERS as readonly string[]).includes(name)) {
        return observed.handlers.has(name)
    }
    return mightDefineLuaGlobalFunction(code, name)
}

export async function runScripted(code:string, arg:{
    char?:character|simpleCharacterArgument,
    chat?:Chat
    data?: string|OpenAIChat[],
    setVar?: (key:string, value:string) => boolean | void,
    getVar?: (key:string) => string,
    ensureMutableMessages?: () => Chat['message'],
    lowLevelAccess?: boolean,
    meta?: object,
    mode?: string,
    engineKey?: string,
    type?: 'lua'|'py',
    moduleId?: string
}){
    const type: 'lua'|'py' = arg.type ?? 'lua'
    const char = arg.char ?? getCurrentCharacter()
    const data = arg.data ?? ''
    let chat = arg.chat ?? (char?.type === 'character' ? char.chats[char.chatPage] : getCurrentChat())
    const setVar = arg.setVar ?? ((key: string, value: string) => setChatVar(key, value, chat))
    const getVar = arg.getVar ?? ((key: string) => getChatVar(key, char?.type === 'character' ? char : undefined, chat))
    const meta = arg.meta ?? {}
    const mode = arg.mode ?? 'manual'
    const engineKey = arg.engineKey ?? mode

    let lowLevelAccess = arg.lowLevelAccess ?? false
    const permissionFingerprint = lowLevelAccess ? 'low-level' : 'standard'

    if(type === 'lua'){
        await ensureLuaFactory()
    }
    let ScriptingEngineState = await getOrCreateEngineState(engineKey, type);
    
    try {
        return await ScriptingEngineState.mutex.runExclusive(async () => {
        const timingRunStart = performance.now()
        ScriptingEngineState.moduleId = arg.moduleId
        ScriptingEngineState.chat = chat
        ScriptingEngineState.char = char
        ScriptingEngineState.stopSending = false
        ScriptingEngineState.setVar = setVar
        ScriptingEngineState.getVar = getVar
        ScriptingEngineState.ensureMutableMessages = arg.ensureMutableMessages
        if (
            code !== ScriptingEngineState.code
            || permissionFingerprint !== ScriptingEngineState.permissionFingerprint
        ) {
            // Invalidate the cached identity before rebuilding. If engine creation or
            // script initialization fails, the next run must retry instead of using
            // a closed or partially initialized runtime under the previous identity.
            const timingEngineStart = performance.now()
            ScriptingEngineState.code = undefined
            ScriptingEngineState.permissionFingerprint = undefined
            let declareAPI:(name: string, func:Function) => void

            if(ScriptingEngineState.type === 'lua'){
                console.log('Creating new Lua engine for mode:', mode)
                const previousEngine = ScriptingEngineState.engine
                ScriptingEngineState.engine = undefined
                previousEngine?.global.close()
                ScriptingEngineState.engine = await luaFactory.createEngine({injectObjects: true, enableProxy: false})
                const luaEngine = ScriptingEngineState.engine
                declareAPI = (name:string, func:Function) => {
                    luaEngine.global.set(name, func)
                }
            }
            if(ScriptingEngineState.type === 'py'){
                console.log('Creating new Pyodide context for mode:', mode)
                const previousContext = ScriptingEngineState.pyodide
                ScriptingEngineState.pyodide = undefined
                previousContext?.close()
                ScriptingEngineState.pyodide = new PyodideContext()
                declareAPI = (name:string, func:Function) => {
                    ScriptingEngineState.pyodide?.declareAPI(name, func as any)
                }
            }
            declareAPI('getChatVar', (id:string,key:string) => {
                return ScriptingEngineState.getVar(key)
            })
            declareAPI('setChatVar', (id:string,key:string, value:string) => {
                if(!ScriptingSafeIds.has(id) && !ScriptingEditDisplayIds.has(id)){
                    return
                }
                ScriptingEngineState.setVar(key, value)
            })
            declareAPI('setChatVarChanged', (id:string,key:string, value:string) => {
                if(!ScriptingSafeIds.has(id) && !ScriptingEditDisplayIds.has(id)){
                    return false
                }
                return ScriptingEngineState.setVar(key, value) === true
            })
            declareAPI('getGlobalVar', (id:string, key:string) => {
                return getGlobalChatVar(key, ScriptingEngineState.chat)
            })
            declareAPI('setGlobalVar', (id:string, key:string, value:string) => {
                if(!ScriptingSafeIds.has(id) && !ScriptingEditDisplayIds.has(id)){
                    return
                }
                // toggle_ keys belong to preset and module toggles; scripts must not flip them.
                if(typeof key !== 'string' || key === '' || key.startsWith('toggle_')){
                    return
                }
                setScriptGlobalChatVar(key, String(value ?? ''), ScriptingEngineState.chat)
            })
            declareAPI('stopChat', (id:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                ScriptingEngineState.stopSending = true
            })
            declareAPI('alertError', (id:string, value:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                alertError(value)
            })
            declareAPI('alertNormal', (id:string, value:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                alertNormal(value)
            })
            declareAPI('alertInput', (id:string, value:string, defaultValue?:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                return alertInput(value, undefined, defaultValue)
            })
            declareAPI('alertSelect', (id:string, value:string[]) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                return alertSelect(value)
            })
            declareAPI('alertConfirm', (id:string, value:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                return alertConfirm(value).then(res => res ? true : false)
            })

            declareAPI('getChatMain', (id:string, index:number) => {
                const chat = ScriptingEngineState.chat.message.at(index)
                if(!chat){
                    return JSON.stringify(null)
                }
                const data = {
                    role: chat.role,
                    data: chat.data,
                    time: chat.time ?? 0
                }
                return JSON.stringify(data)
            })

            declareAPI('getChatData', (id:string, index:number) => {
                return ScriptingEngineState.chat.message.at(index)?.data ?? ''
            })

            declareAPI('getChatRole', (id:string, index:number) => {
                return ScriptingEngineState.chat.message.at(index)?.role ?? ''
            })

            declareAPI('getRecentChatsMain', (id:string, count:number) => {
                const chats = ScriptingEngineState.chat.message
                const safeCount = Number.isFinite(count)
                    ? Math.min(chats.length, Math.max(0, Math.floor(count)))
                    : 0
                return JSON.stringify(chats.slice(chats.length - safeCount).map((message) => ({
                    role: message.role,
                    data: message.data,
                    time: message.time ?? 0,
                })))
            })

            const getMutableMessages = () => ScriptingEngineState.ensureMutableMessages?.() ?? (ScriptingEngineState.chat.message ??= [])

            declareAPI('setChat', (id:string, index:number, value:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const message = getMutableMessages().at(index)
                if(message){
                    message.data = value ?? ''
                }
            })
            declareAPI('setChatRole', (id:string, index:number, value:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const message = getMutableMessages().at(index)
                if(message){
                    message.role = value === 'user' ? 'user' : 'char'
                }
            })
            declareAPI('cutChat', (id:string, start:number, end:number) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const messages = getMutableMessages()
                ScriptingEngineState.chat.message = messages.slice(start,end)
            })
            declareAPI('removeChat', (id:string, index:number) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                getMutableMessages().splice(index, 1)
            })
            declareAPI('addChat', (id:string, role:string, value:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                let roleData:'user'|'char' = role === 'user' ? 'user' : 'char'
                getMutableMessages().push({role: roleData, data: value ?? ''})
            })
            declareAPI('insertChat', (id:string, index:number, role:string, value:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                let roleData:'user'|'char' = role === 'user' ? 'user' : 'char'
                getMutableMessages().splice(index, 0, {role: roleData, data: value ?? ''})
            })

            declareAPI('getTokens', async (id:string, value:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                return await tokenize(value)
            })

            declareAPI('getChatLength', (id:string) => {
                return ScriptingEngineState.chat.message.length
            })

            declareAPI('getFullChatMain', (id:string) => {
                const data = JSON.stringify(ScriptingEngineState.chat.message.map((v) => {
                    return {
                        role: v.role,
                        data: v.data,
                        time: v.time ?? 0
                    }
                }))
                return data
            })

            declareAPI('sleep', (id:string, time:number) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                return new Promise((resolve) => {
                    setTimeout(() => {
                        resolve(true)
                    }, time)
                })
            })

            declareAPI('cbs', (value) => {
                const currentChar = ScriptingEngineState.char
                return risuChatParser(value, { chara: currentChar?.type === 'character' ? currentChar : undefined, chat: ScriptingEngineState.chat })
            })
            
            declareAPI('setFullChatMain', (id:string, value:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const realValue = JSON.parse(value)

                ScriptingEngineState.chat.message = mergeLuaFullChat(
                    getMutableMessages(),
                    Array.isArray(realValue) ? realValue : []
                )
            })

            declareAPI('logMain', (value:string) => {
                console.log(JSON.parse(value))
            })

            declareAPI('reloadDisplay', (id:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                ReloadGUIPointer.set(get(ReloadGUIPointer) + 1)
            })

            declareAPI('reloadChat', (id: string, index: number) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                ReloadChatPointer.update((v) => {
                    v[index] = (v[index] ?? 0) + 1
                    return v
                })
            })

            //Low Level Access
            declareAPI('similarity', async (id:string, source:string, value:string[]) => {
                if(!ScriptingLowLevelIds.has(id)){
                    return
                }
                const processer = new HypaProcesser()
                await processer.addText(value)
                return await processer.similaritySearch(source)
            })

            declareAPI('request', async (id:string, url:string) => {
                if(!ScriptingLowLevelIds.has(id)){
                    return
                }

                if(lastRequestResetTime + 60000 < Date.now()){
                    lastRequestsCount = 0
                    lastRequestResetTime = Date.now()
                }
                
                if(lastRequestsCount > 5){
                    return JSON.stringify({
                        status: 429,
                        data: 'Too many requests. you can request 5 times per minute'
                    })
                }

                lastRequestsCount++

                try {
                    //for security and other reasons, only get request in 120 char is allowed
                    if(url.length > 120){
                        return JSON.stringify({
                            status: 413,
                            data: 'URL to large. max is 120 characters'
                        })
                    }

                    if(!url.startsWith('https://')){
                        return JSON.stringify({
                            status: 400,
                            data: "Only https requests are allowed"
                        })
                    }

                    const bannedURL = [
                        "https://realm.risuai.net",
                        "https://risuai.net",
                        "https://risuai.xyz"
                    ]

                    for(const burl of bannedURL){

                        if(url.startsWith(burl)){
                            return JSON.stringify({
                                status: 400,
                                data: "request to " + url + ' is not allowed'
                            })
                        }
                    }

                    //browser fetch
                    const d = await fetchNative(url, {
                        method: "GET"
                    })
                    const text = await d.text()
                    return JSON.stringify({
                        status: d.status,
                        data: text
                    })

                } catch (error) {
                    return JSON.stringify({
                        status: 400,
                        data: 'internal error'
                    })
                }
            })

            declareAPI('generateImage', async (id:string, value:string, negValue:string = '', options?:ImageGenerationOptions & { name?: string }) => {
                if(!ScriptingLowLevelIds.has(id)){
                    return
                }
                const orientation = options?.orientation
                if(orientation !== undefined && orientation !== 'landscape' && orientation !== 'portrait'){
                    return 'Error: Image orientation must be landscape or portrait, received ' + orientation
                }
                if(!isNAICharacterList(options?.characters)){
                    return 'Error: Image characters must be a list with no gaps or named keys'
                }
                const currentChar = ScriptingEngineState.char
                if(!currentChar || currentChar.type !== 'character'){
                    return 'Error: Character context is unavailable'
                }
                try {
                    const gen = await generateAIImage(value, currentChar, negValue, 'inlay', options)
                    if(!gen){
                        return 'Error: Image generation failed'
                    }
                    const imgHTML = new Image()
                    imgHTML.src = gen
                    const name = typeof options?.name === 'string' && options.name ? options.name : undefined
                    const inlay = await writeInlayImage(imgHTML, { name })
                    return `{{inlay::${inlay}}}`
                } catch (error) {
                    console.error('Error in generateImage:', error)
                    return 'Error: Image generation failed'
                }
            })

            declareAPI('getCharacterImageMain', async (id:string) => {
                try {
                    const db = getDatabase()
                    const selectedChar = get(selectedCharID)

                    if (selectedChar < 0 || selectedChar >= db.characters.length) {
                        return ''
                    }

                    const character = db.characters[selectedChar]
                    
                    if (!character || !character.image) {
                        return ''
                    }
                    
                    const img = await readImage(character.image)
                    const imgObj = new Image()
                    const extention = character.image.split('.').at(-1)

                    imgObj.src = URL.createObjectURL(new Blob([asBuffer(img)], {type: `image/${extention}`}))

                    const imgid = await writeInlayImage(imgObj, { name: character.image, ext: extention, id: character.image})

                    if (imgid) {
                        return `{{inlayed::${imgid}}}`
                    }
                    console.warn('Failed to create character image inlay')
                    return ''
                } catch (error) {
                    console.error('Error in getCharacterImageMain:', error)
                    return ''
                }
            })

            declareAPI('getPersonaImageMain', async (id:string) => {
                try {
                    const icon = getUserIcon()

                    if(!icon) {
                        return ''
                    }

                    const img = await readImage(icon)
                    const imgObj = new Image()
                    const extention = icon.split('.').at(-1)

                    imgObj.src = URL.createObjectURL(new Blob([asBuffer(img)], {type: `image/${extention}`}))

                    const imgid = await writeInlayImage(imgObj, { name: icon, ext: extention, id: icon})

                    if (imgid) {
                        return `{{inlayed::${imgid}}}`
                    }
                    
                    console.warn('Failed to create character image inlay')
                    return ''
                } catch (error) {
                    console.error('Error in getCharacterImageMain:', error)
                    return ''
                }
            })

            declareAPI('hash', async (id:string, value:string) => {
                return await hasher(new TextEncoder().encode(value))
            })

            const parseLuaOptions = (optionsStr?: string) => {
                if (!optionsStr) {
                    return {};
                }
                try {
                    const parsed = JSON.parse(optionsStr);
                    return parsed && typeof parsed === 'object' ? parsed : {};
                } catch {
                    return {};
                }
            };

            const collectLuaStreamText = async (stream: ReadableStream<StreamResponseChunk>) => {
                const reader = stream.getReader();
                let text = '';
                try {
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        if (value && typeof value['0'] === 'string') {
                            text = value['0'];
                        }
                    }
                } finally {
                    reader.releaseLock();
                }
                return text;
            };

            declareAPI('LLMMain', async (id:string, promptStr:string, useMultimodal: boolean = false, optionsStr?: string) => {
                let prompt:{
                    role: string,
                    content: string
                }[] = JSON.parse(promptStr)
                if(!ScriptingLowLevelIds.has(id)){
                    return
                }
                let promptbody:OpenAIChat[] = prompt.map((dict) => {
                    let role:'system'|'user'|'assistant' = 'assistant'
                    switch(dict['role']){
                        case 'system':
                        case 'sys':
                            role = 'system'
                            break
                        case 'user':
                            role = 'user'
                            break
                        case 'assistant':
                        case 'bot':
                        case 'char':{
                            role = 'assistant'
                            break
                        }
                    }

                    return {
                        content: dict['content'] ?? '',
                        role: role,
                    }
                })

                if(useMultimodal) {
                    for(const msg of promptbody) {
                        const inlays:string[] = []
                        msg.content = msg.content.replace(/{{(inlay|inlayed|inlayeddata)::(.+?)}}/g, (
                            match: string,
                            p1: string,
                            p2: string
                        ) => {
                            if(msg.role === 'assistant') {
                                if(p2 && p1 === 'inlayeddata') {
                                    inlays.push(p2)
                                }
                            }
                            else {
                                if(p2) {
                                    inlays.push(p2)
                                }
                            }
                            return ''
                        })
                        
                        const multimodals: MultiModal[] = []
                        for(const inlay of inlays) {
                            const inlayData = await getInlayAsset(inlay)
                            multimodals.push({
                                type: inlayData?.type,
                                base64: inlayData?.data,
                                width: inlayData?.width,
                                height: inlayData?.height
                            })
                        }

                        msg.multimodals = multimodals.length > 0 ? multimodals : undefined
                    }
                }

                const options = parseLuaOptions(optionsStr) as { streaming?: boolean }
                const result = await requestChatData({
                    formated: promptbody,
                    bias: {},
                    useStreaming: options.streaming === true,
                    forceStreaming: options.streaming === true,
                    noMultiGen: true,
                    moduleId: ScriptingEngineState.moduleId,
                }, 'model')

                if(result.type === 'fail'){
                    return JSON.stringify({
                        success: false,
                        result: 'Error: ' + result.result
                    })
                }

                if(result.type === 'streaming'){
                    try {
                        return JSON.stringify({
                            success: true,
                            result: await collectLuaStreamText(result.result)
                        })
                    } catch (error) {
                        return JSON.stringify({
                            success: false,
                            result: 'Error: ' + error
                        })
                    }
                }

                if(result.type === 'multiline'){
                    return JSON.stringify({
                        success: false,
                        result: result.result
                    })
                }

                return JSON.stringify({
                    success: true,
                    result: result.result
                })
            })

            declareAPI('simpleLLM', async (id:string, prompt:string) => {
                if(!ScriptingLowLevelIds.has(id)){
                    return
                }
                const result = await requestChatData({
                    formated: [{
                        role: 'user',
                        content: prompt
                    }],
                    bias: {},
                    useStreaming: false,
                    noMultiGen: true,
                    moduleId: ScriptingEngineState.moduleId,
                }, 'model')

                if(result.type === 'fail'){
                    return {
                        success: false,
                        result: 'Error: ' + result.result
                    }
                }

                if(result.type === 'streaming' || result.type === 'multiline'){
                    return {
                        success: false,
                        result: result.result
                    }
                }

                return {
                    success: true,
                    result: result.result
                }
            })
            
            declareAPI('getName', (id:string) => {
                const db = getDatabase()
                const selectedChar = get(selectedCharID)
                const char = db.characters[selectedChar]
                return char.name
            })

            declareAPI('setName', (id:string, name:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const db = getDatabase()
                const selectedChar = get(selectedCharID)
                if(typeof name !== 'string'){
                    throw('Invalid data type')
                }
                db.characters[selectedChar].name = name
            })

            declareAPI('getDescription', (id:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const db = getDatabase()
                const selectedChar = get(selectedCharID)
                const char = db.characters[selectedChar]
                return char.desc
            })

            declareAPI('setDescription', (id:string, desc:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const db = getDatabase()
                const selectedChar = get(selectedCharID)
                const char =db.characters[selectedChar]
                if(typeof data !== 'string'){
                    throw('Invalid data type')
                }
                char.desc = desc
                db.characters[selectedChar] = char
            })

            declareAPI('getCharacterFirstMessage', (id:string, index?:number) => {
                const db = getDatabase()
                const selectedChar = get(selectedCharID)
                const char = db.characters[selectedChar]
                if(index === undefined || index === null || index === -1){
                    return char.firstMessage
                }
                return char.alternateGreetings?.[index] ?? ''
            })

            declareAPI('setCharacterFirstMessage', (id:string, data:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const db = getDatabase()
                const selectedChar = get(selectedCharID)
                const char = db.characters[selectedChar]
                if(typeof data !== 'string'){
                    return false
                }
                char.firstMessage = data
                db.characters[selectedChar] = char
                return true
            })

            declareAPI('getPersonaName', (id:string) => {
                return getUserName()
            })

            declareAPI('getPersonaDescription', (id:string) => {
                const db = getDatabase()
                const selectedChar = get(selectedCharID)
                const char = db.characters[selectedChar]

                return risuChatParser(getPersonaPrompt(), { chara: char })
            })

            declareAPI('getAuthorsNote', (id:string) => {
                return ScriptingEngineState.chat?.note ?? ''
            })

            declareAPI('getBackgroundEmbedding', (id:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const db = getDatabase()
                const selectedChar = get(selectedCharID)
                const char = db.characters[selectedChar]
                return char.backgroundHTML
            })

            declareAPI('setBackgroundEmbedding', (id:string, data:string) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }
                const db = getDatabase()
                const selectedChar = get(selectedCharID)
                if(typeof data !== 'string'){
                    return false
                }
                db.characters[selectedChar].backgroundHTML = data
                return true
            })

            // Lore books
            declareAPI('getLoreBooksMain', (id:string, search:string) => {
                const db = getDatabase()
                const selectedChar = db.characters[get(selectedCharID)]
                if (selectedChar.type !== 'character') {
                    return
                }

                const loreSources = [
                    ScriptingEngineState.chat?.localLore ?? [],
                    selectedChar.globalLore,
                    getModuleLorebooks()
                ]

                const found = []
                for (const source of loreSources) {
                    for (const b of source) {
                        if (b.comment === search) {
                            found.push({ ...b, content: risuChatParser(b.content, { chara: selectedChar, chat: ScriptingEngineState.chat }) })
                        }
                    }
                }

                return JSON.stringify(found)
            })

            type upsertLoreBookOptions = {
                alwaysActive?: boolean
                insertOrder?: number
                key?: string
                secondKey?: string
                regex?: boolean
            }

            declareAPI('upsertLocalLoreBook', (id:string, name:string, content:string, options:upsertLoreBookOptions) => {
                if(!ScriptingSafeIds.has(id)){
                    return
                }

                const currentChar = ScriptingEngineState.char
                if (!currentChar || currentChar.type !== 'character') {
                    return
                }

                const {
                    alwaysActive = false,
                    insertOrder = 100,
                    key = '',
                    regex = false,
                    secondKey = '',
                } = options

                const currentChat = ScriptingEngineState.chat ?? currentChar.chats[currentChar.chatPage]

                const newLocalLoreBooks = currentChat.localLore.filter((book) => book.comment !== name)
                newLocalLoreBooks.push({
                    alwaysActive,
                    comment: name,
                    content: content,
                    insertorder: insertOrder,
                    mode: 'normal',
                    key,
                    secondkey: secondKey,
                    selective: !!secondKey,
                    useRegex: regex,
                })
                currentChat.localLore = newLocalLoreBooks
            })

            declareAPI('loadLoreBooksMain', async (id:string, reserve:number) => {
                if(!ScriptingLowLevelIds.has(id)){
                    return
                }

                const db = getDatabase()

                const selectedChar = db.characters[get(selectedCharID)]

                if (selectedChar.type !== 'character') {
                    return
                }

                const fullLoreBooks = (await loadLoreBookV3Prompt()).actives
                const maxContext = db.maxContext - reserve
                if (maxContext < 0) {
                    return JSON.stringify([])
                }

                let totalTokens = 0
                const loreBooks = []

                for (const book of fullLoreBooks) {
                    const parsed = risuChatParser(book.prompt, { chara: selectedChar }).trim()
                    if (parsed.length === 0) {
                        continue
                    }

                    const tokens = await tokenize(parsed)

                    if (totalTokens + tokens > maxContext) {
                        break
                    }
                    totalTokens += tokens
                    loreBooks.push({
                        data: parsed,
                        role: book.role === 'assistant' ? 'char' : book.role,
                    })
                }

                return JSON.stringify(loreBooks)
            })

            declareAPI('axLLMMain', async (id:string, promptStr:string, useMultimodal: boolean = false, optionsStr?: string) => {
                let prompt:{
                    role: string,
                    content: string
                }[] = JSON.parse(promptStr)
                if(!ScriptingLowLevelIds.has(id)){
                    return
                }
                let promptbody:OpenAIChat[] = prompt.map((dict) => {
                    let role:'system'|'user'|'assistant' = 'assistant'
                    switch(dict['role']){
                        case 'system':
                        case 'sys':
                            role = 'system'
                            break
                        case 'user':
                            role = 'user'
                            break
                        case 'assistant':
                        case 'bot':
                        case 'char':{
                            role = 'assistant'
                            break
                        }
                    }

                    return {
                        content: dict['content'] ?? '',
                        role: role,
                    }
                })

                if(useMultimodal) {
                    for(const msg of promptbody) {
                        const inlays:string[] = []
                        msg.content = msg.content.replace(/{{(inlay|inlayed|inlayeddata)::(.+?)}}/g, (
                            match: string,
                            p1: string,
                            p2: string
                        ) => {
                            if(msg.role === 'assistant') {
                                if(p2 && p1 === 'inlayeddata') {
                                    inlays.push(p2)
                                }
                            }
                            else {
                                if(p2) {
                                    inlays.push(p2)
                                }
                            }
                            return ''
                        })
                        
                        const multimodals: MultiModal[] = []
                        for(const inlay of inlays) {
                            const inlayData = await getInlayAsset(inlay)
                            multimodals.push({
                                type: inlayData?.type,
                                base64: inlayData?.data,
                                width: inlayData?.width,
                                height: inlayData?.height
                            })
                        }

                        msg.multimodals = multimodals.length > 0 ? multimodals : undefined
                    }
                }

                const options = parseLuaOptions(optionsStr) as { mode?: string, streaming?: boolean }
                const modes = new Set(['emotion', 'memory', 'otherAx', 'submodel', 'translate'])
                const mode = options.mode ?? 'otherAx'
                if (!modes.has(mode)) {
                    return JSON.stringify({
                        result: 'Error: Invalid axLLM mode: ' + mode,
                        success: false
                    })
                }
                const result = await requestChatData({
                    formated: promptbody,
                    bias: {},
                    useStreaming: options.streaming === true,
                    forceStreaming: options.streaming === true,
                    noMultiGen: true,
                    moduleId: ScriptingEngineState.moduleId,
                }, mode as 'emotion' | 'memory' | 'otherAx' | 'submodel' | 'translate')

                if(result.type === 'fail'){
                    return JSON.stringify({
                        success: false,
                        result: 'Error: ' + result.result
                    })
                }

                if(result.type === 'streaming'){
                    try {
                        return JSON.stringify({
                            success: true,
                            result: await collectLuaStreamText(result.result)
                        })
                    } catch (error) {
                        return JSON.stringify({
                            success: false,
                            result: 'Error: ' + error
                        })
                    }
                }

                if(result.type === 'multiline'){
                    return JSON.stringify({
                        success: false,
                        result: result.result
                    })
                }

                return JSON.stringify({
                    success: true,
                    result: result.result
                })
            })

            declareAPI('getCharacterLastMessage', (id: string) => {
                const chat = ScriptingEngineState.chat
                if (!chat) {
                    return ''
                }

                const db = getDatabase()
                const selchar = db.characters[get(selectedCharID)]

                let pointer = chat.message.length - 1
                while (pointer >= 0) {
                    if (chat.message[pointer].role === 'char') {
                        const messageData = chat.message[pointer].data
                        return messageData
                    }
                    pointer--
                }

                return selchar.firstMessage
            })

            declareAPI('getUserLastMessage', (id: string) => {
                const chat = ScriptingEngineState.chat
                if (!chat) {
                    return ''
                }

                let pointer = chat.message.length - 1
                while (pointer >= 0) {
                    if (chat.message[pointer].role === 'user') {
                        const messageData = chat.message[pointer].data
                        return messageData
                    }
                    pointer--
                }

                return ''
            })

            declareAPI('getCharacterLastMessage', (id: string) => {
                const chat = ScriptingEngineState.chat
                if (!chat) {
                    return ''
                }

                const db = getDatabase()
                const selchar = db.characters[get(selectedCharID)]

                let pointer = chat.message.length - 1
                while (pointer >= 0) {
                    if (chat.message[pointer].role === 'char') {
                        const messageData = chat.message[pointer].data
                        return messageData
                    }
                    pointer--
                }

                return selchar.firstMessage
            })

            declareAPI('getUserLastMessage', (id: string) => {
                const chat = ScriptingEngineState.chat
                if (!chat) {
                    return ''
                }

                let pointer = chat.message.length - 1
                while (pointer >= 0) {
                    if (chat.message[pointer].role === 'user') {
                        const messageData = chat.message[pointer].data
                        return messageData
                    }
                    pointer--
                }
                return ''
            })

            console.log('Running Lua code:', mode, `${code.length} chars`)
            if(ScriptingEngineState.type === 'lua'){
                await ScriptingEngineState.engine?.doString(luaCodeWrapper(code))
                if(ScriptingEngineState.engine){
                    recordObservedLuaCapabilities(code, ScriptingEngineState.engine)
                }
            }
            if(ScriptingEngineState.type === 'py'){
                await ScriptingEngineState.pyodide?.init(code)
            }
            ScriptingEngineState.code = code
            ScriptingEngineState.permissionFingerprint = permissionFingerprint
            debugTiming.engine(mode, performance.now() - timingEngineStart)
        }
        let accessKey = v4()
        if(mode === 'editDisplay'){
            ScriptingEditDisplayIds.add(accessKey)
        }
        else{
            ScriptingSafeIds.add(accessKey)
            if(lowLevelAccess){
                ScriptingLowLevelIds.add(accessKey)
            }
        }
        let res:any
        if(ScriptingEngineState.type === 'lua'){
            const luaEngine = ScriptingEngineState.engine
            try {
                switch(mode){
                    case 'input':{
                        const func = luaEngine.global.get('onInput')
                        if(func){
                            res = await func(accessKey)
                        }
                        break
                    }
                    case 'output':{
                        const func = luaEngine.global.get('onOutput')
                        if(func){
                            res = await func(accessKey)
                        }
                        break
                    }
                    case 'start':{
                        const func = luaEngine.global.get('onStart')
                        if(func){
                            res = await func(accessKey)
                        }
                        break
                    }
                    case 'onButtonClick':{
                        const func = luaEngine.global.get('onButtonClick')
                        if(func){
                            res = await func(accessKey, data)
                        }
                        break
                    }
                    case 'onFormSubmit':{
                        const func = luaEngine.global.get('onFormSubmit')
                        if(func){
                            res = await func(accessKey, data, JSON.stringify(meta))
                        }
                        break
                    }
                    case 'editRequest':
                    case 'editDisplay':
                    case 'editInput':
                    case 'editOutput':{
                        const hasListenEdit = luaEngine.global.get('hasListenEdit')
                        if(typeof hasListenEdit === 'function' && !hasListenEdit(mode)){
                            res = data
                        }
                        else{
                            const stringFunc = typeof data === 'string'
                                ? luaEngine.global.get('callListenStringMain')
                                : null
                            if(typeof stringFunc === 'function'){
                                const rawRes = await stringFunc(mode, accessKey, data, JSON.stringify(meta))
                                res = typeof rawRes === 'string' ? rawRes : null
                            }
                            else{
                                const func = luaEngine.global.get('callListenMain')
                                if(func){
                                    res = await func(mode, accessKey, JSON.stringify(data), JSON.stringify(meta))
                                    res = JSON.parse(res)
                                }
                            }
                        }
                        break
                    }
                    default:{
                        const func = luaEngine.global.get(mode)
                        if(func){
                            res = await func(accessKey)
                        }
                        break
                    }
                }   
                if(res === false){
                    ScriptingEngineState.stopSending = true
                }
            } catch (error) {
                console.error(error)
            }
        }
        if(ScriptingEngineState.type === 'py'){
            switch(mode){
                case 'input':{
                    res = await ScriptingEngineState.pyodide?.python(`onInput('${accessKey}')`)
                    break
                }
                case 'output':{
                    res = await ScriptingEngineState.pyodide?.python(`onOutput('${accessKey}')`)
                    break
                }
                case 'start':{
                    res = await ScriptingEngineState.pyodide?.python(`onStart('${accessKey}')`)
                    break
                }
                case 'onButtonClick':{
                    res = await ScriptingEngineState.pyodide?.python(`onButtonClick('${accessKey}', '${data as string}')`)
                    break
                }
                case 'editRequest':
                case 'editDisplay':
                case 'editInput':
                case 'editOutput':{
                    res = await ScriptingEngineState.pyodide?.python(`callListenMain('${mode}', '${accessKey}', '${JSON.stringify(data)}', '${JSON.stringify(meta)}')`)
                    res = JSON.parse(res)
                    break
                }
                default:{
                    res = await ScriptingEngineState.pyodide?.python(`${mode}('${accessKey}')`)
                    break
                }
            }
        }
        ScriptingSafeIds.delete(accessKey)
        ScriptingEditDisplayIds.delete(accessKey)
        ScriptingLowLevelIds.delete(accessKey)
        debugTiming.lua(mode, performance.now() - timingRunStart)
        chat = ScriptingEngineState.chat

        return {
            stopSending: ScriptingEngineState.stopSending ?? false, chat, res
        }
        })
    } finally {
        await releaseEngineState(ScriptingEngineState)
    }
}

async function makeLuaFactory(){
    const _luaFactory = new LuaFactory()
    async function mountFile(name:string){
        let code = ''
        for(let i = 0; i < 3; i++){
            try {
                const res = await fetch('/lua/' + name)
                if(res.status >= 200 && res.status < 300){
                    code = await res.text()
                    break
                }
            } catch (error) {}
        }
        await _luaFactory.mountFile(name,code)
    }

    await mountFile('json.lua')
    luaFactory = _luaFactory
}

export async function ensureLuaFactory() {
    if (luaFactory) return;
    
    if (luaFactoryPromise) {
        try {
            await luaFactoryPromise;
        } catch (error) {
            luaFactoryPromise = null;
        }
        return;
    }

    try {
        luaFactoryPromise = makeLuaFactory();
        await luaFactoryPromise;
    } finally {
        luaFactoryPromise = null;
    }
}

export function databaseHasLuaTriggers(db?: Pick<Database, 'characters' | 'modules' | 'personas'> | null): boolean {
    if (!db) return false
    const hasLua = (triggers?: readonly triggerscript[] | null) =>
        Array.isArray(triggers) && triggers.some((t) => t?.effect?.[0]?.type === 'triggerlua')
    if (Array.isArray(db.characters)) {
        for (let i = 0; i < db.characters.length; i++) {
            const c = db.characters[i]
            if (c?.type === 'character' && hasLua(c.triggerscript)) return true
        }
    }
    if (Array.isArray(db.modules)) {
        for (let i = 0; i < db.modules.length; i++) {
            if (hasLua(db.modules[i]?.trigger)) return true
        }
    }
    if (Array.isArray(db.personas)) {
        for (let i = 0; i < db.personas.length; i++) {
            if (hasLua(db.personas[i]?.embeddedModule?.trigger)) return true
        }
    }
    return false
}

let luaPrewarmScheduled = false

/**
 * Schedules a one-time idle prewarm of the wasmoon LuaFactory when the loaded
 * database contains at least one Lua trigger, moving WASM instantiation +
 * `/lua/json.lua` fetch off the first chat-open critical path.
 */
export function prewarmLuaFactoryIfNeeded(db?: Pick<Database, 'characters' | 'modules' | 'personas'> | null): boolean {
    if (luaFactory || luaFactoryPromise || luaPrewarmScheduled) return false
    if (!databaseHasLuaTriggers(db ?? getDatabase())) return false
    luaPrewarmScheduled = true
    const run = () => {
        luaPrewarmScheduled = false
        void ensureLuaFactory().catch(() => {})
    }
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number }).requestIdleCallback
    if (typeof ric === 'function') {
        ric(run, { timeout: 2000 })
    } else {
        setTimeout(run, 100)
    }
    return true
}

async function getOrCreateEngineState(
    mode: string, 
    type: 'lua'|'py'
): Promise<ScriptingEngineState> {
    let engineState = ScriptingEngines.get(mode);
    if (engineState?.type === type) {
        ScriptingEngines.delete(mode)
        ScriptingEngines.set(mode, engineState)
        engineState.activeRuns += 1
        return engineState;
    }

    if (engineState) {
        ScriptingEngines.delete(mode)
        await retireEngineState(engineState)
    }
    
    let pendingCreation = pendingEngineCreations.get(mode);
    if (pendingCreation) {
        const pendingState = await pendingCreation
        if(pendingState.type !== type){
            return getOrCreateEngineState(mode, type)
        }
        pendingState.activeRuns += 1
        return pendingState
    }
    
    const creationPromise = Promise.resolve().then(() => {
        const engineState: ScriptingEngineState = {
            mutex: new Mutex(),
            activeRuns: 0,
            type: type,
        };
        return engineState;
    });
    
    pendingEngineCreations.set(mode, creationPromise);

    try {
        engineState = await creationPromise
        ScriptingEngines.set(mode, engineState)
        engineState.activeRuns += 1
        await evictIdleEngineStates()
        return engineState
    } finally {
        if(pendingEngineCreations.get(mode) === creationPromise){
            pendingEngineCreations.delete(mode)
        }
    }
}

async function disposeEngineState(engineState:ScriptingEngineState):Promise<void>{
    await engineState.mutex.runExclusive(async () => {
        if(engineState.type === 'lua'){
            engineState.engine?.global.close()
            engineState.engine = undefined
        }
        else{
            engineState.pyodide?.close()
            engineState.pyodide = undefined
        }
        engineState.code = undefined
        engineState.permissionFingerprint = undefined
        engineState.chat = undefined
        engineState.char = undefined
        engineState.stopSending = undefined
        engineState.setVar = undefined
        engineState.getVar = undefined
        engineState.ensureMutableMessages = undefined
        engineState.moduleId = undefined
    })
}

async function retireEngineState(engineState:ScriptingEngineState):Promise<void>{
    engineState.retired = true
    if(engineState.activeRuns === 0){
        await disposeEngineState(engineState)
    }
}

async function evictIdleEngineStates():Promise<void>{
    while(ScriptingEngines.size > MAX_SCRIPTING_ENGINES){
        let victim:[string, ScriptingEngineState] | undefined
        for(const entry of ScriptingEngines.entries()){
            if(entry[1].activeRuns === 0){
                victim = entry
                break
            }
        }
        if(!victim){
            return
        }
        const [mode, state] = victim
        ScriptingEngines.delete(mode)
        await disposeEngineState(state)
    }
}

async function releaseEngineState(engineState:ScriptingEngineState):Promise<void>{
    engineState.activeRuns = Math.max(0, engineState.activeRuns - 1)
    if(engineState.retired && engineState.activeRuns === 0){
        await disposeEngineState(engineState)
    }
    await evictIdleEngineStates()
}

export async function resetScriptingEngineCache():Promise<void>{
    const pending = [...pendingEngineCreations.values()]
    pendingEngineCreations.clear()
    const pendingStates = (await Promise.allSettled(pending))
        .flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
    const states = new Set([...ScriptingEngines.values(), ...pendingStates])
    ScriptingEngines.clear()
    observedLuaCapabilities.clear()
    await Promise.all([...states].map(retireEngineState))
}

function luaCodeWrapper(code:string){
    return `
json = require 'json'

function getChat(id, index)
    return json.decode(getChatMain(id, index))
end

function getFullChat(id)
    return json.decode(getFullChatMain(id))
end

function getRecentChats(id, count)
    return json.decode(getRecentChatsMain(id, count))
end

function setFullChat(id, value)
    setFullChatMain(id, json.encode(value))
end

function log(value)
    logMain(json.encode(value))
end

function getLoreBooks(id, search)
    return json.decode(getLoreBooksMain(id, search))
end


function loadLoreBooks(id)
    return json.decode(loadLoreBooksMain(id):await())
end

function LLM(id, prompt, useMultimodal, options)
    useMultimodal = useMultimodal or false
    options = options or {}
    return json.decode(LLMMain(id, json.encode(prompt), useMultimodal, json.encode(options)):await())
end

function axLLM(id, prompt, useMultimodal, options)
    useMultimodal = useMultimodal or false
    options = options or {}
    return json.decode(axLLMMain(id, json.encode(prompt), useMultimodal, json.encode(options)):await())
end

function getCharacterImage(id)
    return getCharacterImageMain(id):await()
end

function getPersonaImage(id)
    return getPersonaImageMain(id):await()
end

local editRequestFuncs = {}
local editDisplayFuncs = {}
local editInputFuncs = {}
local editOutputFuncs = {}

function listenEdit(type, func)
    if type == 'editRequest' then
        editRequestFuncs[#editRequestFuncs + 1] = func
        return
    end

    if type == 'editDisplay' then
        editDisplayFuncs[#editDisplayFuncs + 1] = func
        return
    end

    if type == 'editInput' then
        editInputFuncs[#editInputFuncs + 1] = func
        return
    end

    if type == 'editOutput' then
        editOutputFuncs[#editOutputFuncs + 1] = func
        return
    end

    throw('Invalid type')
end

function getState(id, name)
    local escapedName = "__"..name
    return json.decode(getChatVar(id, escapedName))
end

function setState(id, name, value)
    local escapedName = "__"..name
    setChatVar(id, escapedName, json.encode(value))
end

function setStateChanged(id, name, value)
    local escapedName = "__"..name
    return setChatVarChanged(id, escapedName, json.encode(value))
end

function async(callback)
    return function(...)
        local co = coroutine.create(callback)
        local safe, result = coroutine.resume(co, ...)

        return Promise.create(function(resolve, reject)
            local checkresult
            local step = function()
                if coroutine.status(co) == "dead" then
                    local send = safe and resolve or reject
                    return send(result)
                end

                safe, result = coroutine.resume(co)
                checkresult()
            end

            checkresult = function()
                if safe and result == Promise.resolve(result) then
                    result:finally(step)
                else
                    step()
                end
            end

            checkresult()
        end)
    end
end

function hasListenEdit(type)
    if type == 'editRequest' then
        return #editRequestFuncs > 0
    end

    if type == 'editDisplay' then
        return #editDisplayFuncs > 0
    end

    if type == 'editInput' then
        return #editInputFuncs > 0
    end

    if type == 'editOutput' then
        return #editOutputFuncs > 0
    end

    return false
end

callListenMain = async(function(type, id, value, meta)
    local realValue = json.decode(value)
    local realMeta = json.decode(meta)

    if type == 'editRequest' then
        for _, func in ipairs(editRequestFuncs) do
            realValue = func(id, realValue, realMeta)
        end
    end

    if type == 'editDisplay' then
        for _, func in ipairs(editDisplayFuncs) do
            realValue = func(id, realValue, realMeta)
        end
    end

    if type == 'editInput' then
        for _, func in ipairs(editInputFuncs) do
            realValue = func(id, realValue, realMeta)
        end
    end

    if type == 'editOutput' then
        for _, func in ipairs(editOutputFuncs) do
            realValue = func(id, realValue, realMeta)
        end
    end

    return json.encode(realValue)
end)

-- Fast path for string-valued listenEdit modes (editDisplay/editInput/editOutput):
-- passes JS strings directly into Lua without pure-Lua json.decode/json.encode.
callListenStringMain = async(function(editType, id, value, meta)
    local realValue = value
    local realMeta = json.decode(meta)

    if editType == 'editDisplay' then
        for _, func in ipairs(editDisplayFuncs) do
            realValue = func(id, realValue, realMeta)
        end
    elseif editType == 'editInput' then
        for _, func in ipairs(editInputFuncs) do
            realValue = func(id, realValue, realMeta)
        end
    elseif editType == 'editOutput' then
        for _, func in ipairs(editOutputFuncs) do
            realValue = func(id, realValue, realMeta)
        end
    elseif editType == 'editRequest' then
        for _, func in ipairs(editRequestFuncs) do
            realValue = func(id, realValue, realMeta)
        end
    end

    if type(realValue) == 'string' then
        return realValue
    end
    return nil
end)

${code}
`
}

export async function runLuaEditTrigger<T extends string|OpenAIChat[]>(char:character|simpleCharacterArgument, mode:string, content:T, meta?:object, target?:GenerationTarget):Promise<T>{
    switch(mode){
        case 'editinput':
            mode = 'editInput'
            break
        case 'editoutput':
            mode = 'editOutput'
            break
        case 'editdisplay':
            mode = 'editDisplay'
            break
        case 'editprocess':
            return content
    }

    try {
        let data = content
        const scope = target ? resolveGenerationTarget(getDatabase().characters, target) : undefined

        const triggers = char.triggerscript.map<triggerscript>((v) => ({
            ...v,
            lowLevelAccess: false
        })).concat(getModuleTriggers(scope ? { character: scope.character, chat: scope.chat } : undefined))
    
        let charSlot = 0
        const moduleSlots = new Map<string, number>()
        for(let trigger of triggers){
            if(trigger?.effect?.[0]?.type === 'triggerlua'){
                const slotIndex = trigger.moduleId
                    ? (moduleSlots.get(trigger.moduleId) ?? 0)
                    : charSlot++
                if(trigger.moduleId){
                    moduleSlots.set(trigger.moduleId, slotIndex + 1)
                }
                const code = trigger.effect[0].code
                if(!luaScriptMayHaveListenEdit(code, mode)){
                    continue
                }
                const runResult = await runScripted(code, {
                    char: char,
                    chat: scope?.chat,
                    lowLevelAccess: false,
                    mode: mode,
                    engineKey: buildTriggerEngineKey(mode, trigger, slotIndex, false),
                    data,
                    meta,
                    moduleId: trigger.moduleId,
                })
                data = runResult.res ?? data
            }
        }
        
    
        return data   
    } catch (error) {
        return content
    }
}

export async function runLuaButtonTrigger(char:character|simpleCharacterArgument, data:string, chat?:Chat):Promise<any>{
    return runLuaInteractionTrigger('button', char, data, chat)
}

export async function runLuaInteractionTrigger(type: 'button'|'form', char:character|simpleCharacterArgument, data:string, chat?:Chat, meta?:object):Promise<any>{
    const mode = type === 'button' ? 'onButtonClick' : 'onFormSubmit'
    let runResult
    try {
        const triggers = char.triggerscript.map<triggerscript>((v) => ({
            ...v,
            lowLevelAccess: char.type !== 'simple' ? char.lowLevelAccess ?? false : false
        })).concat(getModuleTriggers())

        let charSlot = 0
        const moduleSlots = new Map<string, number>()
        for(let trigger of triggers){
            if(trigger?.effect?.[0]?.type === 'triggerlua'){
                const slotIndex = trigger.moduleId
                    ? (moduleSlots.get(trigger.moduleId) ?? 0)
                    : charSlot++
                if(trigger.moduleId){
                    moduleSlots.set(trigger.moduleId, slotIndex + 1)
                }
                const code = trigger.effect[0].code
                if(!luaScriptMayHaveHandler(code, mode)){
                    continue
                }
                runResult = await runScripted(code, {
                    char: char,
                    chat,
                    lowLevelAccess: trigger.lowLevelAccess,
                    meta,
                    mode,
                    engineKey: buildTriggerEngineKey(mode, trigger, slotIndex, trigger.lowLevelAccess),
                    data: data,
                    moduleId: trigger.moduleId,
                })
            }
        }
    } catch (error) {
        throw(error)
    }
    return runResult   
}

class PyodideContext{
    worker: Worker;
    apis: Record<string, (...args:any[]) => any> = {};
    inited: boolean = false;
    constructor(){
        this.worker = new Worker(new URL('./pyworker.ts', import.meta.url), {
            type: 'module'
        })
        this.worker.onmessage = (event:MessageEvent) => {
            if(event.data.type === 'call'){
                const { function: func, args, callId } = event.data;
                if(this.apis[func]){
                    this.apis[func](...args).then((result) => {
                        this.worker.postMessage({
                            type: 'functionResult',
                            callId: callId,
                            result: result
                        });
                    }).catch((error) => {
                        this.worker.postMessage({
                            type: 'error',
                            error: error.message,
                            id: callId
                        });
                    });
                } else {
                    this.worker.postMessage({
                        type: 'error',
                        error: `Function ${func} not found`,
                        id: callId
                    });
                }
            }
        }
    }
    declareAPI(name:string, func:(...args:any[]) => any){
        this.apis[name] = func;
    }
    async init(code:string){
        if(this.inited){
            return;
        }
        const id = crypto.randomUUID();
        return new Promise<void>((resolve, reject) => {
            this.worker.onmessage = (event:MessageEvent) => {
                if(event.data.id !== id){
                    return
                }

                if(event.data.type === 'init'){
                    this.inited = true;
                    resolve();
                } else if(event.data.type === 'error'){
                    reject(new Error(event.data.error));
                }
            };
            this.worker.postMessage({
                type: 'init',
                code: code,
                id: id,
                moduleFunctions: Object.keys(this.apis)
            });
        });
    }
    async python(call:string){
        const id = crypto.randomUUID();
        return new Promise<any>((resolve, reject) => {
            this.worker.onmessage = (event:MessageEvent) => {
                if(event.data.id !== id){
                    return
                }

                if(event.data.type === 'python'){
                    resolve(event.data.call);
                } else if(event.data.type === 'error'){
                    reject(new Error(event.data.error));
                }
            };
            this.worker.postMessage({
                type: 'python',
                call: call,
                id: id
            });
        });
    }
    close(){
        this.worker.terminate();
    }
}
