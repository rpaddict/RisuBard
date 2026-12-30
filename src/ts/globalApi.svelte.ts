import { changeFullscreen, checkNullish, sleep } from "./util"
import { v4 as uuidv4, v4 } from 'uuid';
import { tick } from "svelte";
import { get, fromStore } from "svelte/store";
import { generationStates } from './process/generationState';
import { createGenerationSaveTracker } from './storage/generationSaveTracking';
import streamSaver from 'streamsaver';
import { setDatabase, type Database, defaultSdDataFunc, getDatabase, appVer, nodeOnlyVer, getCurrentCharacter, loadChatBindings, syncActiveBotPresetFromMirror, syncActiveThemePresetFromMirror } from "./storage/database.svelte";
import { checkRisuUpdate } from "./update";
import { MobileGUI, botMakerMode, selectedCharID, loadedStore, DBState, LoadingStatusState, selIdState, ReloadGUIPointer, bodyIntercepterStore, loadingOverlayStore, chatDeselected } from "./stores.svelte";
import { loadPlugins } from "./plugins/plugins.svelte";
import { alertConfirm, alertConfirmMulti, alertError, alertMd, alertSelect, alertTOS, waitAlert, notifySuccess, notifyError, notifyInfo } from "./alert";
import { hasher } from "./parser/parser.svelte";
import { characterURLImport, hubURL } from "./characterCards";
import { defaultJailbreak, defaultMainPrompt, oldJailbreak, oldMainPrompt } from "./storage/defaultPrompts";
import { decodeRisuSave, encodeRisuSaveLegacy, findDangerousChatOps, RisuSaveEncoder, RisuSavePatcher, type toSaveType } from "./storage/risuSave";
import { isHydrating, saveChatToServer, ensureChatHydrated, chatToStub, classifyChat, convertStubsToPlaceholders } from "./storage/chatStorage";
import { AutoStorage } from "./storage/autoStorage";
import { ConflictError, type PersistWarning } from "./storage/nodeStorage";
import type { DestructiveWriteConfirmation } from "./storage/canonicalConflict";
import { supportsPatchSync } from "./platform";
import { updateAnimationSpeed } from "./gui/animation";
import { updateColorScheme, updateTextThemeAndCSS } from "./gui/colorscheme";
import { language } from "src/lang";
import { startObserveDom } from "./observer.svelte";
import { updateGuisize } from "./gui/guisize";
import { deepTouch } from "./gui/deepTouch.svelte";
import { invalidateCharacterSnapshotCache, invalidateModuleSnapshotCache, setExternalModuleSnapshotWatcherActive } from "./plugins/apiV3/pluginSnapshotCache.svelte";
import { updateLorebooks } from "./characters";
import { initMobileGesture } from "./hotkey";
import { moduleUpdate } from "./process/modules";
import { isLocalNetworkUrl } from "./network/localNetwork";
import { reportActiveChat } from "./activeChatSync";
import { decodeProxyJobWsChunk, formatProxyStreamErrorMessage, parseProxyJobWsEvent } from "./network/proxyJobWs";
import {
    createRequestLogScope, recordRequestLog, fetchRequestLogs,
    type RequestLogCategory, type RequestLogSource, type RequestLogRoute,
} from "./requestLog";
import { defaultRequestPurpose, type RequestPurpose } from './requestPurpose'
import { collectDatabaseAssetReferences } from './storage/assetRefs'
import { claimSaveDbRuntime } from './storage/saveDbRuntime'
import { createCanonicalSaveConflict } from './storage/canonicalSaveConflict'
import { createSessionHandoff } from './storage/sessionHandoff'
import { createIncrementedCopyDisplayName, hasDisplayNameCollision } from './displayName'
import { applyLiveFileSnapshot, createLiveFileRefresh, createLiveFileSignalRefresh, type LiveFileConflict, type LiveChatMetadataBaseline, type LiveFileSnapshot } from './storage/liveFileSync'
import { requestExternalChangeDecision, closeExternalChangeReview, dismissExternalChangeReview, externalChangeReview } from './storage/externalChangeReview.svelte'
import { reloadWithoutUnloadPrompt } from '../preload'

export const forageStorage = new AutoStorage()

let refreshLiveFilesImpl: (() => Promise<void>) | null = null
export async function refreshLiveFiles() {
    await refreshLiveFilesImpl?.()
}
// Merges a server metadata snapshot into the open tab; set while the save runtime runs.
let applyLiveSnapshotImpl: ((snapshot: LiveFileSnapshot, etag: string | null | undefined) => Promise<void>) | null = null

// Keep recovery available even when browser storage is full or unavailable.
export const liveFileConflictRecovery: { time: string, conflicts: LiveFileConflict[] }[] = []

import { downloadFile } from './downloadFile'
export { downloadFile }

const swFileSrcCache = new Map<string, string | Promise<string>>()
const dataUrlFileCache = new Map<string, string | Promise<string>>()
const nodeFileSrcCache = new Map<string, string>()

export function clearFileSrcCaches() {
    swFileSrcCache.clear()
    dataUrlFileCache.clear()
    nodeFileSrcCache.clear()
}

/**
 * Synchronous URL lookup for Node server mode (`__NODE__`).
 * Returns null in non-Node environments where async storage/SW lookup is required.
 */
export function getFileSrcSync(loc: string): string | null {
    if (!(globalThis as any).__NODE__) {
        return null
    }
    let cached = nodeFileSrcCache.get(loc)
    if (cached === undefined) {
        cached = `/api/asset/${Buffer.from(loc, 'utf-8').toString('hex')}`
        nodeFileSrcCache.set(loc, cached)
    }
    return cached
}

let pathCache: { [key: string]: string } = {}
let checkedPaths: string[] = []

function buildTimeoutSignal(signal: AbortSignal | undefined, timeoutMs: number | undefined) {
    if (!timeoutMs || timeoutMs <= 0) {
        return {
            signal,
            cleanup: () => {}
        }
    }

    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)

    if (signal) {
        if (signal.aborted) {
            controller.abort()
        } else {
            signal.addEventListener('abort', () => controller.abort(), { once: true })
        }
    }

    return {
        signal: controller.signal,
        cleanup: () => clearTimeout(timeoutId)
    }
}

/**
 * Gets the source URL of a file.
 * 
 * @param {string} loc - The location of the file.
 * @returns {Promise<string>} - A promise that resolves to the source URL of the file.
 */
export async function getFileSrc(loc: string) {
    // NodeOnly: return a direct server URL instead of fetching + base64-encoding.
    // The browser will cache the response using HTTP Cache-Control headers,
    // so repeated renders (sidebar, chat) cost zero network after first load.
    const syncSrc = getFileSrcSync(loc)
    if (syncSrc !== null) {
        return syncSrc
    }
    try {
        if (usingSw) {
            const cached = swFileSrcCache.get(loc)
            if (cached !== undefined) {
                return await cached
            }
            const encoded = Buffer.from(loc, 'utf-8').toString('hex')
            const pending = (async () => {
                try {
                    const hasCache: boolean = (await (await fetch("/sw/check/" + encoded)).json()).able
                    if (!hasCache) {
                        const f: Uint8Array = await forageStorage.getItem(loc) as unknown as Uint8Array
                        await fetch("/sw/register/" + encoded, {
                            method: "POST",
                            body: f as any
                        })
                    }
                    const url = "/sw/img/" + encoded
                    swFileSrcCache.set(loc, url)
                    return url
                } catch (error) {
                    swFileSrcCache.delete(loc)
                    throw error
                }
            })()
            swFileSrcCache.set(loc, pending)
            return await pending
        }
        else {
            const cached = dataUrlFileCache.get(loc)
            if (cached !== undefined) {
                return await cached
            }
            const pending = (async () => {
                try {
                    const f: Uint8Array = await forageStorage.getItem(loc) as unknown as Uint8Array
                    const dataUrl = `data:image/png;base64,${Buffer.from(f).toString('base64')}`
                    dataUrlFileCache.set(loc, dataUrl)
                    return dataUrl
                } catch (error) {
                    dataUrlFileCache.delete(loc)
                    throw error
                }
            })()
            dataUrlFileCache.set(loc, pending)
            return await pending
        }
    } catch (error) {
        console.error(error)
        return ''
    }
}

/**
 * Reads an image file and returns its data.
 * 
 * @param {string} data - The path to the image file.
 * @returns {Promise<Uint8Array>} - A promise that resolves to the data of the image file.
 */
export async function readImage(data: string) {
    return (await forageStorage.getItem(data) as unknown as Uint8Array)
}

/**
 * Saves an asset file with the given data, custom ID, and file name.
 * 
 * @param {Uint8Array} data - The data of the asset file.
 * @param {string} [customId=''] - The custom ID for the asset file.
 * @param {string} [fileName=''] - The name of the asset file.
 * @returns {Promise<string>} - A promise that resolves to the path of the saved asset file.
 */
export async function saveAsset(data: Uint8Array, customId: string = '', fileName: string = '', transaction?: import('./storage/importTransaction').ImportTransaction) {
    let id = ''
    if (customId !== '') {
        id = customId
    }
    else {
        try {
            id = await hasher(data)
        } catch (error) {
            id = uuidv4()
        }
    }
    let fileExtension: string = 'png'
    if (fileName && fileName.split('.').length > 0) {
        fileExtension = fileName.split('.').pop()
    }
    let form = `assets/${id}.${fileExtension}`
    if (transaction) {
        await transaction.write([{ key: form, value: data }])
        return form
    }
    const replacer = await forageStorage.setItem(form, data)
    if (replacer) {
        return replacer
    }
    return form
}

/**
 * Loads an asset file with the given ID.
 * 
 * @param {string} id - The ID of the asset file to load.
 * @returns {Promise<Uint8Array>} - A promise that resolves to the data of the loaded asset file.
 */
export async function loadAsset(id: string) {
    return await forageStorage.getItem(id) as unknown as Uint8Array
}

let lastSave = ''
export let saving = $state({
    state: false
})

export let externalEditMode = $state({
    active: false,
    busy: false,
})

/**
 * Saves the current state of the database.
 * 
 * @returns {Promise<void>} - A promise that resolves when the database has been saved.
 */
export let requiresFullEncoderReload = $state({
    state: false
})

let requestImmediateSaveImpl: ((options?: {
    forceFullWrite?: boolean
    flushServer?: boolean | 'canonical' | 'canonical-background'
    // Waits for the flush without the write timeout; abort to stop waiting.
    flushSignal?: AbortSignal
    rejectOnFailure?: boolean
}) => Promise<void> | void) = () => {}
let trackChatForSaveImpl: (chaId: string, chatId: string) => void = () => {}
let trackCharacterForSaveImpl: (chaId: string) => void = () => {}
let patchSyncBaseline: Database | null = null

// Surfaces server-side persist failures (Stage 1 visibility — see issues.md).
// The same failure is re-attached on every patch response until cleared, so we
// dedupe by timestamp to fire one toast per distinct failure event.
let lastShownPersistWarningTs = 0

function showPersistWarningOnce(warning: PersistWarning) {
    if (warning.timestamp <= lastShownPersistWarningTs) return
    lastShownPersistWarningTs = warning.timestamp

    // Stub-flag-loss is the chat-data corruption guard firing at the disk
    // boundary — this means the persist was REFUSED, not that the save was
    // safely re-routed. Show the dedicated "save aborted" toast so the user
    // knows their latest changes may not be on disk yet.
    if (warning.source && warning.source.includes('stub-flag-loss')) {
        showChatGuardPersistAbortToast()
        return
    }

    const sizeStr = warning.attemptedSize != null
        ? ` (${language.errors.persistFailureAttemptedSize} ${(warning.attemptedSize / 1024 / 1024 / 1024).toFixed(2)}GB)`
        : ''
    notifyError(`${language.errors.persistFailureTitle}${sizeStr}`, {
        description: warning.message,
        source: 'persist-failure',
    })
}

// Throttle the client/server-PATCH chat-guard toast — the underlying root
// cause may keep firing every 5s save cycle, and we don't want to spam the
// user. One toast per 5-minute window is enough to surface the situation.
// Guards 2/3 fall through to a safe full-write so the data IS persisted —
// the toast is informational, not actionable.
const CHAT_GUARD_TOAST_INTERVAL_MS = 5 * 60 * 1000
let lastChatGuardToastTs = 0

function showChatGuardToastThrottled(source: 'client' | 'server') {
    const now = Date.now()
    if (now - lastChatGuardToastTs < CHAT_GUARD_TOAST_INTERVAL_MS) return
    lastChatGuardToastTs = now
    notifyError(language.errors.chatGuardTitle, {
        description: `${language.errors.chatGuardDesc} [${source}]`,
        source: 'chat-guard',
    })
}

// Persist-side guard (guard 1) refuses the disk write outright — there is no
// fallback path that recovers this cycle's changes automatically. Use a
// shorter throttle (30s) since this is more severe and actionable: the user
// should be aware before refreshing that their latest changes might not be
// persisted. Each separate persist-failure timestamp on the server gates this
// path via showPersistWarningOnce, so a single corruption won't repeat-toast.
const CHAT_GUARD_PERSIST_TOAST_INTERVAL_MS = 30 * 1000
let lastChatGuardPersistToastTs = 0

// Verbose chat-guard dump is gated behind a localStorage flag so chronic
// root-cause environments (e.g. a still-corrupt v1.4.x install) don't flood
// the console every 5-second save cycle. Toggle with:
//   localStorage.setItem('risu-chat-guard-debug', '1')
const CHAT_GUARD_DEBUG_KEY = 'risu-chat-guard-debug'
function isChatGuardDebugEnabled(): boolean {
    try {
        return typeof localStorage !== 'undefined' && localStorage.getItem(CHAT_GUARD_DEBUG_KEY) === '1'
    } catch {
        return false
    }
}

function showChatGuardPersistAbortToast() {
    const now = Date.now()
    if (now - lastChatGuardPersistToastTs < CHAT_GUARD_PERSIST_TOAST_INTERVAL_MS) return
    lastChatGuardPersistToastTs = now
    notifyError(language.errors.chatGuardPersistTitle, {
        description: language.errors.chatGuardPersistDesc,
        source: 'chat-guard-persist',
    })
}

// Dev-only preview helpers — bypass throttling so the dev panel always shows
// the toast immediately. Mirror the production helpers above so any wording
// or source-tag tweak shows up in the preview without extra synchronization.
export function previewChatGuardToast(variant: 'client' | 'server' | 'server-persist') {
    if (variant === 'server-persist') {
        notifyError(language.errors.chatGuardPersistTitle, {
            description: language.errors.chatGuardPersistDesc,
            source: 'chat-guard-persist',
        })
        return
    }
    notifyError(language.errors.chatGuardTitle, {
        description: `${language.errors.chatGuardDesc} [${variant}]`,
        source: 'chat-guard',
    })
}

export function previewPersistFailureToast() {
    notifyError(`${language.errors.persistFailureTitle} (${language.errors.persistFailureAttemptedSize} 2.10GB)`, {
        description: 'preview: simulated kvSet failure (BLOB size > INT_MAX)',
        source: 'persist-failure',
    })
}

export function requestImmediateSave(options?: {
    forceFullWrite?: boolean
    flushServer?: boolean | 'canonical' | 'canonical-background'
    // Waits for the flush without the write timeout; abort to stop waiting.
    flushSignal?: AbortSignal
    rejectOnFailure?: boolean
}) {
    return requestImmediateSaveImpl(options)
}

/**
 * Include this chat's body in the next save. Only the chat on screen (and
 * chats being generated into) are tracked automatically, so a write to any
 * other chat needs this; a failed save keeps it queued like any other change.
 */
export function trackChatForSave(chaId: string, chatId: string) {
    invalidateCharacterSnapshotCache()
    trackChatForSaveImpl(chaId, chatId)
}

