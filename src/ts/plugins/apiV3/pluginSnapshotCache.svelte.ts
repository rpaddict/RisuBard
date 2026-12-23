import { untrack } from 'svelte'
import { get } from 'svelte/store'
import { DBState, selectedCharID } from 'src/ts/stores.svelte'
import { deepTouch } from 'src/ts/gui/deepTouch.svelte'
import { fastSnapshot, markNoTransferables, NO_TRANSFERABLES_SYMBOL } from 'src/ts/gui/fastSnapshot.svelte'
import { generationStates } from 'src/ts/process/generationState'

type CachedModuleEntry = {
    snap: any
    assetsRef: unknown
    assetsLen: number
}

type CachedCharacterEntry = {
    snap: any
    name: unknown
    chatPage: unknown
    lastInteraction: unknown
    chatsRef: unknown
    chatsLen: number
    additionalAssetsRef: unknown
    additionalAssetsLen: number
    emotionImagesRef: unknown
    emotionImagesLen: number
}

let moduleCache = new WeakMap<object, CachedModuleEntry>()
let watchedModules = new WeakSet<object>()
let characterCache = new WeakMap<object, CachedCharacterEntry>()
let lastSelectedCharId = -1
let watcherStarted = false
const externalModuleWatcher = $state({ active: false })

export function setExternalModuleSnapshotWatcherActive(active: boolean) {
    externalModuleWatcher.active = active
}

function ensureWatcherStarted() {
    if (watcherStarted) return
    watcherStarted = true

    selectedCharID.subscribe((nextId) => {
        if (lastSelectedCharId !== nextId) {
            const prevChar = untrack(() => DBState?.db?.characters?.[lastSelectedCharId])
            if (prevChar && typeof prevChar === 'object') {
                characterCache.delete(prevChar)
            }
            const nextChar = untrack(() => DBState?.db?.characters?.[nextId])
            if (nextChar && typeof nextChar === 'object') {
                characterCache.delete(nextChar)
            }
            lastSelectedCharId = nextId
        }
    })

    $effect.root(() => {
        $effect(() => {
            if (externalModuleWatcher.active) {
                return
            }
            const modules = DBState?.db?.modules
            if (!Array.isArray(modules)) {
                moduleCache = new WeakMap()
                return
            }
            const len = modules.length
            for (let i = 0; i < len; i++) {
                const mod = modules[i]
                if (!mod || typeof mod !== 'object') continue
                let initialized = false
                $effect(() => {
                    const keys = Object.keys(mod)
                    for (let k = 0; k < keys.length; k++) {
                        const key = keys[k]
                        if (key === 'assets') {
                            const assets = (mod as any).assets
                            if (Array.isArray(assets)) {
                                assets.length
                            }
                        } else {
                            deepTouch((mod as any)[key])
                        }
                    }
                    watchedModules.add(mod)
                    if (!initialized) {
                        initialized = true
                        return
                    }
                    moduleCache.delete(mod)
                })
            }
        })
    })
}

export function invalidateModuleSnapshotCache(mod?: object) {
    if (mod && typeof mod === 'object') {
        moduleCache.delete(mod)
        return
    }
    moduleCache = new WeakMap()
}

export function invalidateCharacterSnapshotCache(char?: object) {
    if (char && typeof char === 'object') {
        characterCache.delete(char)
        return
    }
    characterCache = new WeakMap()
}

function getActiveGeneratingChatIds(): Set<string> | null {
    const states = get(generationStates)
    if (!states || states.size === 0) return null
    return new Set(states.keys())
}

function characterHasActiveGeneration(char: any, activeGenChatIds: Set<string> | null): boolean {
    if (!activeGenChatIds || !Array.isArray(char?.chats)) return false
    for (let i = 0; i < char.chats.length; i++) {
        const chatId = char.chats[i]?.id
        if (chatId && activeGenChatIds.has(chatId)) {
            return true
        }
    }
    return false
}

