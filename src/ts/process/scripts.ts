import { get } from "svelte/store";
import { preserveOocTurnMarker } from '../risubard/oocTurns';
import { CharEmotion, selectedCharID } from "../stores.svelte";
import { type character, type customscript, type Database, getDatabase, getCurrentCharacter, getCurrentChat } from "../storage/database.svelte";
import { downloadFile } from "../globalApi.svelte";
import { alertError, notifySuccess } from "../alert";
import { language } from "src/lang";
import { selectSingleFile } from "../util";
import { assetRegex, type CbsConditions, risuChatParser as risuChatParserOrg, type simpleCharacterArgument } from "../parser/parser.svelte";
import { getModuleAssets, getModuleRegexScripts } from "./modules";
import { HypaProcesser } from "./memory/hypamemory";
import { runLuaEditTrigger } from "./scriptings";
import { pluginV2 } from "../plugins/plugins.svelte";
import { runTrigger } from "./triggers";
import { resolveGenerationTarget, type GenerationTarget } from "./generationTarget";

const dreg = /{{data}}/g
const randomness = /\|\|\|/g

export type ScriptMode = 'editinput'|'editoutput'|'editprocess'|'editdisplay'

type pScript = {
    script: customscript,
    order: number
    actions: string[]
}

export async function processScript(char:character, data:string, mode:ScriptMode, cbsConditions:CbsConditions = {}, target?:GenerationTarget, requestSettings?:Database){
    return (await processScriptFull(char, data, mode, -1, cbsConditions, target, requestSettings)).data
}

export function exportRegex(s?:customscript[]){
    let db = getDatabase()
    const script = s ?? db.globalscript
    const data = Buffer.from(JSON.stringify({
        type: 'regex',
        data: script
    }), 'utf-8')
    downloadFile(`regexscript_export.json`,data)
    notifySuccess(language.successExport)
}

export async function importRegex(o?:customscript[]):Promise<customscript[]>{
    o = o ?? []
    const filedata = (await selectSingleFile(['json']))?.data
    if(!filedata){
        return o
    }
    let db = getDatabase()
    try {
        const imported= JSON.parse(Buffer.from(filedata).toString('utf-8'))
        if(imported.type === 'regex' && imported.data){
            const datas:customscript[] = imported.data
            const script = o
            for(const data of datas){
                script.push(data)
            }
            return o
        }
        else{
            alertError("File invaid or corrupted")
        }

    } catch (error) {
        alertError(error)
    }
    return o
}

let bestMatchCache = new Map<string, string>()
let processScriptCache = new Map<string, string>()
const compiledRegexCache = new Map<string, RegExp>()
const MAX_COMPILED_REGEX_CACHE = 512
const parsedScriptMetaCache = new WeakMap<customscript, {
    sourceFlag: string | undefined
    strippedFlag: string | undefined
    order: number
    actions: string[]
}>()
const scriptSignatureHashCache = new WeakMap<customscript, {
    inStr: string
    outStr: string
    flag: string | undefined
    ableFlag: boolean
    hash: string
}>()