/** Saves a bot changed while it is not the selected one (only that bot is watched for edits). */
export function trackCharacterForSave(chaId: string) {
    invalidateCharacterSnapshotCache()
    trackCharacterForSaveImpl(chaId)
}

export function setPatchSyncBaseline(data: Database | null) {
    patchSyncBaseline = data ? safeStructuredClone(data) as Database : null
}

// Reads the character's assets folder once (the server no longer watches it):
// files added or replaced there become its assets, merged into the open tab.
export const assetFolderScan = $state({ busy: false })
export async function scanCharacterAssetFolder(characterId: string) {
    if (assetFolderScan.busy) return
    assetFolderScan.busy = true
    try {
        await requestImmediateSave({ flushServer: 'canonical', rejectOnFailure: true })
        const result = await forageStorage.scanCharacterAssets(characterId)
        if (!result.changed) {
            notifyInfo(language.assetFolderScanNone)
            return
        }
        if (result.snapshot && applyLiveSnapshotImpl) {
            await applyLiveSnapshotImpl(result.snapshot, result.etag)
            notifyInfo(language.assetFolderScanDone)
            return
        }
        try { sessionStorage.setItem('risu-asset-folder-reload', '1') } catch {}
        reloadWithoutUnloadPrompt()
    } catch (error) {
        notifyError(language.assetFolderScanFailed, {
            description: error instanceof Error ? error.message : String(error),
            source: 'asset-folder-scan',
        })
    } finally {
        assetFolderScan.busy = false
    }
}

export async function toggleExternalEditMode() {
    if (externalEditMode.busy) return
    const starting = !externalEditMode.active
    const confirmed = await alertConfirm(starting
        ? language.externalEditModeStartConfirm
        : language.externalEditModeFinishConfirm)
    if (!confirmed) return

    externalEditMode.busy = true
    try {
        if (starting) {
            await requestImmediateSave({ flushServer: true, rejectOnFailure: true })
            const status = await forageStorage.startExternalEditMode()
            externalEditMode.active = status.active
            notifyInfo(language.externalEditModeStarted)
            return
        }

        await forageStorage.finishExternalEditMode()
        try { sessionStorage.setItem('risu-external-edit-reload', '1') } catch {}
        reloadWithoutUnloadPrompt()
    } catch (error) {
        notifyError(language.externalEditModeFailed, {
            description: error instanceof Error ? error.message : String(error),
            source: 'external-edit-mode',
        })
    } finally {
        externalEditMode.busy = false
    }
}