function snapshotModulesForPlugin(modules: any): any {
    if (!Array.isArray(modules) || modules !== untrack(() => DBState?.db?.modules)) {
        return fastSnapshot(modules)
    }
    ensureWatcherStarted()
    return untrack(() => {
        const len = modules.length
        const out = new Array(len)
        let allNoTransferables = true
        for (let i = 0; i < len; i++) {
            const mod = modules[i]
            if (!mod || typeof mod !== 'object') {
                out[i] = mod
                continue
            }
            const assetsRef = (mod as any).assets
            const assetsLen = Array.isArray(assetsRef) ? assetsRef.length : -1
            const cached = moduleCache.get(mod)
            if (cached && cached.assetsRef === assetsRef && cached.assetsLen === assetsLen) {
                out[i] = cached.snap
            } else {
                const snap = fastSnapshot(mod)
                if (externalModuleWatcher.active || watchedModules.has(mod)) {
                    moduleCache.set(mod, { snap, assetsRef, assetsLen })
                }
                out[i] = snap
            }
            if (out[i] && typeof out[i] === 'object' && !(NO_TRANSFERABLES_SYMBOL in out[i])) {
                allNoTransferables = false
            }
        }
        if (allNoTransferables) {
            markNoTransferables(out)
        }
        return out
    })
}

function snapshotCharactersForPlugin(characters: any): any {
    if (!Array.isArray(characters) || characters !== untrack(() => DBState?.db?.characters)) {
        return fastSnapshot(characters)
    }
    ensureWatcherStarted()
    const selectedId = get(selectedCharID)
    const activeGenChatIds = getActiveGeneratingChatIds()
    return untrack(() => {
        const len = characters.length
        const out = new Array(len)
        let allNoTransferables = true
        for (let i = 0; i < len; i++) {
            const char = characters[i]
            if (!char || typeof char !== 'object') {
                out[i] = char
                continue
            }
            const isActive = i === selectedId || characterHasActiveGeneration(char, activeGenChatIds)
            if (isActive) {
                characterCache.delete(char)
                out[i] = fastSnapshot(char)
            } else {
                const chatsRef = char.chats
                const chatsLen = Array.isArray(chatsRef) ? chatsRef.length : -1
                const additionalAssetsRef = char.additionalAssets
                const additionalAssetsLen = Array.isArray(additionalAssetsRef) ? additionalAssetsRef.length : -1
                const emotionImagesRef = char.emotionImages
                const emotionImagesLen = Array.isArray(emotionImagesRef) ? emotionImagesRef.length : -1
                const cached = characterCache.get(char)
                if (
                    cached
                    && cached.name === char.name
                    && cached.chatPage === char.chatPage
                    && cached.lastInteraction === char.lastInteraction
                    && cached.chatsRef === chatsRef
                    && cached.chatsLen === chatsLen
                    && cached.additionalAssetsRef === additionalAssetsRef
                    && cached.additionalAssetsLen === additionalAssetsLen
                    && cached.emotionImagesRef === emotionImagesRef
                    && cached.emotionImagesLen === emotionImagesLen
                ) {
                    out[i] = cached.snap
                } else {
                    const snap = fastSnapshot(char)
                    characterCache.set(char, {
                        snap,
                        name: char.name,
                        chatPage: char.chatPage,
                        lastInteraction: char.lastInteraction,
                        chatsRef,
                        chatsLen,
                        additionalAssetsRef,
                        additionalAssetsLen,
                        emotionImagesRef,
                        emotionImagesLen,
                    })
                    out[i] = snap
                }
            }
            if (out[i] && typeof out[i] === 'object' && !(NO_TRANSFERABLES_SYMBOL in out[i])) {
                allNoTransferables = false
            }
        }
        if (allNoTransferables) {
            markNoTransferables(out)
        }
        return out
    })
}

export function snapshotDatabaseFieldForPlugin(key: string, value: any): any {
    if (key === 'modules') {
        return snapshotModulesForPlugin(value)
    }
    if (key === 'characters') {
        return snapshotCharactersForPlugin(value)
    }
    return fastSnapshot(value)
}