function hashScriptString(str: string): string {
    let h1 = 0x811c9dc5
    let h2 = 0x01000193
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i)
        h1 = Math.imul(h1 ^ c, 0x01000193)
        h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b)
    }
    return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}_${str.length}`
}

function getStaticScriptSigHash(script: customscript): string {
    const inStr = script.in ?? ''
    const outStr = script.out ?? ''
    const flag = script.flag
    const ableFlag = Boolean(script.ableFlag)
    const cached = scriptSignatureHashCache.get(script)
    if (
        cached
        && cached.inStr === inStr
        && cached.outStr === outStr
        && cached.flag === flag
        && cached.ableFlag === ableFlag
    ) {
        return cached.hash
    }
    const hash = hashScriptString(`${inStr}|||${outStr}|||${flag ?? ''}|||${ableFlag ? 1 : 0}`)
    scriptSignatureHashCache.set(script, { inStr, outStr, flag, ableFlag, hash })
    return hash
}

function generateScriptCacheKey(scripts: customscript[], data: string, mode: ScriptMode, chatID = -1, cbsConditions: CbsConditions = {}, characterId = '', chat?: import('../storage/database.svelte').Chat, db?:Database, chara?:character) {
    let scriptSig = ''
    for (const script of scripts) {
        if(script.type !== mode){
            continue
        }
        if (script.flag?.includes('<cbs>')) {
            scriptSig += `${hashScriptString(risuChatParser(script.in, { chatID: chatID, cbsConditions, chat, db, chara }))}|${getStaticScriptSigHash(script)};`
        } else {
            scriptSig += `${getStaticScriptSigHash(script)};`
        }
    }
    return `${mode}|${characterId}|${chat?.id ?? ''}|${chatID}|${hashScriptString(data)}|${hashScriptString(scriptSig)}`
}

function cacheScript(hash:string, result:string){
    processScriptCache.set(hash, result)

    if(processScriptCache.size > 1000){
        processScriptCache.delete(processScriptCache.keys().next().value)
    }

}

function getScriptCache(hash:string){
    return processScriptCache.get(hash)
}

function compileScriptRegex(input:string, flag:string):RegExp|null{
    const key = `${flag}\u0000${input}`
    const cached = compiledRegexCache.get(key)
    if(cached){
        cached.lastIndex = 0
        return cached
    }
    try{
        const compiled = new RegExp(input, flag)
        if(compiledRegexCache.size >= MAX_COMPILED_REGEX_CACHE){
            const oldestKey = compiledRegexCache.keys().next().value
            if(oldestKey !== undefined) compiledRegexCache.delete(oldestKey)
        }
        compiledRegexCache.set(key, compiled)
        return compiled
    }
    catch{
        return null
    }
}

export function resetScriptCache(){
    processScriptCache = new Map()
    compiledRegexCache.clear()
}

export async function processScriptFull(char:character|simpleCharacterArgument, data:string, mode:ScriptMode, chatID = -1, cbsConditions:CbsConditions = {}, target?:GenerationTarget, requestSettings?:Database){
    const result = await processScriptFullInternal(char, data, mode, chatID, cbsConditions, target, requestSettings)
    if (mode === 'editoutput') result.data = preserveOocTurnMarker(data, result.data)
    return result
}

async function processScriptFullInternal(char:character|simpleCharacterArgument, data:string, mode:ScriptMode, chatID = -1, cbsConditions:CbsConditions = {}, target?:GenerationTarget, requestSettings?:Database){
    const db = requestSettings ?? getDatabase()
    let emoChanged = false
    const scoped = target ? resolveGenerationTarget(getDatabase().characters, target) : undefined
    const targetChat = scoped?.chat
    const parserCharacter = char.type === 'character' ? char : undefined
    // Each parse is a sibling operation. The parser mutates callStack on its
    // options, so reusing one object makes sequential regex rules look recursive.
    const parserOptions = () => ({ chara: parserCharacter, chat: targetChat, chatID, cbsConditions, db })
    data = await runLuaEditTrigger(char, mode, data, { index:chatID }, target)

    if(mode === 'editdisplay'){
        const currentChar = getCurrentCharacter()
        if(currentChar){
            try{
                const perf = performance.now()
                const d = await runTrigger(currentChar, 'display', {
                    chat: getCurrentChat(),
                    displayMode: true,
                    displayData: data
                })
    
                data = d?.displayData ?? data
                if (d) {
                    console.log('Trigger time', performance.now() - perf)
                }
            }
            catch(e){
                console.error(e)
            }
        }
    }

    if(pluginV2[mode].size > 0){
        for(const plugin of pluginV2[mode]){
            const res = await plugin(data)
            if(res !== null && res !== undefined){
                data = res
            }
        }
    }

    const assetOrInlayCbsPrefixRe = /^(?:raw|path|img|image|video|audio|bgm|bg|emotion|asset|video-img|source|inlay|inlayed|inlayeddata)::/
    const legacyAngleCbsRe = /<(?:user|char|bot)>/i
    const hasParserCbsSyntax = (text: string): boolean => {
        if (!text) return false
        if (text.includes('{#') || legacyAngleCbsRe.test(text)) {
            return true
        }
        let idx = text.indexOf('{{')
        while (idx !== -1) {
            const afterOpen = idx + 2
            const close = text.indexOf('}}', afterOpen)
            if (close === -1) {
                return true
            }
            const inner = text.slice(afterOpen, close)
            if (!assetOrInlayCbsPrefixRe.test(inner) || inner.includes('{')) {
                return true
            }
            idx = text.indexOf('{{', close + 2)
        }
        return false
    }

    const parseScriptCBS = (text: string): string => {
        if (!hasParserCbsSyntax(text)) {
            return text
        }
        let current = text
        for (let pass = 0; pass < 5; pass++) {
            const next = risuChatParser(current, parserOptions())
            if (next === current || !hasParserCbsSyntax(next)) {
                return next
            }
            current = next
        }
        return current
    }

    data = parseScriptCBS(data)
    const scripts = (db.presetRegex ?? []).concat(char.customscript).concat(getModuleRegexScripts(scoped ? { character: scoped.character, chat: scoped.chat } : undefined))
    const hasMatchingScripts = scripts.some((s) => s?.type === mode)
    const needsDynamicAssets = Boolean(
        db.dynamicAssets
        && (char.type === 'simple' || char.type === 'character')
        && char.additionalAssets
        && char.additionalAssets.length > 0
        && !((!db.dynamicAssetsEditDisplay && mode === 'editdisplay') || mode === 'editinput' || mode === 'editprocess')
    )
    if (!hasMatchingScripts && !needsDynamicAssets) {
        return { data, emoChanged }
    }
    const skipCache = Boolean(targetChat?.isStreaming && mode === 'editoutput')
    const hash = skipCache
        ? ''
        : generateScriptCacheKey(scripts, data, mode, chatID, cbsConditions, char.chaId, targetChat, db, parserCharacter)
    if (!skipCache) {
        const cached = getScriptCache(hash)
        if(cached !== undefined){
            return {data: cached, emoChanged: false}
        }
    }
    
    if(scripts.length === 0 && !needsDynamicAssets){
        if (!skipCache) cacheScript(hash, data)
        return {data, emoChanged}
    }
    function executeScript(pscript:pScript){
        const script = pscript.script
        
        if(script.in === ''){
            return
        }

        if(script.type === mode){

            let outScript2 = script.out.replaceAll("$n", "\n")
            let outScript = outScript2.replace(dreg, "$&")
            let flag = 'g'
            if(script.ableFlag){
                flag = script.flag || 'g'
            }
            if(outScript.startsWith('@@move_top') || outScript.startsWith('@@move_bottom') || pscript.actions.includes('move_top') || pscript.actions.includes('move_bottom')){
                flag = flag.replace('g', '') //temperary fix
            }
            if(outScript.endsWith('>') && !pscript.actions.includes('no_end_nl')){
                outScript += '\n'
            }
            //remove unsupported flag
            flag = flag.trim().replace(/[^dgimsuvy]/g, '')

            //remove repeated flags
            flag = flag.split('').filter((v, i, a) => a.indexOf(v) === i).join('')
            
            if(flag.length === 0){
                flag = 'u'
            }

            let input = script.in
            if(pscript.actions.includes('cbs')){
                input = risuChatParser(input, parserOptions())
            }

            const reg = compileScriptRegex(input, flag)
            if(!reg){
                return
            }
            reg.lastIndex = 0
            if(outScript.startsWith('@@') || pscript.actions.length > 0){
                if(reg.test(data)){
                    reg.lastIndex = 0
                    if(outScript.startsWith('@@emo ')){
                        const emoName = script.out.substring(6).trim()
                        let charemotions = get(CharEmotion)
                        let tempEmotion = charemotions[char.chaId]
                        if(!tempEmotion){
                            tempEmotion = []
                        }
                        if(tempEmotion.length > 4){
                            tempEmotion.splice(0, 1)
                        }
                        if(char.type !== 'simple'){
                            for(const emo of char.emotionImages){
                                if(emo[0] === emoName){
                                    const emos:[string, string,number] = [emo[0], emo[1], Date.now()]
                                    tempEmotion.push(emos)
                                    charemotions[char.chaId] = tempEmotion
                                    CharEmotion.set(charemotions)
                                    emoChanged = true
                                    break
                                }
                            }
                        }
                    }
                    else if((outScript.startsWith('@@inject') || pscript.actions.includes('inject')) && chatID !== -1){
                        const chat = target ? resolveGenerationTarget(getDatabase().characters, target).chat : getCurrentChat()
                        if (chat?.message[chatID]) chat.message[chatID].data = data
                        const replaced = data.replace(reg, "")
                        if(replaced !== data){
                            data = parseScriptCBS(replaced)
                        }
                    }
                    else if(
                        outScript.startsWith('@@move_top') || outScript.startsWith('@@move_bottom') ||
                        pscript.actions.includes('move_top') || pscript.actions.includes('move_bottom')
                    ){
                        const beforeMove = data
                        const isGlobal = flag.includes('g')
                        const matchAll = isGlobal ? data.matchAll(reg) : [data.match(reg)]
                        data = data.replace(reg, "")
                        for(const matched of matchAll){
                            if(matched){
                                const inData = matched[0]
                                let out = outScript.replace('@@move_top ', '').replace('@@move_bottom ', '')
                                    .replace(/(?<!\$)\$[0-9]+/g, (v)=>{
                                        const index = parseInt(v.substring(1))
                                        if(index < matched.length){
                                            return matched[index]
                                        }
                                        return v
                                    })
                                    .replace(/\$\&/g, inData)
                                    .replace(/(?<!\$)\$<([^>]+)>/g, (v) => {
                                        const groupName = parseInt(v.substring(2, v.length - 1))
                                        if(matched.groups && matched.groups[groupName]){
                                            return matched.groups[groupName]
                                        }
                                        return v
                                    })
                                if(outScript.startsWith('@@move_top') || pscript.actions.includes('move_top')){
                                    data = out + '\n' +data
                                }
                                else{
                                    data = data + '\n' + out
                                }
                            }
                        }
                        if(data !== beforeMove){
                            data = parseScriptCBS(data)
                        }
                    }
                    else{
                        const replaced = data.replace(reg, outScript)
                        if(replaced !== data){
                            data = parseScriptCBS(replaced)
                        }
                    }
                }
                else{
                    if((outScript.startsWith('@@repeat_back') || pscript.actions.includes('repeat_back'))  && chatID !== -1){
                        const v = outScript.split(' ', 2)[1]
                        const resolved = target ? resolveGenerationTarget(getDatabase().characters, target) : undefined
                        const selchar = resolved?.character ?? getDatabase().characters[get(selectedCharID)]
                        const chat = resolved?.chat ?? selchar.chats[selchar.chatPage]
                        if (!chat.message[chatID]) return
                        let lastChat = chat.fmIndex === -1 ? selchar.firstMessage : selchar.alternateGreetings[chat.fmIndex]
                        let pointer = chatID - 1
                        while(pointer >= 0){
                            if(chat.message[pointer].role === chat.message[chatID].role){
                                lastChat = chat.message[pointer].data
                                break
                            }
                            pointer--
                        }

                        const r = lastChat.match(reg)
                        if(!r){
                            return
                        }
                        if(!v){
                            data = data + r[0]
                        }
                        else if(r[0]){
                            switch(v){
                                case 'end':
                                    data = data + r[0]
                                    break
                                case 'start':
                                    data = r[0] + data
                                    break
                                case 'end_nl':
                                    data = data + "\n" + r[0]
                                    break
                                case 'start_nl':
                                    data = r[0] + "\n" + data
                                    break
                            }

                        }                        
                    }
                }
            }
            else{
                const replaced = data.replace(reg, outScript)
                if(replaced !== data){
                    data = parseScriptCBS(replaced)
                }
            }
        }
    }

    let parsedScripts:pScript[] = []
    let orderChanged = false
    for (const script of scripts){
        if(script.type !== mode){
            continue
        }
        if(script.ableFlag && script.flag?.includes('<')){
            let metaEntry = parsedScriptMetaCache.get(script)
            if(!metaEntry || metaEntry.sourceFlag !== script.flag){
                const rregex = /<(.+?)>/g
                let order = 0
                const actions:string[] = []
                const strippedFlag = script.flag.replace(rregex, (v:string, p1:string) => {
                    const meta = p1.split(',').map((m) => m.trim())
                    for(const m of meta){
                        if(m.startsWith('order ')){
                            order = parseInt(m.substring(6))
                        }
                        else{
                            actions.push(m)
                        }
                    }
                    return ''
                })
                metaEntry = { sourceFlag: script.flag, strippedFlag, order, actions }
                parsedScriptMetaCache.set(script, metaEntry)
            }
            if(metaEntry.order !== 0){
                orderChanged = true
            }
            parsedScripts.push({
                script: { ...script, flag: metaEntry.strippedFlag },
                order: metaEntry.order,
                actions: metaEntry.actions
            })
            continue
        }
        parsedScripts.push({
            script,
            order: 0,
            actions: []
        })
    }

    if(orderChanged){
        parsedScripts.sort((a, b) => b.order - a.order) //sort by order
    }
    for (const script of parsedScripts){
        try {
            executeScript(script)            
        } catch (error) {
            console.error(error)
        }
    }

    

    if(db.dynamicAssets && (char.type === 'simple' || char.type === 'character') && char.additionalAssets && char.additionalAssets.length > 0){
        if((!db.dynamicAssetsEditDisplay && mode === 'editdisplay')
            || mode === 'editinput' || mode === 'editprocess'){
            if (!skipCache) cacheScript(hash, data)
            return {data, emoChanged}
        }
        const assetNames = char.additionalAssets.map((v) => v[0])

        const moduleAssets = getModuleAssets()
        if(moduleAssets.length > 0){
            for(const asset of moduleAssets){
                assetNames.push(asset[0])
            }
        }

        const matches = [...data.matchAll(assetRegex)]
        if(matches.length > 0){
            const assetNameSet = new Set(assetNames)
            let processer: HypaProcesser | null = null

            for(const match of matches){
                const type = match[1]
                const assetName = match[2]
                const cacheKey = char.chaId + '::' + assetName
                if(type !== 'emotion' && type !== 'source'){
                    if(bestMatchCache.has(cacheKey)){
                        data = data.replaceAll(match[0], `{{${type}::${bestMatchCache.get(cacheKey)}}}`)
                    }
                    else if(!assetNameSet.has(assetName)){
                        if(!processer){
                            processer = new HypaProcesser()
                            await processer.addText(assetNames)
                        }
                        const searched = await processer.similaritySearch(assetName)
                        const bestMatch = searched[0]
                        if(bestMatch){
                            data = data.replaceAll(match[0], `{{${type}::${bestMatch}}}`)
                            bestMatchCache.set(cacheKey, bestMatch)
                        }
                    }
                }
            }
        }
    }

    if (!skipCache) cacheScript(hash, data)

    return {data, emoChanged}
}


const rgx = /(?:{{|<)(.+?)(?:}}|>)/gm
export const risuChatParser = risuChatParserOrg