export async function saveDb() {
    let changed = false
    let gotChannel = false
    // Paused tabs cannot save or refresh, so they release their live-file stream.
    // Browsers allow six HTTP/1.1 connections per server across all tabs.
    let closeLiveEvents: (() => void) | undefined
    const canonicalSaveConflict = createCanonicalSaveConflict()
    const sessionID = v4()
    let saveInFlight: Promise<void> | null = null
    const saveRuntime = await claimSaveDbRuntime(
        globalThis,
        () => saveInFlight ?? Promise.resolve()
    )
    if (!saveRuntime.isActive()) return
    externalEditMode.active = false
    const knownChatIdsByCharacter = new Map<string, Set<string>>(
        (getDatabase()?.characters ?? [])
            .filter(character => character?.chaId)
            .map(character => [
                character.chaId,
                new Set((character.chats ?? []).map(chat => chat?.id).filter(Boolean)),
            ])
    )
    let channel: BroadcastChannel | undefined
    if (window.BroadcastChannel) {
        channel = new BroadcastChannel('risu-db')
        saveRuntime.addCleanup(() => channel?.close())
    }
    // Set when the server refused a write because a RisuAI account import
    // started (on any device); the pause then says so instead of naming
    // another tab.
    let pausedForAccountImport = false
    const pausedTitle = () => pausedForAccountImport ? language.risuAccountImportActiveTitle : language.sessionSavePausedTitle
    const pausedDetail = () => pausedForAccountImport ? language.risuAccountImportActive : language.sessionSavePausedDetail
    const sessionHandoff = createSessionHandoff({
        isActive: () => saveRuntime.isActive(),
        isVisible: () => document.visibilityState === 'visible',
        choose: async () => {
            const choice = await alertConfirmMulti(pausedTitle(), [
                language.canonicalSaveConflictDownload,
                { label: language.sessionReloadLatest, variant: 'destructive' },
            ], pausedDetail())
            return choice === 0 ? 'download' : choice === 1 ? 'reload' : 'cancel'
        },
        download: async () => {
            await downloadFile(`risubard-unsaved-edits-${Date.now()}.json`,
                JSON.stringify(getDatabase({ snapshot: true }), null, 2))
        },
        confirmReload: () => alertConfirm(language.sessionReloadConfirm),
        canReload: async () => {
            // This module is also imported by process/index.svelte.
            const { doingChat } = await import("./process/index.svelte")
            await tick()
            return !get(doingChat) && !saveInFlight
        },
        reload: () => {
            try { sessionStorage.setItem('risu-session-handoff-reload', '1') } catch {}
            ;(window as unknown as Record<string, unknown>).__risuSuppressBeforeUnload = true
            location.reload()
        },
        notifyPaused: () => notifyError(pausedTitle(), {
            description: pausedDetail(), source: 'session-handoff',
        }),
        notifyBusy: () => notifyError(language.sessionReloadBusy),
        onError: error => notifyError(error),
    })
    const handleSessionDeactivated = (event?: Event) => {
        if (!saveRuntime.isActive()) return
        if ((event as CustomEvent<{ code?: string | null }> | undefined)?.detail?.code === 'ACCOUNT_IMPORT_ACTIVE') {
            pausedForAccountImport = true
        }
        gotChannel = true
        closeLiveEvents?.()
        void sessionHandoff.deactivate()
    }
    if (channel) {
        channel.onmessage = (ev) => {
            if (ev.data !== sessionID) handleSessionDeactivated()
        }
    }
    window.addEventListener('risu-session-deactivated', handleSessionDeactivated)
    const protectSessionEdits = (event: BeforeUnloadEvent) => {
        if (!sessionHandoff.shouldBlockUnload()) return
        event.preventDefault()
        event.returnValue = ''
    }
    window.addEventListener('beforeunload', protectSessionEdits)
    saveRuntime.addCleanup(() => {
        window.removeEventListener('risu-session-deactivated', handleSessionDeactivated)
        window.removeEventListener('beforeunload', protectSessionEdits)
    })

    // Returning to a page does not imply its edits have reached the server.
    // All stale-session paths pause and offer recovery instead of reloading.
    let lastLockReturnCheck = 0
    const checkWriterLockOnReturn = () => {
        if (sessionHandoff.isPaused()) {
            void sessionHandoff.show()
            return
        }
        const nowMs = Date.now()
        if (nowMs - lastLockReturnCheck < 5000) return
        lastLockReturnCheck = nowMs
        void (async () => {
            const state = await forageStorage.getWriterLockState()
            if (state !== 'stale') return
            handleSessionDeactivated()
        })().catch(() => { /* status check failed — do nothing, write path 423 still guards */ })
    }
    window.addEventListener('focus', checkWriterLockOnReturn)
    const handleVisibilityReturn = () => {
        if (document.visibilityState === 'visible') checkWriterLockOnReturn()
    }
    document.addEventListener('visibilitychange', handleVisibilityReturn)
    saveRuntime.addCleanup(() => {
        window.removeEventListener('focus', checkWriterLockOnReturn)
        document.removeEventListener('visibilitychange', handleVisibilityReturn)
    })

    // Post-handoff notice from a confirmed reload in the previous page life.
    // Delayed so the toast container is mounted before it fires.
    try {
        if (sessionStorage.getItem('risu-session-handoff-reload')) {
            sessionStorage.removeItem('risu-session-handoff-reload')
            setTimeout(() => notifyInfo(language.sessionHandoffReload), 1500)
        }
        if (sessionStorage.getItem('risu-canonical-files-reload')) {
            sessionStorage.removeItem('risu-canonical-files-reload')
            setTimeout(() => notifyInfo(language.canonicalFilesChangedReload), 1500)
        }
        const recoveryPath = forageStorage.takeLiveFilesRecoveryPath()
        if (recoveryPath) setTimeout(() => notifyInfo(language.externalChangePendingRecovered(recoveryPath)), 1500)
        if (sessionStorage.getItem('risu-external-edit-reload')) {
            sessionStorage.removeItem('risu-external-edit-reload')
            setTimeout(() => notifyInfo(language.externalEditModeReloaded), 1500)
        }
        if (sessionStorage.getItem('risu-asset-folder-reload')) {
            sessionStorage.removeItem('risu-asset-folder-reload')
            setTimeout(() => notifyInfo(language.assetFolderScanDone), 1500)
        }
    } catch { /* storage unavailable — skip the notice */ }

    const changeTracker: toSaveType = {
        character: [],
        chat: [],
        root: false,
        botPreset: false,
        modules: false,
        plugins: false,
        pluginCustomStorage: false
    }

    // Patch-capable runtimes only encode a full database.bin on fallback writes
    // (built transiently below), so skip keeping a duplicate encoded DB in RAM.
    let encoder: RisuSaveEncoder | null = null
    if (!supportsPatchSync) {
        encoder = new RisuSaveEncoder()
        await encoder.init(getDatabase(), {
            compression: false
        })
    }

    let patcher = new RisuSavePatcher()
    // set() advances the patch baseline before transport acknowledges it.
    // After an unsuccessful attempt, rebuild a full snapshot instead of
    // treating an empty retry diff as proof that the server has the changes.
    let forceFullWriteOnRetry = false
    // Immediate saves diff only tracked characters; the next background save
    // runs the full untracked-character sweep so missed edits still persist.
    let untrackedSweepPending = false
    let lastImmediateSaveAt = 0
    if (supportsPatchSync) {
        await patcher.init(patchSyncBaseline ?? getDatabase())
        patchSyncBaseline = null
    }

    let acknowledgedDb = supportsPatchSync ? patcher.structuralSnapshot() : null
    const liveChatMetadataBaseline: LiveChatMetadataBaseline = new Map()
    let liveRevision: string | undefined
    let lastLiveError = ''

    // Called only while owning saveInFlight. Metadata reconciliation cannot race
    // a patch acknowledgement, and never replaces hydrated chat objects.
    async function syncLiveFilesNow() {
        if (!supportsPatchSync || !saveRuntime.isActive()) return
        if (gotChannel) throw new Error(language.sessionSavePausedTitle)
        if (getDatabase().externalChangeReview === true) await reviewExternalChanges()
        if (!saveRuntime.isActive()) return
        const result = await forageStorage.syncLiveFiles(liveRevision)
        if (!saveRuntime.isActive()) return
        if (gotChannel) throw new Error(language.sessionSavePausedTitle)
        if (result.enabled === false) {
            liveRevision = undefined
            lastLiveError = ''
            return
        }
        if (result.snapshot) {
            if (result.recovery?.conflicts) {
                notifyInfo(`외부 파일 변경을 반영했습니다. 겹친 앱 편집 ${result.recovery.conflicts}건은 서버 데이터 폴더의 ${result.recovery.path}에 보관했습니다.`)
            }
            await applyRemoteSnapshot(result.snapshot, result.etag)
        }
        if (result.error && result.error !== lastLiveError) {
            notifyError(`외부 파일을 아직 반영하지 못했습니다: ${result.error}`)
        }
        lastLiveError = result.error || ''
        // Do not allow an autosave to replace an incomplete external edit.
        if (result.error) throw new Error(result.error)
        liveRevision = result.revision
    }

    // Merge a server metadata snapshot into this tab, keeping unsent local edits
    // and recording overlapping ones for recovery.
    async function applyRemoteSnapshot(snapshot: LiveFileSnapshot, etag: string | null | undefined) {
        // The acknowledged copy shares objects with the patcher until here.
        acknowledgedDb = JSON.parse(JSON.stringify(acknowledgedDb))
        const recovery = applyLiveFileSnapshot(getDatabase(), acknowledgedDb, snapshot, liveChatMetadataBaseline)
        if (recovery.conflicts.length) {
            const entry = { time: new Date().toISOString(), conflicts: recovery.conflicts }
            liveFileConflictRecovery.push(entry)
            try {
                const key = 'risubard-live-file-conflicts'
                const previous = JSON.parse(localStorage.getItem(key) || '[]')
                localStorage.setItem(key, JSON.stringify([...previous, entry]))
                notifyInfo('외부 파일 변경을 반영했습니다. 겹친 앱 편집 내용은 브라우저 복구 기록에 보관했습니다.')
            } catch {
                await downloadFile(`risubard-local-edits-${Date.now()}.json`, JSON.stringify(entry, null, 2))
                notifyInfo('외부 파일 변경을 반영했습니다. 겹친 앱 편집 내용은 복구 파일로 내려받았습니다.')
            }
        }
        await patcher.init(acknowledgedDb)
        forceFullWriteOnRetry = false
        for (const characterId of recovery.characterIds) {
            if (!changeTracker.character.includes(characterId)) changeTracker.character.push(characterId)
        }
        changeTracker.root = true
        changed = true
        forageStorage.setDbEtag(etag ?? null)
        if ((snapshot.modules || snapshot.personas) && typeof moduleUpdate === 'function') {
            moduleUpdate()
        }
        await tick()
        ReloadGUIPointer.update(value => value + 1)
    }

    // Files edited outside RisuBard while this tab holds state: show the
    // differences and apply the user's decision before any save continues.
    // Called while owning saveInFlight.
    function formatDestructiveChangeDetail(confirmation: DestructiveWriteConfirmation): string {
        const { before, after } = confirmation.change
        const lines: string[] = [language.destructiveWriteConfirmIntro, '']
        if (before.characterCount !== after.characterCount) {
            lines.push(language.destructiveWriteCountDiff(language.destructiveWriteCharacters, before.characterCount, after.characterCount))
        }
        if (before.chatCount !== after.chatCount) {
            lines.push(language.destructiveWriteCountDiff(language.destructiveWriteChats, before.chatCount, after.chatCount))
        }
        const collectionLabels: [keyof typeof before.collections, string][] = [
            ['botPresets', language.destructiveWritePresets],
            ['modules', language.destructiveWriteModules],
            ['personas', language.destructiveWritePersonas],
            ['loreBook', language.destructiveWriteLorebooks],
        ]
        for (const [key, label] of collectionLabels) {
            if (before.collections[key] !== after.collections[key]) {
                lines.push(language.destructiveWriteCountDiff(label, before.collections[key], after.collections[key]))
            }
        }
        lines.push('', language.destructiveWriteConfirmHint)
        return lines.join('\n')
    }

    async function confirmDestructiveDatabaseWrite(confirmation: DestructiveWriteConfirmation): Promise<'confirm' | 'reload' | 'cancel'> {
        const choice = await alertConfirmMulti(
            language.destructiveWriteConfirmTitle,
            [
                { label: language.destructiveWriteKeepServer, variant: 'primary' },
                { label: language.destructiveWriteContinueSave, variant: 'destructive' },
            ],
            formatDestructiveChangeDetail(confirmation),
        )
        if (choice === 0) return 'reload'
        if (choice === 1) return 'confirm'
        return 'cancel'
    }

    async function handleEmptyDatabaseRejected(): Promise<void> {
        gotChannel = true
        const choice = await alertConfirmMulti(
            language.emptyDatabaseBlockedTitle,
            [{ label: language.destructiveWriteKeepServer, variant: 'primary' }],
            language.emptyDatabaseBlockedDetail,
        )
        if (choice === 0) {
            reloadWithoutUnloadPrompt()
        }
    }

    async function reviewExternalChanges() {
        let pending = await forageStorage.getExternalChanges()
        while (pending) {
            const waiting = requestExternalChangeDecision(pending)
            // Keep the dialog current while the user fixes or reverts the files.
            const refresh = setInterval(() => {
                if (externalChangeReview.busy) return
                void forageStorage.getExternalChanges().then(latest => {
                    if (externalChangeReview.busy) return
                    if (!latest) dismissExternalChangeReview()
                    else if (latest.revision !== externalChangeReview.pending?.revision) externalChangeReview.pending = latest
                }).catch(() => {})
            }, 3000)
            let decision: Awaited<typeof waiting>
            try { decision = await waiting } finally { clearInterval(refresh) }
            if (decision === 'dismissed') {
                closeExternalChangeReview()
                return
            }
            pending = externalChangeReview.pending ?? pending
            try {
                const result = await forageStorage.resolveExternalChanges(decision, pending.revision)
                if (result.reload) {
                    // The server now holds the external files. Stop every save
                    // (the retry and the page-hide flush) so this tab's older
                    // state cannot overwrite them before the page reloads.
                    gotChannel = true
                    try { sessionStorage.setItem('risu-canonical-files-reload', '1') } catch {}
                    reloadWithoutUnloadPrompt()
                    return
                }
                if (result.snapshot) await applyRemoteSnapshot(result.snapshot, result.etag)
                else if (result.etag) forageStorage.setDbEtag(result.etag)
                closeExternalChangeReview()
                notifyInfo(decision === 'accept'
                    ? language.externalChangeAccepted
                    : language.externalChangeKept(result.backupPath ?? 'trash'))
                return
            } catch (error) {
                if ((error as { code?: string })?.code === 'EXTERNAL_CHANGES_CHANGED') {
                    pending = await forageStorage.getExternalChanges()
                    if (!pending) closeExternalChangeReview()
                    continue
                }
                externalChangeReview.busy = false
                externalChangeReview.error = error instanceof Error ? error.message : String(error)
            }
        }
    }

    const refreshThisRuntime = createLiveFileRefresh({
        isActive: () => supportsPatchSync && saveRuntime.isActive() && !gotChannel,
        getInFlight: () => saveInFlight,
        setInFlight: operation => { saveInFlight = operation },
        sync: syncLiveFilesNow,
    })
    const refreshWithSessionCheck = async () => {
        if (gotChannel) throw new Error(language.sessionSavePausedTitle)
        // A save in flight syncs live files before it writes. Sending must not
        // wait behind a chain of slow saves (it timed out at 30 seconds).
        if (!saveInFlight) await refreshThisRuntime()
        if (gotChannel) throw new Error(language.sessionSavePausedTitle)
    }
    refreshLiveFilesImpl = refreshWithSessionCheck
    const applySnapshotInPlace = (snapshot: LiveFileSnapshot, etag: string | null | undefined) => createLiveFileRefresh({
        isActive: () => saveRuntime.isActive() && !gotChannel,
        getInFlight: () => saveInFlight,
        setInFlight: operation => { saveInFlight = operation },
        sync: async () => {
            const res = await applyRemoteSnapshot(snapshot, etag)
            invalidateModuleSnapshotCache()
            invalidateCharacterSnapshotCache()
            return res
        },
    })()
    // The in-place merge needs the patch-sync baseline; without it the scan reloads the page.
    if (supportsPatchSync) applyLiveSnapshotImpl = applySnapshotInPlace
    // With the review option on, look for external edits every few seconds while visible.
    const externalReviewTimer = setInterval(() => {
        if (getDatabase()?.externalChangeReview !== true || document.hidden || saveInFlight || gotChannel) return
        void refreshThisRuntime().catch(error => console.warn('[External changes]', error))
    }, 3000)
    saveRuntime.addCleanup(() => clearInterval(externalReviewTimer))
    let lastSignalError = ''
    const liveSignals = createLiveFileSignalRefresh({
        isActive: () => supportsPatchSync && saveRuntime.isActive() && !gotChannel,
        isVisible: () => !document.hidden,
        refresh: async () => {
            await refreshThisRuntime()
            lastSignalError = ''
        },
        onError: error => {
            if ((error as { code?: string })?.code === 'LIVE_FILES_INACTIVE') return
            const message = String(error)
            if (!lastLiveError && lastSignalError !== message) console.warn('[Live files]', error)
            lastSignalError = message
        },
    })
    let stopLiveEvents: (() => void) | undefined
    let liveEventsClosed = false
    const catchUpLiveFiles = () => { if (!document.hidden) liveSignals.signal() }
    closeLiveEvents = () => {
        liveEventsClosed = true
        stopLiveEvents?.()
        stopLiveEvents = undefined
    }
    if (supportsPatchSync && !gotChannel) {
        document.addEventListener('visibilitychange', catchUpLiveFiles)
        void forageStorage.subscribeLiveFileChanges(liveSignals.signal).then(stop => {
            if (liveEventsClosed) stop()
            else stopLiveEvents = stop
        })
    }
    saveRuntime.addCleanup(() => {
        liveEventsClosed = true
        stopLiveEvents?.()
        liveSignals.close()
        document.removeEventListener('visibilitychange', catchUpLiveFiles)
        if (refreshLiveFilesImpl === refreshWithSessionCheck) refreshLiveFilesImpl = null
        if (applyLiveSnapshotImpl === applySnapshotInPlace) applyLiveSnapshotImpl = null
    })

    function hasTrackedChanges(toSave: toSaveType) {
        return !!(
            toSave.botPreset ||
            toSave.modules ||
            toSave.plugins ||
            toSave.pluginCustomStorage ||
            toSave.root ||
            toSave.character.length > 0 ||
            toSave.chat.length > 0
        )
    }

    function takeTrackedChanges() {
        const toSave = safeStructuredClone(changeTracker)
        changeTracker.character = []
        changeTracker.chat = []
        changeTracker.root = false
        changeTracker.botPreset = false
        changeTracker.modules = false
        changeTracker.plugins = false
        changeTracker.pluginCustomStorage = false
        return toSave
    }

    async function flushServerDbNow(keepalive = false, canonicalOnly = false, signal?: AbortSignal) {
        await forageStorage.flushDatabase(keepalive, canonicalOnly, signal)
    }

    async function flushServerDbKeepalive() {
        try {
            // Canonical files are durable on hide. Rebuilding the legacy blob
            // blocks the server for every client until it finishes.
            await flushServerDbNow(true, true)
        } catch {
            // ignore best-effort flush failures
        }
    }

    const disposeSaveEffects = $effect.root(() => {

        let selIdState = $state(0)
        let knownCharacterIds = new Set<string>((getDatabase()?.characters ?? []).map((character) => character?.chaId).filter(Boolean))
        let didInitRootEffect = false
        let didInitBotPresetEffect = false
        let didInitModulesEffect = false
        let didInitPluginsEffect = false
        let didInitPluginStorageEffect = false
        let didInitGeneralEffect = false
        let trackedActiveCharId = ''
        let trackedActiveChatKey = ''
        const generating = fromStore(generationStates)
        const trackGenerationSaves = createGenerationSaveTracker()

        const debounceTime = 500; // 500 milliseconds
        let saveTimeout: ReturnType<typeof setTimeout> | null = null;

        const unsubscribeSelectedCharacter = selectedCharID.subscribe((v) => {
            selIdState = v
        })

        function saveTimeoutExecute() {
            if (saveTimeout) {
                clearTimeout(saveTimeout);
            }
            saveTimeout = setTimeout(() => {
                changed = true;
            }, debounceTime);
        }

        // Start a best-effort save immediately when the page is hidden/unloaded.
        function flushImmediate() {
            if (saveTimeout) {
                clearTimeout(saveTimeout);
                saveTimeout = null;
            }
            changed = true;
            void triggerSave({
                skipBroadcast: true,
            })
            void flushServerDbKeepalive()
        }
        const handleVisibilityFlush = () => {
            if (document.visibilityState === 'hidden') flushImmediate();
        }
        document.addEventListener('visibilitychange', handleVisibilityFlush);
        window.addEventListener('pagehide', flushImmediate);

        $effect(() => {
            for (const key in DBState.db) {
                if (
                    key !== 'characters' && key !== 'botPresets' && key !== 'modules' &&
                    key !== 'plugins' && key !== 'pluginCustomStorage'
                ) {
                    deepTouch(DBState.db[key])
                }
            }
            const botPresetMirrored = syncActiveBotPresetFromMirror()
            const themePresetMirrored = syncActiveThemePresetFromMirror()
            if (botPresetMirrored) changeTracker.botPreset = true
            if (!didInitRootEffect) {
                didInitRootEffect = true
                if (!botPresetMirrored && !themePresetMirrored) return
            }
            changeTracker.root = true
            saveTimeoutExecute()
        })
        $effect(() => {
            DBState.db.botPresetsId
            try { deepTouch(DBState.db.botPresets) } catch (e) {
                console.warn('[Save] deepTouch(botPresets) failed:', e)
                return
            }
            if (!didInitBotPresetEffect) {
                didInitBotPresetEffect = true
                return
            }
            changeTracker.botPreset = true
            saveTimeoutExecute()
        })
        $effect(() => {
            setExternalModuleSnapshotWatcherActive(true)
            return () => {
                setExternalModuleSnapshotWatcherActive(false)
            }
        })
        $effect(() => {
            const modules = DBState.db.modules
            const len = Array.isArray(modules) ? modules.length : 0
            for (let i = 0; i < len; i++) {
                modules[i]
            }
            if (!didInitModulesEffect) {
                didInitModulesEffect = true
            } else {
                invalidateModuleSnapshotCache()
                changeTracker.modules = true
                saveTimeoutExecute()
            }
            if (!Array.isArray(modules)) return
            for (let i = 0; i < len; i++) {
                const mod = modules[i]
                if (!mod || typeof mod !== 'object') continue
                let modInit = false
                $effect(() => {
                    try {
                        const keys = Object.keys(mod)
                        for (let k = 0; k < keys.length; k++) {
                            const key = keys[k]
                            if (key === 'assets') {
                                const assets = mod.assets
                                if (Array.isArray(assets)) {
                                    assets.length
                                }
                            } else {
                                deepTouch((mod as any)[key])
                            }
                        }
                    } catch (e) {
                        console.warn('[Save] deepTouch(module) failed:', e)
                        return
                    }
                    if (!modInit) {
                        modInit = true
                        return
                    }
                    invalidateModuleSnapshotCache(mod)
                    changeTracker.modules = true
                    saveTimeoutExecute()
                })
            }
        })
        $effect(() => {
            deepTouch(DBState.db.plugins)
            if (!didInitPluginsEffect) {
                didInitPluginsEffect = true
                return
            }
            changeTracker.plugins = true
            saveTimeoutExecute()
        })
        $effect(() => {
            deepTouch(DBState.db.pluginCustomStorage)
            if (!didInitPluginStorageEffect) {
                didInitPluginStorageEffect = true
                return
            }
            changeTracker.pluginCustomStorage = true
            saveTimeoutExecute()
        })
        const HEAVY_CHARACTER_KEYS = new Set([
            'globalLore',
            'additionalAssets',
            'emotionImages',
            'customscript',
            'triggerscript',
            'alternateGreetings',
        ])
        const CHAT_MESSAGE_WATCH_CHUNK = 32

        function markCharacterDirty(chaId: string) {
            const activeChar = DBState?.db?.characters?.[selIdState]
            if (activeChar?.chaId === chaId) {
                invalidateCharacterSnapshotCache(activeChar)
            } else {
                invalidateCharacterSnapshotCache()
            }
            if (changeTracker.character[0] !== chaId) {
                changeTracker.character.unshift(chaId)
            }
            saveTimeoutExecute()
        }

        function markActiveChatDirty(chaId: string, chatId: string) {
            if (isHydrating(chaId, chatId)) {
                return
            }
            const activeChar = DBState?.db?.characters?.[selIdState]
            if (activeChar?.chaId === chaId) {
                invalidateCharacterSnapshotCache(activeChar)
            } else {
                invalidateCharacterSnapshotCache()
            }
            if (
                changeTracker.chat[0]?.[0] !== chaId ||
                changeTracker.chat[0]?.[1] !== chatId
            ) {
                changeTracker.chat.unshift([chaId, chatId])
            }
            saveTimeoutExecute()
        }

        let didInitCharacterListEffect = false
        $effect(() => {
            const chars = DBState?.db?.characters ?? []
            const currentCharacterIds: string[] = []
            for (let i = 0; i < chars.length; i++) {
                const chaId = chars[i]?.chaId
                if (chaId) currentCharacterIds.push(chaId)
            }

            const currentCharacterIdSet = new Set<string>(currentCharacterIds)
            for (const previousCharacterId of knownCharacterIds) {
                if (!currentCharacterIdSet.has(previousCharacterId)) {
                    changeTracker.character = [previousCharacterId, ...changeTracker.character.filter((v) => v !== previousCharacterId)]
                }
            }
            knownCharacterIds = currentCharacterIdSet
            if (!didInitCharacterListEffect) {
                didInitCharacterListEffect = true
                return
            }
            saveTimeoutExecute()
        })

        $effect(() => {
            const activeChar = DBState?.db?.characters?.[selIdState]
            const chaId = activeChar?.chaId
            if (!activeChar || !chaId) {
                trackedActiveCharId = ''
                if (!didInitGeneralEffect) {
                    didInitGeneralEffect = true
                    changeTracker.character = []
                    changeTracker.chat = []
                }
                return
            }

            if (!didInitGeneralEffect) {
                didInitGeneralEffect = true
                trackedActiveCharId = chaId
                changeTracker.character = []
                changeTracker.chat = []
            } else if (trackedActiveCharId !== chaId) {
                // Selecting a different character establishes a new baseline; only later edits are dirty.
                trackedActiveCharId = chaId
            } else {
                markCharacterDirty(chaId)
            }

            // Lightweight character fields (excludes chats and heavy arrays).
            let smallInit = false
            $effect(() => {
                const keys = Object.keys(activeChar)
                for (let i = 0; i < keys.length; i++) {
                    const key = keys[i]
                    if (key !== 'chats' && !HEAVY_CHARACTER_KEYS.has(key)) {
                        deepTouch(activeChar[key])
                    }
                }
                if (!smallInit) {
                    smallInit = true
                    return
                }
                markCharacterDirty(chaId)
            })

            // Track stub metadata and chat ordering for database.bin persistence.
            let stubsInit = false
            $effect(() => {
                const chats = activeChar.chats
                if (Array.isArray(chats)) {
                    for (let i = 0; i < chats.length; i++) {
                        const c = chats[i]
                        if (!c) continue
                        c.id
                        c.name
                        c.lastDate
                        c.folderId
                    }
                }
                if (!stubsInit) {
                    stubsInit = true
                    return
                }
                markCharacterDirty(chaId)
            })

            // Isolate heavy character arrays so scalar updates (lastInteraction, chatPage)
            // never re-walk lorebooks, thousands of assets, or scripts.
            for (const heavyKey of HEAVY_CHARACTER_KEYS) {
                let heavyInit = false
                $effect(() => {
                    deepTouch(activeChar[heavyKey])
                    if (!heavyInit) {
                        heavyInit = true
                        return
                    }
                    markCharacterDirty(chaId)
                })
            }
        })

        $effect(() => {
            const activeChar = DBState?.db?.characters?.[selIdState]
            const activeChat = activeChar?.chats?.[activeChar?.chatPage]
            const activeChaId = activeChar?.chaId ?? ''
            const activeChatId = activeChat?.id ?? ''
            const activeKey = activeChaId && activeChatId ? `${activeChaId}|${activeChatId}` : ''

            if (!activeChat || !activeKey) {
                trackedActiveChatKey = ''
                return
            }

            // Selecting a different chat establishes a new baseline; only later edits are dirty.
            if (trackedActiveChatKey !== activeKey) {
                trackedActiveChatKey = activeKey
            } else {
                markActiveChatDirty(activeChaId, activeChatId)
            }

            // Chat metadata (everything except `message`).
            let metaInit = false
            $effect(() => {
                const keys = Object.keys(activeChat)
                for (let i = 0; i < keys.length; i++) {
                    const key = keys[i]
                    if (key !== 'message') {
                        deepTouch(activeChat[key])
                    }
                }
                if (!metaInit) {
                    metaInit = true
                    return
                }
                markActiveChatDirty(activeChaId, activeChatId)
            })

            // Chat messages: split into fixed chunks + tail so metadata/scriptstate edits
            // touch 0 messages and tail edits/streaming never re-walk older chunks.
            let msgRefInit = false
            $effect(() => {
                const messages = activeChat.message
                if (!msgRefInit) {
                    msgRefInit = true
                } else {
                    markActiveChatDirty(activeChaId, activeChatId)
                }
                if (!Array.isArray(messages)) return

                const fullChunkCount = $derived(Math.floor(messages.length / CHAT_MESSAGE_WATCH_CHUNK))

                let lenInit = false
                $effect(() => {
                    messages.length
                    if (!lenInit) {
                        lenInit = true
                        return
                    }
                    markActiveChatDirty(activeChaId, activeChatId)
                })

                $effect(() => {
                    const chunks = fullChunkCount
                    for (let chunk = 0; chunk < chunks; chunk++) {
                        const start = chunk * CHAT_MESSAGE_WATCH_CHUNK
                        const end = start + CHAT_MESSAGE_WATCH_CHUNK
                        let chunkInit = false
                        $effect(() => {
                            for (let i = start; i < end; i++) {
                                deepTouch(messages[i])
                            }
                            if (!chunkInit) {
                                chunkInit = true
                                return
                            }
                            markActiveChatDirty(activeChaId, activeChatId)
                        })
                    }
                })

                $effect(() => {
                    const tailStart = fullChunkCount * CHAT_MESSAGE_WATCH_CHUNK
                    const len = messages.length
                    let tailInit = false
                    $effect(() => {
                        for (let i = tailStart; i < len; i++) {
                            deepTouch(messages[i])
                        }
                        if (!tailInit) {
                            tailInit = true
                            return
                        }
                        markActiveChatDirty(activeChaId, activeChatId)
                    })
                })
            })
        })
        $effect(() => {
            const targets = trackGenerationSaves(DBState.db.characters, generating.current.keys())
            for (const { character, chat } of targets) {
                if (!changeTracker.chat.some(([owner, id]) => owner === character.chaId && id === chat.id)) {
                    changeTracker.chat.push([character.chaId, chat.id])
                }
            }
            if (targets.length) saveTimeoutExecute()
        })
        return () => {
            if (saveTimeout) clearTimeout(saveTimeout)
            unsubscribeSelectedCharacter()
            document.removeEventListener('visibilitychange', handleVisibilityFlush)
            window.removeEventListener('pagehide', flushImmediate)
        }
    })
    saveRuntime.addCleanup(disposeSaveEffects)

    function requeueTrackedChanges(toSave: toSaveType) {
        changeTracker.character = [...new Set([...toSave.character, ...changeTracker.character])]
        const chatSeen = new Set<string>()
        changeTracker.chat = [...toSave.chat, ...changeTracker.chat].filter((chatPair) => {
            const key = `${chatPair?.[0] ?? ''}|${chatPair?.[1] ?? ''}`
            if (chatSeen.has(key)) {
                return false
            }
            chatSeen.add(key)
            return true
        })
        changeTracker.botPreset = changeTracker.botPreset || toSave.botPreset
        changeTracker.modules = changeTracker.modules || toSave.modules
        changeTracker.plugins = changeTracker.plugins || toSave.plugins
        changeTracker.pluginCustomStorage = changeTracker.pluginCustomStorage || toSave.pluginCustomStorage
        changeTracker.root = changeTracker.root || toSave.root
    }

    function collectChatsToPersist(db: Database, toSave: toSaveType): [string, string][] {
        const chatsToPersist: [string, string][] = []
        const seen = new Set<string>()
        const pushChat = (chaId: string, chatId: string) => {
            if (!chaId || !chatId) return
            const key = `${chaId}|${chatId}`
            if (seen.has(key)) return
            seen.add(key)
            chatsToPersist.push([chaId, chatId])
        }

        for (const [chaId, chatId] of toSave.chat) {
            pushChat(chaId, chatId)
        }

        for (const chaId of toSave.character) {
            const char = db.characters.find(c => c?.chaId === chaId)
            if (!char) continue
            const knownChatIds = knownChatIdsByCharacter.get(chaId) ?? new Set<string>()
            for (const chat of char.chats ?? []) {
                if (!chat?.id || chat._placeholder) continue
                if (!knownChatIds.has(chat.id)) {
                    pushChat(chaId, chat.id)
                }
            }
        }

        return chatsToPersist
    }

    function updateKnownChatsAfterSuccessfulSave(db: Database, toSave: toSaveType) {
        for (const chaId of toSave.character) {
            const char = db.characters.find(c => c?.chaId === chaId)
            if (!char) {
                knownChatIdsByCharacter.delete(chaId)
                continue
            }
            knownChatIdsByCharacter.set(
                chaId,
                new Set((char.chats ?? []).map(chat => chat?.id).filter(Boolean))
            )
        }

        for (const [chaId, chatId] of toSave.chat) {
            if (!chaId || !chatId) continue
            const knownChatIds = knownChatIdsByCharacter.get(chaId) ?? new Set<string>()
            knownChatIds.add(chatId)
            knownChatIdsByCharacter.set(chaId, knownChatIds)
        }
    }

    async function rebaseTrackedLocalChangesOnLatestServerDb(conflictEtag: string | null, db: Database, toSave: toSaveType) {
        forageStorage.setDbEtag(conflictEtag ?? null)
        const latestData = await forageStorage.getItem('database/database.bin') as unknown as Uint8Array
        if (!latestData?.length) throw new Error('Cannot resolve save conflict: latest database is unavailable')
        if (latestData && latestData.length > 0) {
            const latestDb = await decodeRisuSave(latestData) as Database
            // Changes may arrive while fetching the latest database or showing
            // the conflict dialog. Include them before replacing runtime state.
            requeueTrackedChanges(toSave)
            toSave = safeStructuredClone(changeTracker)
            const mergedDb = safeStructuredClone(latestDb) as Database
            const localDb = safeStructuredClone(getDatabase()) as Database

            for (const key in localDb) {
                if (
                    key !== 'characters' && key !== 'botPresets' && key !== 'modules' &&
                    key !== 'plugins' && key !== 'pluginCustomStorage'
                ) {
                    mergedDb[key] = safeStructuredClone(localDb[key])
                }
            }

            if (toSave.botPreset) {
                mergedDb.botPresets = safeStructuredClone(localDb.botPresets)
                mergedDb.botPresetsId = localDb.botPresetsId
            }
            if (toSave.modules) {
                mergedDb.modules = safeStructuredClone(localDb.modules)
            }
            if (toSave.plugins) mergedDb.plugins = safeStructuredClone(localDb.plugins)
            if (toSave.pluginCustomStorage) mergedDb.pluginCustomStorage = safeStructuredClone(localDb.pluginCustomStorage)

            const trackedCharIds = new Set<string>(toSave.character.filter(Boolean))
            for (const trackedChat of toSave.chat) {
                if (trackedChat?.[0]) {
                    trackedCharIds.add(trackedChat[0])
                }
            }
            const mergedCharacters = Array.isArray(mergedDb.characters) ? mergedDb.characters : []
            const localCharacters = Array.isArray(localDb.characters) ? localDb.characters : []

            for (const charId of trackedCharIds) {
                const localChar = localCharacters.find((char) => char?.chaId === charId)
                const mergedIndex = mergedCharacters.findIndex((char) => char?.chaId === charId)
                if (localChar) {
                    const clonedLocalChar = safeStructuredClone(localChar)
                    if (mergedIndex >= 0) {
                        mergedCharacters[mergedIndex] = clonedLocalChar
                    }
                    else {
                        mergedCharacters.push(clonedLocalChar)
                    }
                }
                else if (mergedIndex >= 0) {
                    mergedCharacters.splice(mergedIndex, 1)
                }
            }
            mergedDb.characters = mergedCharacters
            const mergedBaseline = safeStructuredClone(mergedDb) as Database
            for (const character of mergedDb.characters) {
                character.chats = convertStubsToPlaceholders(character.chats ?? [])
            }
            setDatabase(mergedDb)

            if (supportsPatchSync) {
                encoder = null
                patcher = new RisuSavePatcher()
                await patcher.init(mergedBaseline)
            }
            else {
                encoder = new RisuSaveEncoder()
                await encoder.init(getDatabase(), {
                    compression: false
                })
            }
        }
        requeueTrackedChanges(toSave)
        changed = true
    }

    async function resolveCanonicalSaveConflict(toSave: toSaveType): Promise<'retry' | 'noop'> {
        const result = await canonicalSaveConflict.resolve(
            async () => {
                const choice = await alertConfirmMulti(language.canonicalSaveConflictTitle, [
                    language.canonicalSaveConflictKeep,
                    language.canonicalSaveConflictDownload,
                ], language.canonicalSaveConflictDetail)
                return choice === 0 ? 'keep' : choice === 1 ? 'download' : 'cancel'
            },
            async () => {
                // Include edits made while the dialog or network read was open.
                await rebaseTrackedLocalChangesOnLatestServerDb(forageStorage.getDbEtag(), getDatabase(), toSave)
            },
            async () => {
                await downloadFile(`risubard-unsaved-edits-${Date.now()}.json`,
                    JSON.stringify(getDatabase({ snapshot: true }), null, 2))
            },
        )
        if (result === 'noop') {
            notifyError(language.canonicalSaveConflictPaused)
            await sleep(3000)
        }
        return result
    }

    async function persistTrackedChanges(
        toSave: toSaveType,
        options?: {
            forceFullWrite?: boolean
            skipBroadcast?: boolean
            trackedCharactersOnly?: boolean
        }
    ): Promise<'saved' | 'retry' | 'noop'> {
        // Never bypass an unresolved conflict via the full-write retry lane.
        if (canonicalSaveConflict.pending()) return resolveCanonicalSaveConflict(toSave)
        if (gotChannel) {
            // Data is saved in another tab.
            await sleep(1000)
            return 'noop'
        }
        const db = getDatabase()
        if (!db.characters) {
            await sleep(1000)
            return 'noop'
        }

        // ── Save changed chat content to server ─────────────────────────
        const failedChats: [string, string][] = []
        for (const [chaId, chatId] of collectChatsToPersist(db, toSave)) {
            const char = db.characters.find(c => c.chaId === chaId)
            if (!char) continue
            const chatIndex = char.chats.findIndex(c => c.id === chatId)
            if (chatIndex === -1) continue
            const chat = char.chats[chatIndex]
            // Skip placeholders — they have no real data to save
            if (!chat || chat._placeholder) continue
            try {
                await saveChatToServer(chaId, chatIndex, chatId, chat)
            } catch (e) {
                // Keep the unknown-outcome explanation and requeue this batch.
                if (e?.code === 'STORAGE_WRITE_TIMEOUT') throw e
                if (e instanceof ConflictError) {
                    if (e.externalEditMode) {
                        externalEditMode.active = true
                        return 'noop'
                    }
                    if (e.externalChangesPending) {
                        requeueTrackedChanges(toSave)
                        await reviewExternalChanges()
                        changed = true
                        return 'retry'
                    }
                    if (e.canonicalFilesChanged) {
                        requeueTrackedChanges(toSave)
                        await syncLiveFilesNow()
                        changed = true
                        return 'retry'
                    }
                }
                console.error(`[Save] Failed to save chat ${chaId}/${chatId}:`, e)
                failedChats.push([chaId, chatId])
            }
        }
        if (failedChats.length > 0) {
            throw new Error(`Failed to save ${failedChats.length} chat${failedChats.length === 1 ? '' : 's'}`)
        }

        let saved = false
        let newEtag: string | undefined

        if (supportsPatchSync && !options?.forceFullWrite) {
            if (!options?.trackedCharactersOnly) untrackedSweepPending = false
            const patchData = await patcher.set(db, safeStructuredClone(toSave), { trackedCharactersOnly: options?.trackedCharactersOnly })
            if (patchData.patch.length === 0) {
                updateKnownChatsAfterSuccessfulSave(db, toSave)
                return 'saved'
            }
            // Refuse to send patches that would corrupt server-side lazy chats.
            // chatToStub strips chats to metadata before diffing, so the only
            // way these ops appear is a baseline desync. Falling through to a
            // full write rebuilds the server's stub view from scratch and
            // resyncs the patcher baseline. The console.error is the primary
            // breadcrumb for tracking down the unknown root cause.
            const dangerous = findDangerousChatOps(patchData.patch)
            if (dangerous.length > 0) {
                // Always log a one-line summary so production environments
                // see enough to file a bug report. The rich dump below is
                // gated behind a localStorage flag — chronic loops would
                // otherwise dump 5 console.errors every 5s save cycle.
                const sampleOps = dangerous.slice(0, 3).map(d => `${d.op} ${d.path}`).join(', ')
                console.error(
                    `[Save] Patcher emitted ${dangerous.length} chat-internal field op(s) — `
                    + `falling back to full write. sample: ${sampleOps}`
                    + ` (verbose dump: localStorage.setItem('${CHAT_GUARD_DEBUG_KEY}', '1') then reproduce)`
                )
                showChatGuardToastThrottled('client')

                if (isChatGuardDebugEnabled()) {
                // ── Diagnostic dump for unknown root cause ────────────────
                // chatToStub is supposed to strip every chat down to 6
                // metadata fields before the diff. If non-stub fields end
                // up in patch ops, something slipped past it. Dump enough
                // shape info to figure out which side of the diff carries
                // the contraband (baseline vs current) and what flags the
                // chat object has.
                const affectedChats: Record<string, any> = {}
                const seen = new Set<string>()
                const baselineCharsLen = (patcher as any).lastSyncedDb?.characters?.length ?? -1
                const currentCharsLen = db.characters?.length ?? -1

                const summarize = (c: any) => {
                    if (c == null) return null
                    const keys = Object.keys(c)
                    // Per-key shape: which fields are strings vs arrays vs objects vs primitives
                    const keyShapes: Record<string, string> = {}
                    for (const k of keys) {
                        const v = c[k]
                        if (v === null) keyShapes[k] = 'null'
                        else if (Array.isArray(v)) keyShapes[k] = `Array(${v.length})`
                        else if (typeof v === 'object') keyShapes[k] = `Object(${Object.keys(v).length})`
                        else keyShapes[k] = `${typeof v}=${typeof v === 'string' && v.length > 30 ? v.slice(0, 30) + '…' : JSON.stringify(v)}`
                    }
                    return {
                        keys,                                  // full key list, not just length
                        keyShapes,                             // per-key type/preview
                        classification: classifyChat(c),
                        _stub: c._stub,
                        _placeholder: c._placeholder,
                        hasMessage: Array.isArray(c.message),
                        messageLen: Array.isArray(c.message) ? c.message.length : null,
                        id: c.id,
                        name: c.name,
                        // Type fingerprints help identify Svelte $state proxies
                        // or other wrapper objects that might bypass deep clone.
                        ctor: c?.constructor?.name,
                        isFrozen: Object.isFrozen(c),
                        isProxy: typeof c === 'object' && c !== null && (c as any)?.[Symbol.toStringTag] !== undefined,
                    }
                }

                // Re-run chatToStub on the current chat to see what the patcher
                // would have produced. If this still has non-stub fields, the
                // bug is INSIDE chatToStub's isChatStub short-circuit (chat
                // already has `_stub: true` but isn't actually a stub).
                const stubReplay = (c: any) => {
                    if (c == null) return null
                    try {
                        const result = chatToStub(c)
                        return summarize(result)
                    } catch (e) {
                        return { error: String(e) }
                    }
                }

                for (const op of dangerous) {
                    const m = op.path.match(/^\/characters\/(\d+)\/chats\/(\d+)\//)
                    if (!m) continue
                    const key = `${m[1]}/${m[2]}`
                    if (seen.has(key)) continue
                    seen.add(key)
                    if (seen.size > 5) break
                    const ci = +m[1], chi = +m[2]
                    const baselineChar = (patcher as any).lastSyncedDb?.characters?.[ci]
                    const currentChar = db.characters?.[ci]
                    const baselineChat = baselineChar?.chats?.[chi]
                    const currentChat = currentChar?.chats?.[chi]
                    const opsForThisChat = dangerous.filter(d => d.path.startsWith(`/characters/${ci}/chats/${chi}/`))
                    // Reference identity: same object? same chats array? same chat slot?
                    const refIdentity = {
                        sameCharacter: baselineChar === currentChar,
                        sameChatsArray: baselineChar?.chats === currentChar?.chats,
                        sameChatSlot: baselineChat === currentChat,
                    }
                    affectedChats[key] = {
                        characterContext: {
                            baselineChaId: baselineChar?.chaId,
                            currentChaId: currentChar?.chaId,
                            chaIdsMatch: baselineChar?.chaId === currentChar?.chaId,
                            baselineChatsLen: baselineChar?.chats?.length ?? -1,
                            currentChatsLen: currentChar?.chats?.length ?? -1,
                            refIdentity,
                        },
                        baselineChat: summarize(baselineChat),
                        currentChat: summarize(currentChat),
                        // The crucial diagnostic: if this still leaks message etc,
                        // chatToStub's isChatStub fast-path was the offender.
                        currentAfterChatToStub: stubReplay(currentChat),
                        baselineAfterChatToStub: stubReplay(baselineChat),
                        opsForThisChat,
                    }
                }

                // Distribution of stub/placeholder flags across the affected
                // characters' chats — useful to spot wholesale corruption
                // (e.g. a plugin replacing the entire chats array with
                // _stub-tagged objects).
                const charsDistribution: Record<string, any> = {}
                for (const k of Array.from(seen).slice(0, 3)) {
                    const ci = +k.split('/')[0]
                    const baselineChats = (patcher as any).lastSyncedDb?.characters?.[ci]?.chats ?? []
                    const currentChats = db.characters?.[ci]?.chats ?? []
                    const tally = (chats: any[]) => {
                        const t = { total: chats.length, stub: 0, placeholder: 0, hybrid: 0, full: 0, neither: 0 }
                        for (const c of chats) {
                            if (!c) continue
                            const isStub = c._stub === true
                            const isPh = c._placeholder === true
                            const hasMsg = Array.isArray(c.message)
                            if (isStub && hasMsg) t.hybrid++
                            else if (isStub) t.stub++
                            else if (isPh) t.placeholder++
                            else if (hasMsg) t.full++
                            else t.neither++
                        }
                        return t
                    }
                    charsDistribution[`character[${ci}]`] = {
                        baseline: tally(baselineChats),
                        current: tally(currentChats),
                    }
                }

                let activeCharID = -1
                try { selectedCharID.subscribe(v => { activeCharID = v })() } catch {}
                console.error('[Save:guard-debug] context:', {
                    baselineCharsLen,
                    currentCharsLen,
                    selectedCharID: activeCharID,
                    totalDangerousOps: dangerous.length,
                    uniqueAffectedChats: seen.size,
                })
                console.error('[Save:guard-debug] all dangerous ops:', dangerous)
                console.error('[Save:guard-debug] affected chats (baseline / current / stubReplay):', affectedChats)
                console.error('[Save:guard-debug] chats[] distribution per affected character:', charsDistribution)
                }
                // Leave saved=false so the full-write path below kicks in.
            } else {
                let patchResult = await forageStorage.patchItem('database/database.bin', patchData)
                if (patchResult.emptyDatabaseRejected) {
                    await handleEmptyDatabaseRejected()
                    return 'noop'
                }
                if (patchResult.destructiveConfirmation) {
                    const decision = await confirmDestructiveDatabaseWrite(patchResult.destructiveConfirmation)
                    if (decision === 'reload') {
                        gotChannel = true
                        reloadWithoutUnloadPrompt()
                        return 'noop'
                    }
                    if (decision === 'cancel') {
                        return 'noop'
                    }
                    patchResult = await forageStorage.patchItem('database/database.bin', patchData, {
                        confirmDestructiveToken: patchResult.destructiveConfirmation.confirmationToken,
                    })
                    if (patchResult.emptyDatabaseRejected) {
                        await handleEmptyDatabaseRejected()
                        return 'noop'
                    }
                    if (patchResult.destructiveConfirmation) {
                        return 'noop'
                    }
                }
                if (patchResult.externalEditMode) {
                    externalEditMode.active = true
                    return 'noop'
                }
                if (patchResult.externalChangesPending) {
                    requeueTrackedChanges(toSave)
                    await reviewExternalChanges()
                    changed = true
                    return 'retry'
                }
                if (patchResult.canonicalFilesChanged) {
                    requeueTrackedChanges(toSave)
                    await syncLiveFilesNow()
                    changed = true
                    return 'retry'
                }
                saved = patchResult.success
                if (patchResult.etag) {
                    newEtag = patchResult.etag
                    forageStorage.setDbEtag(patchResult.etag)
                }
                if (patchResult.persistWarning) {
                    showPersistWarningOnce(patchResult.persistWarning)
                }
                // Server's chat-internal-field guard rejected the patch — the
                // client-side guard above missed this case. Surface to user
                // and continue to the full-write fallback below.
                if (patchResult.chatGuardRejected) {
                    console.error('[Save] Server rejected patch — chat-internal field ops detected server-side')
                    showChatGuardToastThrottled('server')
                }
            }
        }
        if (!saved) {
            // Patch-capable runtimes do not need a full database.bin encoding on
            // successful patch saves. Rebuild only on the uncommon full-write
            // path so the encoder includes every patch accepted since its last
            // use. Non-patch runtimes keep the incremental encoder path.
            let encoded: ReturnType<RisuSaveEncoder['encode']>
            if (supportsPatchSync) {
                const fullEncoder = new RisuSaveEncoder()
                await fullEncoder.init(db, {
                    compression: false,
                    skipRemoteSavingOnCharacters: false,
                })
                encoded = fullEncoder.encode()
            }
            else {
                if (!encoder) {
                    encoder = new RisuSaveEncoder()
                    await encoder.init(db, {
                        compression: false,
                    })
                }
                else {
                    await encoder.set(db, safeStructuredClone(toSave))
                }
                encoded = encoder.encode()
            }
            if (!encoded) {
                await sleep(1000)
                return 'noop'
            }
            const dbData = new Uint8Array(encoded)

            if (supportsPatchSync && !options?.forceFullWrite) {
                console.warn('[Save] Patch conflict, falling through to full write...')
            }
            try {
                const currentEtag = forageStorage.getDbEtag()
                await forageStorage.setItem('database/database.bin', dbData, currentEtag ?? undefined)
            } catch (conflictErr) {
                if (conflictErr instanceof ConflictError) {
                    if (conflictErr.emptyDatabaseRejected) {
                        await handleEmptyDatabaseRejected()
                        return 'noop'
                    }
                    if (conflictErr.destructiveConfirmation) {
                        const decision = await confirmDestructiveDatabaseWrite(conflictErr.destructiveConfirmation)
                        if (decision === 'reload') {
                            gotChannel = true
                            reloadWithoutUnloadPrompt()
                            return 'noop'
                        }
                        if (decision === 'cancel') {
                            return 'noop'
                        }
                        const confirmedEtag = conflictErr.currentEtag ?? forageStorage.getDbEtag()
                        await forageStorage.setItem('database/database.bin', dbData, confirmedEtag ?? undefined, {
                            confirmDestructiveToken: conflictErr.destructiveConfirmation.confirmationToken,
                        })
                        if (supportsPatchSync) {
                            const decodedDb = await decodeRisuSave(dbData)
                            await patcher.init(decodedDb)
                        }
                        updateKnownChatsAfterSuccessfulSave(db, toSave)
                        if (supportsPatchSync) acknowledgedDb = patcher.structuralSnapshot()
                        return 'saved'
                    }
                    if (conflictErr.externalEditMode) {
                        externalEditMode.active = true
                        return 'noop'
                    }
                    if (conflictErr.externalChangesPending) {
                        requeueTrackedChanges(toSave)
                        await reviewExternalChanges()
                        changed = true
                        return 'retry'
                    }
                    if (conflictErr.canonicalFilesChanged) {
                        requeueTrackedChanges(toSave)
                        await syncLiveFilesNow()
                        changed = true
                        return 'retry'
                    }
                    console.warn('[Save] Full-write conflict detected, rebasing tracked local changes on latest server DB...')
                    await rebaseTrackedLocalChangesOnLatestServerDb(conflictErr.currentEtag ?? null, db, toSave)
                    await sleep(Math.min(500 * (savetrys + 1), 3000))
                    return 'retry'
                }
                throw conflictErr
            }

            // Re-init patcher from the data we just wrote so both sides
            // share the same baseline (including setDatabase defaults).
            if (supportsPatchSync) {
                const decodedDb = await decodeRisuSave(dbData)
                await patcher.init(decodedDb)
            }
        }

        updateKnownChatsAfterSuccessfulSave(db, toSave)
        if (supportsPatchSync) acknowledgedDb = patcher.structuralSnapshot()

        if (newEtag) {
            forageStorage.setDbEtag(newEtag)
        }


        return 'saved'
    }

    async function triggerSave(options?: {
        forceFullWrite?: boolean
        skipBroadcast?: boolean
        rejectOnFailure?: boolean
        refresh?: boolean
    }) {
        if (!saveRuntime.isActive()) return
        while (saveInFlight) {
            try { await saveInFlight } catch {}
        }
        if (!saveRuntime.isActive()) return

        if (gotChannel) {
            if (options?.rejectOnFailure) throw new Error(language.sessionSavePausedTitle)
            return
        }

        if (!hasTrackedChanges(changeTracker) && !options?.forceFullWrite && !forceFullWriteOnRetry && !options?.refresh && !untrackedSweepPending) {
            return
        }
        // Run the sweep-only save once immediate saves pause, so it never
        // makes a follow-up user save wait behind the full diff.
        if (!options?.refresh && untrackedSweepPending && !hasTrackedChanges(changeTracker)
            && !options?.forceFullWrite && !forceFullWriteOnRetry && Date.now() - lastImmediateSaveAt < 2000) {
            changed = true
            return
        }

        saveInFlight = (async () => {
            saving.state = true
            let toSave: toSaveType | null = null
            try {
                await syncLiveFilesNow()
                if (!hasTrackedChanges(changeTracker) && !options?.forceFullWrite && !forceFullWriteOnRetry && !(untrackedSweepPending && !options?.refresh)) return
                toSave = takeTrackedChanges()
                const result = await persistTrackedChanges(toSave, {
                    ...options,
                    forceFullWrite: options?.forceFullWrite || forceFullWriteOnRetry,
                    trackedCharactersOnly: options?.refresh === true,
                })
                if (result === 'saved' && options?.refresh && supportsPatchSync) {
                    untrackedSweepPending = true
                    lastImmediateSaveAt = Date.now()
                    changed = true
                }
                if (result === 'saved') {
                    forceFullWriteOnRetry = false
                    savetrys = 0
                    // Node clients use the server lock. A failed/passive save
                    // must not kick another tab through a second authority.
                    if (!supportsPatchSync && channel && !options?.skipBroadcast) {
                        channel.postMessage(sessionID)
                    }
                } else {
                    forceFullWriteOnRetry ||= supportsPatchSync
                    if (result === 'noop' && hasTrackedChanges(toSave)) {
                        requeueTrackedChanges(toSave)
                        changed = true
                    }
                }
                if (result !== 'saved' && options?.rejectOnFailure) {
                    savetrys += 1
                    changed = true
                    return Promise.reject(new Error(
                        'Immediate save did not persist the requested state'
                    ))
                }
            } catch (error) {
                if (gotChannel) {
                    if (toSave) requeueTrackedChanges(toSave)
                    changed = true
                    if (options?.rejectOnFailure) throw error
                    return
                }
                if (!toSave && (lastLiveError || error?.code === 'LIVE_FILES_INACTIVE')) {
                    changed = true
                    if (options?.rejectOnFailure) throw error
                    await sleep(750)
                    return
                }
                forceFullWriteOnRetry ||= supportsPatchSync
                if (toSave) requeueTrackedChanges(toSave)
                savetrys += 1
                if (options?.rejectOnFailure) {
                    changed = true
                    throw error
                }
                if (savetrys > 4) {
                    alertError(error)
                    savetrys = 0
                }
                else {
                    console.error(error)
                    await sleep(Math.min(500 * savetrys, 3000))
                    changed = true
                }
            } finally {
                saving.state = false
                saveInFlight = null
            }
        })()

        return saveInFlight
    }

    trackChatForSaveImpl = (chaId, chatId) => {
        if (!chaId || !chatId) return
        if (!changeTracker.chat.some(([owner, id]) => owner === chaId && id === chatId)) {
            changeTracker.chat.push([chaId, chatId])
        }
        changed = true
    }

    trackCharacterForSaveImpl = (chaId) => {
        if (!chaId) return
        if (!changeTracker.character.includes(chaId)) changeTracker.character.push(chaId)
        changed = true
    }

    requestImmediateSaveImpl = async (options) => {
        if (gotChannel) {
            void sessionHandoff.show()
            throw new Error(language.sessionSavePausedTitle)
        }
        changed = true
        await tick()
        await triggerSave({
            forceFullWrite: options?.forceFullWrite,
            rejectOnFailure: options?.rejectOnFailure,
            refresh: true,
        })
        if (options?.flushServer === 'canonical-background' && supportsPatchSync) {
            // The server already holds the patch; durable files follow without
            // blocking the caller. Failures surface as server persist warnings.
            void flushServerDbNow(false, true).catch(error => console.warn('[Save] Background flush failed:', error))
        } else if (options?.flushServer && supportsPatchSync) {
            await flushServerDbNow(false, options.flushServer === 'canonical', options.flushSignal)
        }
    }

    let savetrys = 0
    while (saveRuntime.isActive()) {
        if (!changed || gotChannel) {
            await sleep(200)
            continue
        }
        changed = false
        if (requiresFullEncoderReload.state) {
            if (!supportsPatchSync) {
                encoder = new RisuSaveEncoder()
                await encoder.init(getDatabase(), {
                    compression: false,
                    skipRemoteSavingOnCharacters: false
                })
            }
            requiresFullEncoderReload.state = false
        }
        await triggerSave()
        await sleep(100)
    }
}

/**
 * Retrieves the database backups.
 * 
 * @returns {Promise<number[]>} - A promise that resolves to an array of backup timestamps.
 */
export async function getDbBackups(currentDbSize?: number) {
    const keys = await forageStorage.keys()

    const backups = keys
        .filter(key => key.startsWith('database/dbbackup-'))
        .map(key => parseInt(key.slice(18, -4)))
        .sort((a, b) => b - a);

    const BACKUP_BUDGET = 500 * 1024 * 1024 // 500MB
    const maxBackups = currentDbSize
        ? Math.min(20, Math.max(3, Math.floor(BACKUP_BUDGET / currentDbSize)))
        : 20

    while (backups.length > maxBackups) {
        const last = backups.pop()
        await forageStorage.removeItem(`database/dbbackup-${last}.bin`)
    }
    return backups
}

let usingSw = false

export function setUsingSw(value: boolean) {
    usingSw = value
}


const knownHostes = ["localhost", "127.0.0.1", "0.0.0.0"];

/**
 * Interface representing the arguments for the global fetch function.
 * 
 * @interface GlobalFetchArgs
 * @property {boolean} [plainFetchForce] - Whether to force plain fetch.
 * @property {any} [body] - The body of the request.
 * @property {{ [key: string]: string }} [headers] - The headers of the request.
 * @property {boolean} [rawResponse] - Whether to return the raw response.
 * @property {'POST' | 'GET'} [method] - The HTTP method to use.
 * @property {AbortSignal} [abortSignal] - The abort signal to cancel the request.
 * @property {boolean} [useRisuToken] - Whether to use the Risu token.
 * @property {string} [chatId] - The chat ID associated with the request.
 */
interface GlobalFetchArgs {
    plainFetchForce?: boolean;
    plainFetchDeforce?: boolean;
    body?: any;
    headers?: { [key: string]: string };
    rawResponse?: boolean;
    method?: 'POST' | 'GET';
    abortSignal?: AbortSignal;
    useRisuToken?: boolean;
    chatId?: string;
    interceptor?: string;
    requestTimeoutMs?: number;
    networkRoute?: 'auto' | 'local_network';
    /** Request-log classification. Defaults to the neutral 'other'/'other';
     *  LLM call sites pass 'llm' plus the issuing part of the app so the log's
     *  default filter and the usage statistics can tell them apart. */
    logCategory?: RequestLogCategory;
    logSource?: RequestLogSource;
    logPurpose?: RequestPurpose;
    logModel?: string;
}

/**
 * Interface representing the result of the global fetch function.
 * 
 * @interface GlobalFetchResult
 * @property {boolean} ok - Whether the request was successful.
 * @property {any} data - The data returned from the request.
 * @property {{ [key: string]: string }} headers - The headers returned from the request.
 */
interface GlobalFetchResult {
    ok: boolean;
    data: any;
    headers: { [key: string]: string };
    status: number;
}

/**
 * Performs a global fetch request.
 * 
 * @param {string} url - The URL to fetch.
 * @param {GlobalFetchArgs} [arg={}] - The arguments for the fetch request.
 * @returns {Promise<GlobalFetchResult>} - The result of the fetch request.
 */
export async function globalFetch(url: string, arg: GlobalFetchArgs = {}): Promise<GlobalFetchResult> {
    try {
        const db = getDatabase();

        if (arg.abortSignal?.aborted) { return { ok: false, data: 'aborted', headers: {}, status: 400 }; }

        const urlHost = new URL(url).hostname
        const useLocalNetworkRoute = arg.networkRoute === 'local_network' && isLocalNetworkUrl(url)
        const forcePlainFetch = ((knownHostes.includes(urlHost)) || db.usePlainFetch || arg.plainFetchForce) && !arg.plainFetchDeforce && !useLocalNetworkRoute

        if(arg.interceptor){
            for (const interceptor of bodyIntercepterStore) {
                try {
                    arg.body = await interceptor.callback(arg.body, arg.interceptor) || arg.body
                }
                catch (e) {
                    console.error(e)
                }
            }
        }

        const timeoutSignal = buildTimeoutSignal(arg.abortSignal, arg.requestTimeoutMs)
        const requestArg = timeoutSignal.signal === arg.abortSignal
            ? arg
            : { ...arg, abortSignal: timeoutSignal.signal }

        try {
            if (useLocalNetworkRoute) {
                return await fetchWithProxy(url, requestArg);
            }

            if (forcePlainFetch) {
                return await fetchWithPlainFetch(url, requestArg);
            }
            //userScriptFetch is provided by userscript
            if (window.userScriptFetch && !arg.plainFetchDeforce) {
                return await fetchWithUSFetch(url, requestArg);
            }
            return await fetchWithProxy(url, requestArg);
        } finally {
            timeoutSignal.cleanup()
        }

    } catch (error) {
        console.error(error);
        return { ok: false, data: `${error}`, headers: {}, status: 400 };
    }
}

/**
 * Records a completed globalFetch request in the server request log.
 *
 * @param {any} response - The response data.
 * @param {boolean} success - Indicates if the fetch was successful.
 * @param {string} url - The URL of the fetch request.
 * @param {GlobalFetchArgs} arg - The arguments for the fetch request.
 * @param {number} started - Epoch ms when the request was issued, for duration.
 */
function addFetchLogInGlobalFetch(response: any, success: boolean, url: string, arg: GlobalFetchArgs, status: number | undefined, started: number) {
    // Opt-in, same rule as fetchNative: untagged call sites (TTS polling,
    // asset downloads, plugin traffic) are not worth a persisted row.
    if (!arg.logCategory) return
    const stringify = (value: unknown) => {
        try {
            // Raw image responses must not expand every byte into synchronous JSON.
            if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
                return `[${value.constructor.name}: ${value.byteLength} bytes]`
            }
            return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
        } catch {
            return `${value}`
        }
    }
    recordRequestLog({
        timestamp: started,
        category: arg.logCategory ?? 'other',
        source: arg.logSource ?? 'other',
        purpose: arg.logPurpose ?? defaultRequestPurpose(arg.logSource ?? 'other'),
        chatId: arg.chatId,
        model: arg.logModel,
        url,
        method: arg.method ?? 'POST',
        status,
        success,
        streaming: false,
        durationMs: Date.now() - started,
        requestHeaders: stringify(arg.headers ?? {}),
        requestBody: stringify(arg.body),
        responseBody: stringify(response),
    })
}

/**
 * Performs a fetch request using plain fetch.
 * 
 * @param {string} url - The URL to fetch.
 * @param {GlobalFetchArgs} arg - The arguments for the fetch request.
 * @returns {Promise<GlobalFetchResult>} - The result of the fetch request.
 */
async function fetchWithPlainFetch(url: string, arg: GlobalFetchArgs): Promise<GlobalFetchResult> {
    try {
        const started = Date.now();
        const headers = { 'Content-Type': 'application/json', ...arg.headers };
        const response = await fetch(new URL(url), { body: JSON.stringify(arg.body), headers, method: arg.method ?? "POST", signal: arg.abortSignal });
        const data = arg.rawResponse ? new Uint8Array(await response.arrayBuffer()) : await response.json();
        const ok = response.ok && response.status >= 200 && response.status < 300;
        addFetchLogInGlobalFetch(data, ok, url, arg, response.status, started);
        return { ok, data, headers: Object.fromEntries(response.headers), status: response.status };
    } catch (error) {
        return { ok: false, data: `${error}`, headers: {}, status: 400 };
    }
}

/**
 * Performs a fetch request using userscript provided fetch.
 * 
 * @param {string} url - The URL to fetch.
 * @param {GlobalFetchArgs} arg - The arguments for the fetch request.
 * @returns {Promise<GlobalFetchResult>} - The result of the fetch request.
 */
async function fetchWithUSFetch(url: string, arg: GlobalFetchArgs): Promise<GlobalFetchResult> {
    try {
        const started = Date.now();
        const headers = { 'Content-Type': 'application/json', ...arg.headers };
        const response = await userScriptFetch(url, { body: JSON.stringify(arg.body), headers, method: arg.method ?? "POST", signal: arg.abortSignal });
        const data = arg.rawResponse ? new Uint8Array(await response.arrayBuffer()) : await response.json();
        const ok = response.ok && response.status >= 200 && response.status < 300;
        addFetchLogInGlobalFetch(data, ok, url, arg, response.status, started);
        return { ok, data, headers: Object.fromEntries(response.headers), status: response.status };
    } catch (error) {
        return { ok: false, data: `${error}`, headers: {}, status: 400 };
    }
}

/**
 * Performs a fetch request using a proxy.
 * 
 * @param {string} url - The URL to fetch.
 * @param {GlobalFetchArgs} arg - The arguments for the fetch request.
 * @returns {Promise<GlobalFetchResult>} - The result of the fetch request.
 */
async function fetchWithProxy(url: string, arg: GlobalFetchArgs): Promise<GlobalFetchResult> {
    try {
        const started = Date.now();
        const furl = `/proxy2`;
        arg.headers["Content-Type"] ??= arg.body instanceof URLSearchParams ? "application/x-www-form-urlencoded" : "application/json";
        const headers = {
            "risu-header": encodeURIComponent(JSON.stringify(arg.headers)),
            "risu-url": encodeURIComponent(url),
            "Content-Type": arg.body instanceof URLSearchParams ? "application/x-www-form-urlencoded" : "application/json",
            ...(arg.useRisuToken && { "x-risu-tk": "use" }),
            ...(DBState?.db?.requestLocation && { "risu-location": DBState.db.requestLocation }),
        };

        // Add risu-auth header for Node.js server
        headers["risu-auth"] = await forageStorage.createAuth();

        const body = arg.body instanceof URLSearchParams ? arg.body.toString() : JSON.stringify(arg.body);

        const response = await fetch(furl, { body, headers, method: arg.method ?? "POST", signal: arg.abortSignal });
        const isSuccess = response.ok && response.status >= 200 && response.status < 300;

        if (arg.rawResponse) {
            const data = new Uint8Array(await response.arrayBuffer());
            addFetchLogInGlobalFetch("Uint8Array Response", isSuccess, url, arg, response.status, started);
            return { ok: isSuccess, data, headers: Object.fromEntries(response.headers), status: response.status };
        }

        const text = await response.text();
        try {
            const data = JSON.parse(text);
            addFetchLogInGlobalFetch(data, isSuccess, url, arg, response.status, started);
            return { ok: isSuccess, data, headers: Object.fromEntries(response.headers), status: response.status };
        } catch (error) {
            const errorMsg = text.startsWith('<!DOCTYPE') ? "Responded HTML. Is your URL, API key, and password correct?" : text;
            addFetchLogInGlobalFetch(text, false, url, arg, response.status, started);
            return { ok: false, data: errorMsg, headers: Object.fromEntries(response.headers), status: response.status };
        }
    } catch (error) {
        return { ok: false, data: `${error}`, headers: {}, status: 400 };
    }
}

/**
 * Regular expression to match backslashes.
 * 
 * @constant {RegExp}
 */
const re = /\\/g;

/**
 * Gets the basename of a given path.
 * 
 * @param {string} data - The path to get the basename from.
 * @returns {string} - The basename of the path.
 */
export function getBasename(data: string) {
    const splited = data.replace(re, '/').split('/');
    const lasts = splited[splited.length - 1];
    return lasts;
}

/**
 * Retrieves uncleanable resources from the database.
 * 
 * @param {Database} db - The database to retrieve uncleanable resources from.
 * @param {'basename'|'pure'} [uptype='basename'] - The type of uncleanable resources to retrieve.
 * @returns {string[]} - An array of uncleanable resources.
 */
export function getUncleanables(db: Database, uptype: 'basename' | 'pure' = 'basename') {
    return Array.from(collectDatabaseAssetReferences(db), (asset) =>
        uptype === 'basename' ? getBasename(asset) : asset,
    );
}


/**
 * Replaces database resources with the provided replacer object.
 * 
 * @param {Database} db - The database object containing resources to be replaced.
 * @param {{[key: string]: string}} replacer - An object mapping original resource keys to their replacements.
 * @returns {Database} - The updated database object with replaced resources.
 */
export function replaceDbResources(db: Database, replacer: { [key: string]: string }): Database {
    /**
     * Replaces a given data string with its corresponding value from the replacer object.
     * 
     * @param {string} data - The data string to be replaced.
     * @returns {string} - The replaced data string or the original data if no replacement is found.
     */
    function replaceData(data: string): string {
        if (!data) {
            return data;
        }
        return replacer[data] ?? data;
    }

    db.customBackground = replaceData(db.customBackground);
    db.userIcon = replaceData(db.userIcon);
    db.messageSound = replaceData(db.messageSound);
    db.translateSound = replaceData(db.translateSound);
    if (db.customSounds) {
        for (const s of db.customSounds) {
            s.path = replaceData(s.path);
        }
    }
    if (db.uiSoundClickSound) db.uiSoundClickSound = replaceData(db.uiSoundClickSound);
    if (db.uiSoundHoverSound) db.uiSoundHoverSound = replaceData(db.uiSoundHoverSound);
    if (db.customUiSounds) {
        for (const s of db.customUiSounds) {
            s.path = replaceData(s.path);
        }
    }

    for (const cha of db.characters) {
        if (cha.image) {
            cha.image = replaceData(cha.image);
        }
        if (cha.emotionImages) {
            for (let i = 0; i < cha.emotionImages.length; i++) {
                cha.emotionImages[i][1] = replaceData(cha.emotionImages[i][1]);
            }
        }
        if (cha.additionalAssets) {
            for (let i = 0; i < cha.additionalAssets.length; i++) {
                cha.additionalAssets[i][1] = replaceData(cha.additionalAssets[i][1]);
            }
        }
    }
    return db;
}

/**
 * Checks and updates the character order in the database.
 * Ensures that all characters are properly ordered and removes any invalid entries.
 */
export function checkCharOrder() {
    let db = getDatabase()
    db.characterOrder = db.characterOrder ?? []
    let ordered = []
    for (let i = 0; i < db.characterOrder.length; i++) {
        const folder = db.characterOrder[i]
        if (typeof (folder) !== 'string' && folder) {
            for (const f of folder.data) {
                ordered.push(f)
            }
        }
        if (typeof (folder) === 'string') {
            ordered.push(folder)
        }
    }

    let charIdList: string[] = []

    for (let i = 0; i < db.characters.length; i++) {
        const char = db.characters[i]
        const charId = char.chaId
        // A chat without an ID (a card imported with its chats) makes every
        // single-chat save fall back to rewriting all characters until a reload.
        for (const chat of char.chats ?? []) {
            if (chat && !chat.id) chat.id = v4()
        }
        if (!char.trashTime) {
            charIdList.push(charId)
        }
        if (!ordered.includes(charId)) {
            if (charId !== '§temp' && charId !== '§playground' && !char.trashTime) {
                db.characterOrder.push(charId)
            }
        }
    }


    for (let i = 0; i < db.characterOrder.length; i++) {
        const data = db.characterOrder[i]
        if (typeof (data) !== 'string') {
            if (!data) {
                db.characterOrder.splice(i, 1)
                i--;
                continue
            }
            for (let i2 = 0; i2 < data.data.length; i2++) {
                const data2 = data.data[i2]
                if (!charIdList.includes(data2)) {
                    data.data.splice(i2, 1)
                    i2--;
                }
            }
            db.characterOrder[i] = data
        }
        else {
            if (!charIdList.includes(data)) {
                db.characterOrder.splice(i, 1)
                i--;
            }
        }
    }


}

/**
 * Retrieves the most recent request logs. Kept for the plugin API (v3
 * getFetchLogs), which has always been Promise-returning, so moving the
 * storage server-side is invisible to plugins.
 */
export async function getFetchLogs(limit = 20) {
    return await fetchRequestLogs({ limit, bodies: true })
}

/**
 * Opens a URL in the appropriate environment.
 * 
 * @param {string} url - The URL to open.
 */
export function openURL(url: string) {
    window.open(url, "_blank")
}

/**
 * Converts FormData to a URL-encoded string.
 * 
 * @param {FormData} formData - The FormData to convert.
 * @returns {string} The URL-encoded string.
 */
function formDataToString(formData: FormData): string {
    const params: string[] = [];

    for (const [name, value] of formData.entries()) {
        params.push(`${encodeURIComponent(name)}=${encodeURIComponent(value.toString())}`);
    }

    return params.join('&');
}

/**
 * Class representing a local writer.
 */
export class LocalWriter {
    writer: WritableStreamDefaultWriter

    /**
     * Initializes the writer.
     * 
     * @param {string} [name='Binary'] - The name of the file.
     * @param {string[]} [ext=['bin']] - The file extensions.
     * @returns {Promise<boolean>} - A promise that resolves to a boolean indicating success.
     */
    async init(name = 'Binary', ext = ['bin']): Promise<boolean> {
        const writableStream = streamSaver.createWriteStream(name + '.' + ext[0])
        this.writer = writableStream.getWriter()
        return true
    }

    /**
     * Writes backup data to the file.
     * 
     * @param {string} name - The name of the backup.
     * @param {Uint8Array} data - The data to write.
     */
    async writeBackup(name: string, data: Uint8Array): Promise<void> {
        const encodedName = new TextEncoder().encode(getBasename(name))
        const nameLength = new Uint32Array([encodedName.byteLength])
        await this.writer.write(new Uint8Array(nameLength.buffer))
        await this.writer.write(encodedName)
        const dataLength = new Uint32Array([data.byteLength])
        await this.writer.write(new Uint8Array(dataLength.buffer))
        await this.writer.write(data)
    }

    /**
     * Writes data to the file.
     * 
     * @param {Uint8Array} data - The data to write.
     */
    async write(data: Uint8Array): Promise<void> {
        await this.writer.write(data)
    }

    /**
     * Closes the writer.
     */
    async close(): Promise<void> {
        await this.writer.close()
    }
}

/**
 * Class representing a virtual writer.
 */
export class VirtualWriter {
    buf = new AppendableBuffer()

    /**
     * Writes data to the buffer.
     * 
     * @param {Uint8Array} data - The data to write.
     */
    write(data: Uint8Array): void {
        this.buf.append(data)
    }

    /**
     * Closes the writer. (No operation for VirtualWriter)
     */
    close(): void {
        // do nothing
    }
}

/**
 * Index for fetch operations.
 * @type {number}
 */
let fetchIndex = 0

/**
 * Stores native fetch data.
 * @type {{ [key: string]: StreamedFetchChunk[] }}
 */
let nativeFetchData: { [key: string]: StreamedFetchChunk[] } = {}

/**
 * Interface representing a streamed fetch chunk data.
 * @interface
 */
interface StreamedFetchChunkData {
    type: 'chunk',
    body: string,
    id: string
}

/**
 * Interface representing a streamed fetch header data.
 * @interface
 */
interface StreamedFetchHeaderData {
    type: 'headers',
    body: { [key: string]: string },
    id: string,
    status: number
}

/**
 * Interface representing a streamed fetch end data.
 * @interface
 */
interface StreamedFetchEndData {
    type: 'end',
    id: string
}

/**
 * Type representing a streamed fetch chunk.
 * @typedef {StreamedFetchChunkData | StreamedFetchHeaderData | StreamedFetchEndData} StreamedFetchChunk
 */
type StreamedFetchChunk = StreamedFetchChunkData | StreamedFetchHeaderData | StreamedFetchEndData

/**
 * Interface representing a streamed fetch plugin.
 * @interface
 */
interface StreamedFetchPlugin {
    /**
     * Performs a streamed fetch operation.
     * @param {Object} options - The options for the fetch operation.
     * @param {string} options.id - The ID of the fetch operation.
     * @param {string} options.url - The URL to fetch.
     * @param {string} options.body - The body of the fetch request.
     * @param {{ [key: string]: string }} options.headers - The headers of the fetch request.
     * @returns {Promise<{ error: string, success: boolean }>} - The result of the fetch operation.
     */
    streamedFetch(options: { id: string, url: string, body: string, headers: { [key: string]: string } }): Promise<{ "error": string, "success": boolean }>;

    /**
     * Adds a listener for the specified event.
     * @param {string} eventName - The name of the event.
     * @param {(data: StreamedFetchChunk) => void} listenerFunc - The function to call when the event is triggered.
     */
    addListener(eventName: 'streamed_fetch', listenerFunc: (data: StreamedFetchChunk) => void): void;
}

/**
 * Indicates whether streamed fetch listening is active.
 * @type {boolean}
 */
let streamedFetchListening = false

/**
 * The streamed fetch plugin instance.
 * @type {StreamedFetchPlugin | undefined}
 */
let capStreamedFetch: StreamedFetchPlugin | undefined


/**
 * A class to manage a buffer that can be appended to and deappended from.
 */
export class AppendableBuffer {
    deapended: number = 0
    #buffer: Uint8Array
    #byteLength: number = 0

    /**
     * Creates an instance of AppendableBuffer.
     */
    constructor() {
        this.#buffer = new Uint8Array(128)
    }

    get buffer(): Uint8Array {
        return this.#buffer.slice(0, this.#byteLength)
    }

    /**
     * Appends data to the buffer.
     * @param {Uint8Array} data - The data to append.
     */
    append(data: Uint8Array) {
        // New way (faster)
        const requiredLength = this.#byteLength + data.length
        if (this.#buffer.byteLength < requiredLength) {
            let newLength = this.#buffer.byteLength * 2
            while (newLength < requiredLength) {
                newLength *= 2
            }
            const newBuffer = new Uint8Array(newLength)
            newBuffer.set(this.#buffer)
            this.#buffer = newBuffer
        }
        this.#buffer.set(data, this.#byteLength)
        this.#byteLength += data.length
    }

    /**
     * Deappends a specified length from the buffer.
     * @param {number} length - The length to deappend.
     */
    deappend(length: number) {
        this.#buffer = this.#buffer.slice(length)
        this.deapended += length
        this.#byteLength -= length
    }

    /**
     * Slices the buffer from start to end.
     * @param {number} start - The start index.
     * @param {number} end - The end index.
     * @returns {Uint8Array} - The sliced buffer.
     */
    slice(start: number, end: number) {
        return this.buffer.slice(start - this.deapended, end - this.deapended)
    }

    /**
     * Gets the total length of the buffer including deappended length.
     * @returns {number} - The total length.
     */
    length() {
        return this.#byteLength + this.deapended
    }

    /**
     * Clears the buffer.
     */
    clear() {
        this.#buffer = new Uint8Array(128)
        this.#byteLength = 0
        this.deapended = 0
    }
}

/**
 * Fetches data from a given URL using native fetch or through a proxy.
 * @param {string} url - The URL to fetch data from.
 * @param {Object} arg - The arguments for the fetch request.
 * @param {string} arg.body - The body of the request.
 * @param {Object} [arg.headers] - The headers of the request.
 * @param {string} [arg.method="POST"] - The HTTP method of the request.
 * @param {AbortSignal} [arg.signal] - The signal to abort the request.
 * @param {boolean} [arg.useRisuTk] - Whether to use Risu token.
 * @param {string} [arg.chatId] - The chat ID associated with the request.
 * @returns {Promise<Object>} - A promise that resolves to an object containing the response body, headers, and status.
 * @returns {ReadableStream<Uint8Array>} body - The response body as a readable stream.
 * @returns {Headers} headers - The response headers.
 * @returns {number} status - The response status code.
 * @throws {Error} - Throws an error if the request is aborted or if there is an error in the response.
 */
export interface FetchNativeArgs {
    body?: string | Uint8Array | ArrayBuffer,
    headers?: { [key: string]: string },
    method?: "POST" | "GET" | "PUT" | "DELETE",
    signal?: AbortSignal,
    useRisuTk?: boolean,
    chatId?: string
    interceptor?: string
    requestTimeoutMs?: number
    networkRoute?: 'auto' | 'local_network'
    /** Request-log classification; see GlobalFetchArgs for the same fields. */
    logCategory?: RequestLogCategory
    logSource?: RequestLogSource
    logPurpose?: RequestPurpose
    logModel?: string
    /** Reports which transport was actually used. Fires regardless of
     *  logCategory, so a caller that logs at a higher level (the model-preset
     *  path) can record the true route instead of guessing. */
    onLogRoute?: (route: RequestLogRoute) => void
}

export async function fetchNative(url: string, arg: FetchNativeArgs): Promise<Response> {
    // Logging is OPT-IN: only call sites that tag a category are recorded.
    // Logging everything that passes through here was actively harmful —
    // ComfyUI polls /history once a second, /view returns a PNG that would be
    // text-decoded and stored, an MCP SSE connection stays open for the whole
    // session, and makeProxiedFetch routes the model-preset path through here,
    // which produced a second, untagged row for every preset request.
    if (!arg.logCategory) {
        return fetchNativeRaw(url, arg, { onRoute: arg.onLogRoute })
    }
    // Logging wraps the transport rather than living inside it: fetchNativeRaw
    // returns from several branches (userscript / WS proxy job / proxy2 /
    // direct), and the response body is a stream that must be tee'd exactly
    // once. The scope handles both, and assembles the streamed text so the log
    // records the real response instead of a "Streamed Fetch" placeholder.
    const scope = createRequestLogScope({
        category: arg.logCategory ?? 'other',
        source: arg.logSource ?? 'other',
        purpose: arg.logPurpose ?? defaultRequestPurpose(arg.logSource ?? 'other'),
        chatId: arg.chatId,
        model: arg.logModel,
        streaming: true,
    })
    const logged = scope.wrap(((_input: RequestInfo | URL, _init?: RequestInit) =>
        fetchNativeRaw(url, arg, {
            onRealBody: (body) => scope.setRequestBody(body),
            onRoute: (route) => { scope.setRoute(route); arg.onLogRoute?.(route) },
        })
    ) as typeof fetch)
    try {
        return await logged(url, {
            method: arg.method ?? 'POST',
            headers: arg.headers,
            body: arg.body as BodyInit | undefined,
        })
    } finally {
        // Fire-and-forget: close() waits for the tee'd body to finish
        // assembling, which outlives this return for a streamed response.
        void scope.close()
    }
}

async function fetchNativeRaw(url: string, arg: FetchNativeArgs, hooks?: {
    onRealBody?: (body: string) => void,
    onRoute?: (route: RequestLogRoute) => void,
}): Promise<Response> {
    const useInterceptor = !!arg.interceptor
    if (arg.body === undefined && (arg.method === 'POST' || arg.method === 'PUT')) {
        throw new Error('Body is required for POST and PUT requests')
    }

    arg.method = arg.method ?? 'POST'

    const headers = arg.headers ?? {}
    let realBody: Uint8Array | undefined

    if (arg.method === 'GET' || arg.method === 'DELETE') {
        realBody = undefined
    }
    else if (typeof arg.body === 'string') {
        let body: string = arg.body
        if(useInterceptor) {
            for (const interceptor of bodyIntercepterStore) {
                try {
                    body = await interceptor.callback(body, arg.interceptor) || body
                }
                catch (e) {
                    console.error(e)
                }
            }
        }
        realBody = new TextEncoder().encode(body)
    }
    else if (arg.body instanceof Uint8Array) {
        realBody = arg.body
    }
    else if (arg.body instanceof ArrayBuffer) {
        realBody = new Uint8Array(arg.body)
    }
    else {
        throw new Error('Invalid body type')
    }

    // The logged body is the one actually sent — after any body interceptor
    // rewrote it — which is why it is reported from here rather than from the
    // wrapper's view of arg.body.
    hooks?.onRealBody?.(realBody ? new TextDecoder().decode(realBody) : '')
    const useLocalNetworkRoute = arg.networkRoute === 'local_network' && isLocalNetworkUrl(url)
    const timeoutSignal = buildTimeoutSignal(arg.signal, arg.requestTimeoutMs)
    const requestSignal = timeoutSignal.signal
    const db = getDatabase()
    let throughProxy = !db.usePlainFetch
    if (useLocalNetworkRoute) {
        throughProxy = true
    }

    try {
        if (window.userScriptFetch && !throughProxy) {
            hooks?.onRoute?.('direct')
            return await window.userScriptFetch(url, {
                body: realBody as any,
                headers: headers,
                method: arg.method,
                signal: requestSignal
            })
        }

        // Local network streaming: try WebSocket proxy job, fallback to /proxy2
        const useProxyJobWs = useLocalNetworkRoute
            && arg.interceptor === 'openai_streaming'
            && arg.method === 'POST'
        if (useProxyJobWs) {
            try {
                const res = await fetchViaProxyJobWs(url, {
                    method: arg.method,
                    headers,
                    body: realBody,
                    signal: requestSignal,
                    requestTimeoutMs: arg.requestTimeoutMs,
                })
                hooks?.onRoute?.('proxy')
                return res
            } catch (wsErr) {
                console.warn('[ProxyJobWS] fallback to /proxy2 due to error:', wsErr)
            }
        }

        // Local network non-streaming or WS fallback: go through /proxy2 directly
        if (useLocalNetworkRoute) {
            hooks?.onRoute?.('proxy')
            return await fetchViaProxy2(url, headers, realBody, {
                ...arg,
                signal: requestSignal
            })
        }

        // Try direct fetch first (upstream behavior), fall back to proxy on CORS/network error
        try {
            const res = await fetch(url, {
                body: realBody as any,
                headers: headers,
                method: arg.method,
                signal: requestSignal,
            })
            hooks?.onRoute?.('direct')
            return res
        } catch (e) {
            if (requestSignal?.aborted) throw e
            // The route is only known once the direct attempt has failed, which
            // is why it is reported here rather than guessed up front.
            hooks?.onRoute?.('proxy')
            return await fetchViaProxy2(url, headers, realBody, {
                ...arg,
                signal: requestSignal
            })
        }
    } finally {
        timeoutSignal.cleanup()
    }
}

const defaultProxyJobHeartbeatSec = 15

async function fetchViaProxy2(
    url: string,
    headers: Record<string, string>,
    realBody: Uint8Array | undefined,
    arg: { method?: string, signal?: AbortSignal, useRisuTk?: boolean, requestTimeoutMs?: number }
): Promise<Response> {
    const proxyHeaders: Record<string, string> = {
        "risu-header": encodeURIComponent(JSON.stringify(headers)),
        "risu-url": encodeURIComponent(url),
        "risu-auth": await forageStorage.createAuth(),
        ...(arg.useRisuTk ? { "x-risu-tk": "use" } : {}),
        ...(arg.requestTimeoutMs && { "risu-timeout-ms": Math.max(1, Math.floor(arg.requestTimeoutMs)).toString() }),
        ...(DBState?.db?.requestLocation ? { "risu-location": DBState.db.requestLocation } : {}),
    }

    if (realBody) {
        proxyHeaders["Content-Type"] = headers["Content-Type"] ?? headers["content-type"] ?? "application/json"
    }

    const r = await fetch(`/proxy2`, {
        body: realBody as any,
        headers: proxyHeaders,
        method: arg.method,
        signal: arg.signal
    })

    return new Response(r.body, {
        headers: r.headers,
        status: r.status
    })
}

async function fetchViaProxyJobWs(url: string, arg: {
    method: string,
    headers: Record<string, string>,
    body?: Uint8Array,
    signal?: AbortSignal,
    requestTimeoutMs?: number,
}): Promise<Response> {
    const auth = await forageStorage.createAuth()
    const bodyBase64 = arg.body ? Buffer.from(arg.body).toString('base64') : ''

    const jobRes = await fetch('/proxy-stream-jobs', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'risu-auth': auth,
        },
        body: JSON.stringify({
            url,
            method: arg.method,
            headers: arg.headers,
            bodyBase64,
            timeoutMs: arg.requestTimeoutMs,
            heartbeatSec: defaultProxyJobHeartbeatSec,
        }),
        signal: arg.signal,
    })

    if (!jobRes.ok) {
        throw new Error(`Failed to create proxy stream job: ${jobRes.status} ${await jobRes.text()}`)
    }

    const { jobId } = await jobRes.json() as { jobId: string }
    const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const wsUrl = `${wsProtocol}//${location.host}/proxy-stream-jobs/${encodeURIComponent(jobId)}/ws?risu-auth=${encodeURIComponent(auth)}`

    return new Promise<Response>((resolve, reject) => {
        const ws = new WebSocket(wsUrl)
        let resolved = false
        let responseStatus = 200
        let responseHeaders: Record<string, string> = {}
        let streamController: ReadableStreamDefaultController<Uint8Array> | null = null

        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                streamController = controller
            },
            cancel() {
                ws.close()
                fetch(`/proxy-stream-jobs/${encodeURIComponent(jobId)}`, {
                    method: 'DELETE',
                    headers: { 'risu-auth': auth },
                }).catch(() => {})
            }
        })

        const abortHandler = () => {
            ws.close()
            fetch(`/proxy-stream-jobs/${encodeURIComponent(jobId)}`, {
                method: 'DELETE',
                headers: { 'risu-auth': auth },
            }).catch(() => {})
            if (!resolved) {
                resolved = true
                reject(new DOMException('Aborted', 'AbortError'))
            }
        }

        if (arg.signal) {
            if (arg.signal.aborted) {
                abortHandler()
                return
            }
            arg.signal.addEventListener('abort', abortHandler, { once: true })
        }

        ws.onmessage = (ev) => {
            const event = parseProxyJobWsEvent(typeof ev.data === 'string' ? ev.data : '')
            if (!event) return

            switch (event.type) {
                case 'job_accepted':
                case 'ping':
                    break
                case 'upstream_headers':
                    responseStatus = event.status
                    responseHeaders = event.headers
                    if (!resolved) {
                        resolved = true
                        resolve(new Response(stream, {
                            status: responseStatus,
                            headers: responseHeaders,
                        }))
                    }
                    break
                case 'chunk': {
                    const bytes = decodeProxyJobWsChunk(event.dataBase64)
                    streamController?.enqueue(bytes)
                    break
                }
                case 'error': {
                    const msg = formatProxyStreamErrorMessage(event.status, event.message)
                    if (!resolved) {
                        resolved = true
                        resolve(new Response(msg, {
                            status: event.status ?? 502,
                            headers: { 'content-type': 'text/plain' },
                        }))
                    }
                    streamController?.close()
                    break
                }
                case 'done':
                    streamController?.close()
                    break
            }
        }

        ws.onerror = () => {
            if (!resolved) {
                resolved = true
                reject(new Error('WebSocket connection failed'))
            }
        }

        ws.onclose = () => {
            arg.signal?.removeEventListener('abort', abortHandler)
            try { streamController?.close() } catch { /* already closed */ }
            if (!resolved) {
                resolved = true
                reject(new Error('WebSocket closed before response'))
            }
        }
    })
}

/**
 * Converts a ReadableStream of Uint8Array to a text string.
 * 
 * @param {ReadableStream<Uint8Array>} stream - The readable stream to convert.
 * @returns {Promise<string>} A promise that resolves to the text content of the stream.
 */
export function textifyReadableStream(stream: ReadableStream<Uint8Array>) {
    return new Response(stream).text()
}

/**
 * Toggles the fullscreen mode of the document.
 * If the document is currently in fullscreen mode, it exits fullscreen.
 * If the document is not in fullscreen mode, it requests fullscreen with navigation UI hidden.
 */
export function toggleFullscreen() {
    const fullscreenElement = document.fullscreenElement
    fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({
        navigationUI: "hide"
    })
}

/**
 * Removes non-Latin characters from a string, replaces multiple spaces with a single space, and trims the string.
 * 
 * @param {string} data - The input string to be processed.
 * @returns {string} The processed string with non-Latin characters removed, multiple spaces replaced by a single space, and trimmed.
 */
export function trimNonLatin(data: string) {
    return data.replace(/[^\x00-\x7F]/g, "")
        .replace(/ +/g, ' ')
        .trim()
}

/**
 * A class that provides a blank writer implementation.
 * 
 * This class is used to provide a no-op implementation of a writer, making it compatible with other writer interfaces.
 */
export class BlankWriter {
    constructor() {
    }

    /**
     * Initializes the writer.
     * 
     * This method does nothing and is provided for compatibility with other writer interfaces.
     */
    async init() {
        //do nothing, just to make compatible with other writer
    }

    /**
     * Writes data to the writer.
     * 
     * This method does nothing and is provided for compatibility with other writer interfaces.
     * 
     * @param {string} key - The key associated with the data.
     * @param {Uint8Array|string} data - The data to be written.
     */
    async write(key: string, data: Uint8Array | string) {
        //do nothing, just to make compatible with other writer
    }

    /**
     * Ends the writing process.
     * 
     * This method does nothing and is provided for compatibility with other writer interfaces.
     */
    async end() {
        //do nothing, just to make compatible with other writer
    }
}

export async function loadInternalBackup() {

    const keys = await forageStorage.keys()
    const internalBackups = keys
        .filter((key) => key.startsWith('database/dbbackup-'))
        .sort((a, b) => {
            const aTs = parseInt(a.replace('database/dbbackup-', '').replace('.bin', ''))
            const bTs = parseInt(b.replace('database/dbbackup-', '').replace('.bin', ''))
            return bTs - aTs
        })

    const selectOptions = [
        'Cancel',
        ...(internalBackups.map((a) => {
            return (new Date(parseInt(a.replace('database/dbbackup-', '').replace('dbbackup-', '')) * 100)).toLocaleString()
        }))
    ]

    const alertResult = parseInt(
        await alertSelect(selectOptions)
    ) - 1

    if (alertResult === -1) {
        return
    }

    const selectedBackup = internalBackups[alertResult]

    const data = await forageStorage.getItem(selectedBackup)

    const backupDecoded = await decodeRisuSave(Buffer.from(data) as unknown as Uint8Array)
    setDatabase(backupDecoded)

    notifySuccess('Loaded backup')



}

/**
 * A debugging class for performance measurement.
*/

export class PerformanceDebugger {
    kv: { [key: string]: number[] } = {}
    startTime: number
    endTime: number

    /**
     * Starts the timing measurement.
    */
    start() {
        this.startTime = performance.now()
    }

    /**
     * Ends the timing measurement and records the time difference.
     * 
     * @param {string} key - The key to associate with the recorded time.
    */
    endAndRecord(key: string) {
        this.endTime = performance.now()
        if (!this.kv[key]) {
            this.kv[key] = []
        }
        this.kv[key].push(this.endTime - this.startTime)
    }

    /**
     * Ends the timing measurement, records the time difference, and starts a new timing measurement.
     * 
     * @param {string} key - The key to associate with the recorded time.
    */
    endAndRecordAndStart(key: string) {
        this.endAndRecord(key)
        this.start()
    }

    /**
     * Logs the average time for each key to the console.
    */
    log() {
        let table: { [key: string]: number } = {}

        for (const key in this.kv) {
            table[key] = this.kv[key].reduce((a, b) => a + b, 0) / this.kv[key].length
        }


        console.table(table)
    }

    combine(other: PerformanceDebugger) {
        for (const key in other.kv) {
            if (!this.kv[key]) {
                this.kv[key] = []
            }
            this.kv[key].push(...other.kv[key])
        }
    }
}

export function getLanguageCodes() {
    let languageCodes: {
        code: string
        name: string
    }[] = []

    for (let i = 0x41; i <= 0x5A; i++) {
        for (let j = 0x41; j <= 0x5A; j++) {
            languageCodes.push({
                code: String.fromCharCode(i) + String.fromCharCode(j),
                name: ''
            })
        }
    }

    languageCodes = languageCodes.map(v => {
        return {
            code: v.code.toLocaleLowerCase(),
            name: new Intl.DisplayNames([
                DBState.db.language === 'cn' ? 'zh' : DBState.db.language
            ], {
                type: 'language',
                fallback: 'none'
            }).of(v.code)
        }
    }).filter((a) => {
        return a.name
    }).sort((a, b) => a.name.localeCompare(b.name))

    return languageCodes
}

export function getVersionString(): string {
    return nodeOnlyVer
}

export function toGetter<T extends object>(
    getterFn: () => T,
    args?: {
        //blocks this.children from being accessed
        restrictChildren:string[]
    }
): T {

    const dummyTarget = () => { };

    return new Proxy(dummyTarget, {
        get(target, prop, receiver) {

            const realInstance = getterFn();
            
            if (args?.restrictChildren && args.restrictChildren.includes(prop as string)) {
                throw new Error(`Access to property '${String(prop)}' is restricted`);
            }

            if (realInstance === null || realInstance === undefined) {
                return (realInstance as any)[prop];
            }

            const value = Reflect.get(realInstance as object, prop);

            if (typeof value === 'function') {
                return value.bind(realInstance);
            }

            return value;
        },

        set(target, prop, value, receiver) {

            if(args?.restrictChildren && args.restrictChildren.includes(prop as string)) {
                throw new Error(`Access to property '${String(prop)}' is restricted`);
            }
            const realInstance = getterFn();
            return Reflect.set(realInstance as object, prop, value, receiver);
        },

        has(target, prop) {
            const realInstance = getterFn();
            return Reflect.has(realInstance as object, prop);
        },

        ownKeys(target) {
            const realInstance = getterFn();
            return Reflect.ownKeys(realInstance as object);
        },

        construct(target, argArray, newTarget) {
            const realInstance = getterFn() as any;
            return new realInstance(...argArray);
        },

        deleteProperty(target, prop) {
            const realInstance = getterFn();
            return Reflect.deleteProperty(realInstance as object, prop);
        },

        getPrototypeOf() {
            const realInstance = getterFn();
            return Reflect.getPrototypeOf(realInstance as object);
        }
    }) as unknown as T;
}

const countriesWithAiLaw = new Set<string>([

    // EU
    // AI Act
    // https://artificialintelligenceact.eu/
    
    "AT",
    "BE",
    "BG",
    "HR",
    "CY",
    "CZ",
    "DK",
    "EE",
    "FI",
    "FR",
    "DE",
    "EL",
    "GR",
    "HU",
    "IE",
    "IT",
    "LV",
    "LT",
    "LU",
    "MT",
    "NL",
    "PL",
    "PT",
    "RO",
    "SK",
    "SI",
    "ES",
    "SE",

    //China 
    //Measures for Labeling of AI-Generated Synthetic Content
    // 关于印发《人工智能生成合成内容标识办法》的通知 
    // https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm
    "CN",

    //Although CN Law doesn't apply, just in case
    "HK",
    "MO",

    //TW isn't under mainland china jurisdiction
    //de facto, de jure in TW law, unlike HK and MO,
    //So we don't include it for now
    //"TW", 

    // Republic of Korea
    // AI Basic Act
    // 인공지능 발전과 신뢰 기반 조성 등에 관한 기본법
    // https://www.law.go.kr/%EB%B2%95%EB%A0%B9/%EC%9D%B8%EA%B3%B5%EC%A7%80%EB%8A%A5%20%EB%B0%9C%EC%A0%84%EA%B3%BC%20%EC%8B%A0%EB%A2%B0%20%EA%B8%B0%EB%B0%98%20%EC%A1%B0%EC%84%B1%20%EB%93%B1%EC%97%90%20%EA%B4%80%ED%95%9C%20%EA%B8%B0%EB%B3%B8%EB%B2%95/(20676,20250121)
    "KR",

    // Vietnam
    // Digital Tech Law
    // Luật Công nghệ số
    "VN",

])

export function aiLawApplies(): boolean {

    //TODO: implement actual logic
    //lets now assume it always applies
    //so we don't have legal issues later

    return true
}

export function aiWatermarkingLawApplies(): boolean {

    //TODO: implement actual logic
    //lets now assume it is false for now,
    //becuase very few countries have it for now
    return false
}

export const chatFoldedState = $state<{
    data: null| {
        targetCharacterId: string,
        targetChatId: string,
        targetMessageId: string,
    }
}>({
    data: null
})

//Since its exported, we cannot use $derived here
export let chatFoldedStateMessageIndex = $state({
    index: -1
})

$effect.root(() => {
    $effect(() => {
        if(!chatFoldedState.data){
            return
        }
        const char = DBState.db.characters[selIdState.selId]
        const chat = char.chats[char.chatPage]
        if(chatFoldedState.data.targetCharacterId !== char.chaId){
            chatFoldedState.data = null
        }
        if(chatFoldedState.data.targetChatId !== chat.id){
            chatFoldedState.data = null
        }
    })

    $effect(() => {
        if(chatFoldedState.data === null){
            chatFoldedStateMessageIndex.index = -1
            return
        }
        const char = DBState.db.characters[selIdState.selId]
        const chat = char.chats[char.chatPage]
        const messageIndex = chat.message.findIndex((v) => {
            return chatFoldedState.data?.targetMessageId === v.chatId
        })
        if(messageIndex === -1){
            console.warn('Target message for folding id' + chatFoldedState.data?.targetMessageId + ' not found')
            chatFoldedStateMessageIndex.index = -1
            return
        }
        chatFoldedStateMessageIndex.index = messageIndex
    })
})

export function foldChatToMessage(targetMessageIdOrIndex: string | number) {
    let targetMessageId = ''
    if (typeof targetMessageIdOrIndex === 'number') {
        const char = getCurrentCharacter()
        const chat = char.chats[char.chatPage]
        const message = chat.message[targetMessageIdOrIndex]
        targetMessageId = message.chatId
    }
    else{
        targetMessageId = targetMessageIdOrIndex
    }
    const char = getCurrentCharacter()
    const chat = char.chats[char.chatPage]
    chatFoldedState.data = {
        targetCharacterId: char.chaId,
        targetChatId: chat.id,
        targetMessageId: targetMessageId,
    }
}

export function changeChatTo(IdOrIndex: string | number) {
    let index = -1
    if (typeof IdOrIndex === 'number') {
        index = IdOrIndex
    }

    if (typeof IdOrIndex === 'string') {
        const currentCharacter = getCurrentCharacter()
        index = currentCharacter.chats.findIndex((v) => {
            return v.id === IdOrIndex
        })
    }

    if(index === -1){
        return
    }

    chatDeselected.set(false)
    const char = DBState.db.characters[selIdState.selId]
    char.chatPage = index
    const newChat = char.chats[index]
    if(newChat){
        reportActiveChat({
            characterId: char.chaId,
            characterName: char.name,
            chatId: newChat.id,
            chatName: newChat.name,
        })
        if(newChat._placeholder){
            const capturedIndex = index
            let cancelled = false
            loadingOverlayStore.set({ active: true, text: language.loading ?? '', onCancel: () => {
                cancelled = true
                chatDeselected.set(true)
                loadingOverlayStore.set({ active: false, text: '', onCancel: null })
            }})
            void ensureChatHydrated(char.chats, capturedIndex, char.chaId).then((hydrated) => {
                if(cancelled) return
                if(hydrated && char.chatPage === capturedIndex) {
                    loadChatBindings(hydrated)
                    reportActiveChat({
                        characterId: char.chaId,
                        characterName: char.name,
                        chatId: hydrated.id,
                        chatName: hydrated.name,
                    })
                }
            }).catch((e) => {
                console.error('[changeChatTo] hydration failed:', e)
            }).finally(() => {
                if(!cancelled) loadingOverlayStore.set({ active: false, text: '', onCancel: null })
            })
        } else {
            loadChatBindings(newChat)
        }
    }
    ReloadGUIPointer.set(Math.random())
}

export function createChatCopyName(originalName: string, type: 'Copy' | 'Branch'): string {
    const char = getCurrentCharacter()
    const existing = char?.chats ?? []
    if (type === 'Copy') {
        return createIncrementedCopyDisplayName(originalName, existing)
    }
    let name = originalName.replaceAll(/\(((Copy|Branch)( \d+)?)\)$/g, '').trim()
    let copyIndex = 1
    let newName = `${name} (${type})`
    while (hasDisplayNameCollision(newName, existing)) {
        copyIndex++
        newName = `${name} (${type} ${copyIndex})`
    }
    return newName
}
