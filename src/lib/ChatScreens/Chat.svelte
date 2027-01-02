<script lang="ts">
    import { isOocAssistantTurn } from 'src/ts/risubard/oocTurns'
    import { ArrowLeft, ArrowLeftRightIcon, ArrowRight, BotIcon, BookOpenCheck, CopyIcon, PowerOff, GitBranch, HamburgerIcon, LanguagesIcon, MenuIcon, PencilIcon, RefreshCcwIcon, SearchIcon, SplitIcon, TrashIcon, UserIcon, Volume2Icon, Scissors, EyeOff } from "@lucide/svelte"
    import ClipboardCopyIcon from '@lucide/svelte/icons/clipboard-copy'
    import { buildArcaClipboardHtml, exportArcaHtml, resolveArcaImageSource, resolveArcaLineHeightRatio } from 'src/ts/arcaExport'
    import { renderArcaComplexBlock } from 'src/ts/arcaSnapshot'
    import { aiLawApplies, changeChatTo, foldChatToMessage, getFileSrc, createChatCopyName, forageStorage, requestImmediateSave, trackChatForSave } from "src/ts/globalApi.svelte"
    import { retractWikiEventsBySourceMessages } from "src/ts/risubard/memoryWiki"
    import { announceRisuBardMemoryUpdated } from "src/ts/risubard/memoryEvents"
    import { completeMemoryWikiFork, forkMemoryWiki } from "src/ts/risubard/memoryWikiFork"
    import { canBranchFromMessage, isHistoricalBranch } from "src/ts/risubard/chatHistoryPolicy"
    import { resetImportedBardWikiState } from "src/ts/risubard/chatImportMemory"
    import { ColorSchemeTypeStore } from "src/ts/gui/colorscheme"
    import { getModelInfo } from "src/ts/model/modellist"
    import { runLuaButtonTrigger, runLuaInteractionTrigger } from 'src/ts/process/scriptings'
    import { risuChatParser } from "src/ts/process/scripts"
    import { runTrigger } from 'src/ts/process/triggers'
    import { sayTTS } from "src/ts/process/tts"
    import { DBState, ReloadChatPointer, CurrentTriggerIdStore, popupStore } from 'src/ts/stores.svelte'

    import { capitalize, getUserIcon, getUserName, sleep } from "src/ts/util"
    import { onDestroy, onMount } from "svelte"
    import { get, type Unsubscriber } from "svelte/store"
    import { v4 as uuidv4, v4 } from 'uuid'
    import { language } from "../../lang"
    import { alertClear, alertConfirm, alertConfirmMulti, alertInput, alertRequestData, alertWait, notifyError, notifyInfo, notifySuccess, type AlertAction } from "../../ts/alert"
    import { ParseMarkdown, type CbsConditions, type simpleCharacterArgument } from "../../ts/parser/parser.svelte"
    import { getLLMCache, setLLMCache } from "../../ts/translator/translator"
    import { getCurrentCharacter, normalizeChat, type MessageGenerationInfo, type StreamingDisplayOptimizationMode } from "../../ts/storage/database.svelte"
    import { captureGenerationTarget, createGenerationScope, type GenerationTarget } from 'src/ts/process/generationTarget'
    import { selectedCharID } from "../../ts/stores.svelte"
    import { HideIconStore, ReloadGUIPointer, selIdState } from "../../ts/stores.svelte"
    import AutoresizeArea from "../UI/GUI/TextAreaResizable.svelte"
    import ChatBody from './ChatBody.svelte'
    import { removeInlayOccurrence } from './inlayImageControls'
    import PopupButton from "../UI/PopupButton.svelte";
    import PartialEditController from './PartialEditController.svelte';
    import { createInlineBodyEditor } from './inlineBodyEdit';
    import RisuBardTurnReceipt from './RisuBardTurnReceipt.svelte';
    import type { CanonicalTurnReceipt } from 'src/ts/risubard/memoryWiki';
    import FirstMessageStudioRuntime from '../FirstMessageStudio/FirstMessageStudioRuntime.svelte'
    import {
        readFirstMessageStudioVariables,
        shouldRenderFirstMessageStudio,
        writeFirstMessageStudioVariables,
        type FirstMessageStudioRuntime as FirstMessageStudioRuntimeState,
    } from 'src/ts/firstMessageStudio'
    import type { character as Character } from 'src/ts/storage/database.svelte'
    import { createRisuTriggerActivation } from './risuTriggerActivation'
    import { debugTiming } from 'src/ts/debugTiming'
    import { mergeTriggerChat } from './triggerResultMerge'
    import { defaultGuiReloadScheduler, shouldApplyGuiReloadImmediately } from './guiReloadScheduler'
    import { getChatVar } from 'src/ts/parser/chatVar.svelte'
    import { Popover } from 'bits-ui'

    let viewportWidth = $state(window.innerWidth)
    let inlineMessageActions = $derived(viewportWidth >= 640 || DBState.db.mobileMessageActionsInline === true)
    let mobileActionsOpen = $state(false)
    let translating = $state(false)
    let editMode = $state(false)
    let statusMessage:string = $state('')
    let retranslate = $state(false)
    let memoryConfirming = $state(false)
    let editTranslationMode = $state(false)
    let editTranslationText = $state('')
    let bodyRoot:HTMLElement|null = $state(null)
    interface Props {
        message?: string;
        name?: string;
        largePortrait?: boolean;
        isLastMemory: boolean;
        img?: string|Promise<string>;
        idx?: number;
        messageGenerationInfo?: MessageGenerationInfo|null;
        rerollIcon?: boolean|'dynamic'|'force';
        role?: string;
        turnNumber?: number;
        totalLength?: number;
        onReroll?: () => void;
        onNextSwipe?: () => void;
        unReroll?: () => void;
        onDeleteSwipe?: () => void;
        onConfirmMemory?: (messageId: string) => Promise<boolean>;
        onReanalyzeMemory?: (messageId: string) => Promise<boolean>;
        memoryConfirmed?: boolean;
        canonicalReceipt?: CanonicalTurnReceipt;
        character?: simpleCharacterArgument|string|null;
        firstMessage?: boolean;
        altGreeting?: boolean;
        currentPage?: number;
        totalPages?: number;
        isComment?: boolean;
        disabled?: boolean | 'allBefore';
        isOptimizedStreamingMessage?: boolean;
        streamingOptimizationMode?: StreamingDisplayOptimizationMode;
        rawStreamingText?: string;
        readOnly?: boolean;
    }

    let {
        message = $bindable(''),
        name = '',
        largePortrait = false,
        isLastMemory,
        img = '',
        idx = -1,
        rerollIcon = false,
        messageGenerationInfo = null,
        role = null,
        turnNumber,
        totalLength = 0,
        onReroll = () => {},
        onNextSwipe = () => {},
        unReroll = () => {},
        onDeleteSwipe = () => {},
        onConfirmMemory = async () => false,
        onReanalyzeMemory = async () => false,
        memoryConfirmed = false,
        canonicalReceipt,
        character = null,
        firstMessage = false,
        altGreeting = false,
        currentPage = 1,
        totalPages = 1,
        isComment = false,
        disabled = false,
        isOptimizedStreamingMessage = false,
        streamingOptimizationMode = 'off',
        rawStreamingText = message,
        readOnly = false,
    }: Props = $props();

    let msgDisplay = $state('')
    let translated = $state(false)
    let partialEditEnabled = $state(true)

    export function updateRerollControls(state: Pick<Props, 'rerollIcon' | 'onNextSwipe' | 'onDeleteSwipe' | 'currentPage' | 'totalPages'>) {
        rerollIcon = state.rerollIcon ?? false
        onNextSwipe = state.onNextSwipe ?? (() => {})
        onDeleteSwipe = state.onDeleteSwipe ?? (() => {})
        currentPage = state.currentPage ?? 1
        totalPages = state.totalPages ?? 1
    }

    export function updateStreamingDisplay(state: {
        isOptimizedStreamingMessage: boolean
        streamingOptimizationMode: StreamingDisplayOptimizationMode
        rawStreamingText: string
        messageGenerationInfo?: MessageGenerationInfo
        memoryConfirmed?: boolean
        canonicalReceipt?: CanonicalTurnReceipt
    }){
        isOptimizedStreamingMessage = state.isOptimizedStreamingMessage
        streamingOptimizationMode = state.streamingOptimizationMode
        rawStreamingText = state.rawStreamingText
        if (!editMode) message = state.rawStreamingText
        messageGenerationInfo = state.messageGenerationInfo ?? null
        memoryConfirmed = state.memoryConfirmed ?? false
        canonicalReceipt = state.canonicalReceipt
    }

    export function updateTotalLength(nextTotalLength: number) {
        if (totalLength === nextTotalLength) return
        const prevTotalLength = totalLength
        totalLength = nextTotalLength
        if (idx >= 0 && !editMode && !renderRawStreaming && (idx > prevTotalLength - 6 || idx > nextTotalLength - 6)) {
            updateDisplayedMessage()
        }
    }

    async function rm(){
        const messages = DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message
        const cascadeCount = messages.length - idx
        const singleDeleteLabel = language.removeMessageOnly.includes('{}')
            ? language.removeMessageOnly.replace('{}', '1')
            : `${language.removeMessageOnly} (1)`

        const actions: AlertAction[] = [
            {
                label: singleDeleteLabel,
                variant: 'destructive',
            },
        ]
        if(cascadeCount > 1){
            actions.push({
                label: language.removeMessageAndAfter.replace('{}', cascadeCount.toString()),
                variant: 'destructive',
            })
        }
        const sel = await alertConfirmMulti(language.bardWikiDeleteWarning, actions)
        if(sel < 0) return
        const currentCharacter = DBState.db.characters[selIdState.selId]
        const currentChat = currentCharacter.chats[currentCharacter.chatPage]
        let msg = currentChat.message
        const removedMessages = sel === 1 ? msg.slice(idx) : [msg[idx]]
        const sourceMessageIds = removedMessages.filter((message) =>
            typeof message?.chatId === 'string'
            && message.chatId.length > 0
        ).map((message) => message.chatId as string)
        if(sourceMessageIds.length > 0 && currentCharacter.chaId && currentChat.id){
            try {
                const { retractedIds } = await retractWikiEventsBySourceMessages({
                    characterId: currentCharacter.chaId,
                    chatId: currentChat.id,
                    sourceMessageIds,
                    fetchImpl: fetch,
                    createAuth: () => forageStorage.createAuth(),
                })
                if(retractedIds.length > 0){
                    announceRisuBardMemoryUpdated({
                        characterId: currentCharacter.chaId,
                        chatId: currentChat.id,
                    })
                }
            }
            catch(error){
                notifyInfo(`연결된 BardWiki 사건을 철회하지 못해 메시지 삭제를 중단했습니다: ${error instanceof Error ? error.message : String(error)}`)
                return
            }
        }
        if(sel === 1){
            msg = msg.slice(0, idx)
            notifySuccess(language.messagesRemoved.replace('{}', cascadeCount.toString()))
        }
        else{
            msg.splice(idx, 1)
            notifySuccess(language.messageRemoved)
        }
        DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message = msg
    }

    async function edit(){
        const msg = DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx]
        msg.data = message
        if (msg.swipes && msg.swipeId !== undefined) {
            msg.swipes[msg.swipeId] = message
        }
    }

    function handlePartialEditSave(e: CustomEvent<{ newData: string }>) {
        if (idx >= 0) {
            message = e.detail.newData
            const msg = DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx]
            msg.data = e.detail.newData
            if (msg.swipes && msg.swipeId !== undefined) {
                msg.swipes[msg.swipeId] = e.detail.newData
            }
            displaya(e.detail.newData)
        }
    }

    function removeInlayImage(id: string, occurrence: number) {
        if (readOnly || idx < 0 || editMode || translated || isOptimizedStreamingMessage) return
        const current = DBState.db.characters[selIdState.selId]
        const chat = current?.chats[current.chatPage]
        const msg = chat?.message[idx]
        if (chat?.isStreaming || !msg || msg.data !== message) return
        // Display scripts can hide or duplicate tokens. Do not guess which source occurrence to edit.
        const sourceCount = Array.from(msg.data.matchAll(/{{(?:inlay|inlayed|inlayeddata)::(.+?)}}/g))
            .filter(match => match[1] === id).length
        const rendered = Array.from(bodyRoot?.querySelectorAll<HTMLElement>('[data-inlay-image-id], [data-inlay-id]') ?? [])
            .filter(element => (element.dataset.inlayImageId ?? element.dataset.inlayId) === id)
        if (sourceCount !== rendered.length || rendered.some((element, index) => Number(element.dataset.inlayOccurrence) !== index)) return
        const newData = removeInlayOccurrence(msg.data, id, occurrence)
        if (newData === msg.data) return
        handlePartialEditSave(new CustomEvent('save', { detail: { newData } }))
    }

    function getCbsCondition(){
        try{
            const cbsConditions:CbsConditions = {
                firstmsg: firstMessage ?? false,
                chatRole: role ?? DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage]?.message?.[idx]?.role ?? null,
            }
            return cbsConditions
        }
        catch(e){
            return {
                firstmsg: firstMessage ?? false,
                chatRole: role ?? null,
            }
        }
    }

    function getFirstMessageStudioContext() {
        const current = DBState.db.characters[selIdState.selId] as Character | undefined
        const chat = current?.chats?.[current.chatPage]
        const project = current?.type === 'character' ? current.firstMessageStudio : undefined
        const scriptstate = chat?.scriptstate ?? {}
        return {
            project,
            variables: readFirstMessageStudioVariables(scriptstate, current?.defaultVariables ?? ''),
            assets: current?.type === 'character' ? current.additionalAssets ?? [] : [],
            visible: shouldRenderFirstMessageStudio(firstMessage, project, scriptstate, current?.defaultVariables ?? ''),
        }
    }

    function finishMessageEdit(event: KeyboardEvent) {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            editMode = false
            edit()
        }
    }

    function handleFirstMessageStudioChange(runtime: FirstMessageStudioRuntimeState) {
        const current = DBState.db.characters[selIdState.selId] as Character | undefined
        const chat = current?.chats?.[current.chatPage]
        if (!chat) return
        chat.scriptstate = writeFirstMessageStudioVariables(chat.scriptstate ?? {}, runtime.variables)
        ReloadChatPointer.update((value) => ({
            ...value,
            [idx]: (value[idx] ?? 0) + 1,
        }))
    }

    async function getTranslationCacheKey(): Promise<string> {
        if(DBState.db.translateBeforeHTMLFormatting){
            return msgDisplay
        }
        if(!DBState.db.legacyTranslation){
            return await ParseMarkdown(msgDisplay, character, 'pretranslate', idx, getCbsCondition())
        }
        return await ParseMarkdown(msgDisplay, character, 'notrim', idx, getCbsCondition())
    }

    async function loadTranslationForEdit() {
        const key = await getTranslationCacheKey()
        const cached = await getLLMCache(key)
        editTranslationText = cached ?? ''
        editTranslationMode = true
    }

    async function saveTranslationEdit() {
        const key = await getTranslationCacheKey()
        await setLLMCache(key, editTranslationText)
        editTranslationMode = false
    }

    function displaya(message:string){
        msgDisplay = risuChatParser(message, {chara: name, chatID: idx, rmVar: true, visualize: true, cbsConditions: getCbsCondition()})
    }

    const setStatusMessage = (message:string, timeout:number = 0)=>{
        statusMessage = message
        if(timeout === 0) return
        setTimeout(() => {
            statusMessage = ''
        }, timeout)
    }


    let blankMessage = $derived((message === '{{none}}' || message === '{{blank}}' || message === '') && idx === -1 && !altGreeting || isComment)
    let displayMessage = $derived(isOptimizedStreamingMessage ? rawStreamingText : message)
    let renderRawStreaming = $derived(isOptimizedStreamingMessage && streamingOptimizationMode === 'strong')
    let messageReloadPointer = $derived($ReloadChatPointer[idx] ?? 0)
    let appliedGuiReload = $state(get(ReloadGUIPointer))
    const guiReloadToken = {}
    let triggerSourceDepth = 0

    function updateDisplayedMessage(){
        if(renderRawStreaming){
            return
        }
        displaya(displayMessage)
    }

    function applyGuiReloadVersion(version: number){
        defaultGuiReloadScheduler.cancel(guiReloadToken)
        appliedGuiReload = version
        updateDisplayedMessage()
    }

    $effect.pre(() => {
        void messageReloadPointer
        const currentGui = get(ReloadGUIPointer)
        if (appliedGuiReload !== currentGui) {
            defaultGuiReloadScheduler.cancel(guiReloadToken)
            appliedGuiReload = currentGui
        }
        updateDisplayedMessage()
    });

    const unsubscribers:Unsubscriber[] = []

    onMount(()=>{
        let initializedGuiReload = false
        unsubscribers.push(ReloadGUIPointer.subscribe((v) => {
            if (!initializedGuiReload) {
                initializedGuiReload = true
                if (v !== appliedGuiReload) {
                    applyGuiReloadVersion(v)
                }
                return
            }
            if (v === appliedGuiReload) return
            if (shouldApplyGuiReloadImmediately({
                idx,
                totalLength,
                firstMessage,
                isTriggerSource: triggerSourceDepth > 0,
                element: bodyRoot,
            })) {
                applyGuiReloadVersion(v)
                return
            }
            defaultGuiReloadScheduler.schedule(guiReloadToken, {
                idx,
                element: bodyRoot,
                flush: () => {
                    const latest = get(ReloadGUIPointer)
                    if (latest === appliedGuiReload) return
                    appliedGuiReload = latest
                    updateDisplayedMessage()
                },
            })
        }))
    })

    onDestroy(()=>{
        defaultGuiReloadScheduler.cancel(guiReloadToken)
        unsubscribers.forEach(u => u())
        inlineEditor?.destroy()
    })

    let inlineEditor: ReturnType<typeof createInlineBodyEditor> | null = null
    let inlineEditorRoot: HTMLElement | null = null

    function inlineEditAllowed() {
        const chat = DBState.db.characters[selIdState.selId]?.chats[DBState.db.characters[selIdState.selId].chatPage]
        return !!DBState.db.inlineBodyEdit && !readOnly && idx >= 0 && !editMode && !translated
            && !isOptimizedStreamingMessage && !chat?.isStreaming && !!bodyRoot
    }

    function getInlineEditor() {
        if (!bodyRoot) return null
        if (inlineEditor && inlineEditorRoot === bodyRoot) return inlineEditor
        inlineEditor?.destroy()
        inlineEditorRoot = bodyRoot
        inlineEditor = createInlineBodyEditor({
            root: bodyRoot,
            getSource: () => {
                const current = DBState.db.characters[selIdState.selId]
                const msg = current?.chats[current.chatPage]?.message[idx]
                return msg && msg.data === message ? msg.data : null
            },
            onCommit: (newData) => handlePartialEditSave(new CustomEvent('save', { detail: { newData } })),
            onRejected: () => notifyInfo(language.inlineBodyEditRejected),
        })
        return inlineEditor
    }

    function RenderGUIHtml(html:string){
        try {
            const parser = new DOMParser()
            const doc = parser.parseFromString(risuChatParser(html ?? '', {cbsConditions: getCbsCondition()}), 'text/html')
            return doc.body   
        } catch (error) {
            const placeholder = document.createElement('div')
            return placeholder
        }
    }

    async function activateButtonTrigger(origin: Element) {
        if(readOnly) return
        const currentChar = getCurrentCharacter()
        if(!currentChar){
            return
        }
        // A slow trigger (e.g. a Lightboard reroll) may finish after the user
        // switched chats; its result belongs to the chat the button was in.
        let target: GenerationTarget
        try {
            target = captureGenerationTarget(currentChar)
        }
        catch {
            return
        }
        const triggerScope = createGenerationScope(() => DBState.db.characters, target)
        const sourceChat = triggerScope.chat

        const triggerName = origin.getAttribute('risu-trigger')
        const triggerId = origin.getAttribute('risu-id')
        const btnEvent = origin.getAttribute('risu-btn')

        debugTiming.click(triggerName || btnEvent || '?')
        // Shallow copy only when fast buttons are enabled, avoiding JSON.stringify of large scriptstates on every click.
        const fastButtonsBefore = getChatVar('__risubard_fast_buttons', undefined, sourceChat) === '1'
        const stateBefore = fastButtonsBefore ? { ...(sourceChat?.scriptstate ?? {}) } : undefined
        // A script may redraw this message (reloadChat) or the whole chat (reloadDisplay / varChanged) itself;
        // avoid queuing another redraw wave on top of it when writeTriggerResult makes no further changes.
        let reloadBefore: number | undefined
        ReloadChatPointer.update((v) => { reloadBefore = v[idx] ?? 0; return v })
        const reloadGUIBefore = get(ReloadGUIPointer)
        triggerSourceDepth += 1
        let triggerResult: any
        try {
            triggerResult =
                triggerName ?
                    await runTrigger(currentChar, 'manual', {
                        chat: sourceChat,
                        manualName: triggerName,
                        triggerId: triggerId || undefined,
                    }) :
                btnEvent ?
                    await runLuaButtonTrigger(currentChar, btnEvent, sourceChat) :
                null
        }
        finally {
            triggerSourceDepth -= 1
        }

        debugTiming.stage('trigger finished')
        writeTriggerResult(target, triggerScope, triggerResult, stateBefore, reloadBefore, reloadGUIBefore)
        debugTiming.stage('result written')
        debugTiming.afterPaint('painted (two frames later)')

        if(triggerName && triggerId) {
            setTimeout(() => {
                CurrentTriggerIdStore.set(null)
            }, 100) // Small delay to allow display mode to complete
        }
    }

    function sameScriptstate(before: Record<string, unknown>, after: Record<string, unknown>) {
        const keys = Object.keys(before)
        if (keys.length !== Object.keys(after).length) return false
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i]
            if (!Object.hasOwn(after, key) || before[key] !== after[key]) return false
        }
        return true
    }

    function writeTriggerResult(
        target: GenerationTarget,
        triggerScope: ReturnType<typeof createGenerationScope>,
        triggerResult: any,
        stateBefore?: Record<string, unknown>,
        reloadBefore?: number,
        reloadGUIBefore?: number,
    ) {
        if(!triggerResult?.chat) return
        let merged: 'same' | 'merged' | false = false
        try {
            const nextChat = normalizeChat(triggerResult.chat)
            merged = mergeTriggerChat(triggerScope.chat, nextChat)
            if(!merged){
                triggerScope.chat = nextChat
            }
            // The message redraws even when the chat looks unchanged: a script may keep its state outside the
            // chat variables (global variables, Lua), and 0.9.80 skipping this left such buttons needing two clicks.
            // Only a bot that opted in (chat variable __risubard_fast_buttons = 1) skips a click that changed nothing.
            const fastButtons = getChatVar('__risubard_fast_buttons', undefined, triggerScope.chat) === '1'
            if(fastButtons && merged === 'same' && stateBefore !== undefined && sameScriptstate(stateBefore, triggerScope.chat?.scriptstate ?? {})){
                debugTiming.stage('fast buttons: nothing changed, no redraw')
                return
            }
            debugTiming.stage(merged ? 'chat merged (messages kept), redraw requested' : 'chat replaced, redraw requested')
            // Only the chat on screen is tracked for saving; queue any other
            // chat or the result is lost on reload.
            const openChar = getCurrentCharacter()
            const isOpen = openChar?.chaId === target.characterId
                && openChar.chats[openChar.chatPage]?.id === target.chatId
            if(!isOpen){
                trackChatForSave(target.characterId, target.chatId)
                void Promise.resolve(requestImmediateSave()).catch((error) => {
                    console.warn('[button trigger] save request failed:', error)
                })
            }
        }
        catch (error) {
            // The source chat was deleted while the trigger ran.
            console.warn('[button trigger] result dropped:', error)
        }
        if (merged === 'same' && reloadGUIBefore !== undefined && get(ReloadGUIPointer) !== reloadGUIBefore) {
            debugTiming.stage('the trigger already redrew every message')
            return
        }
        ReloadChatPointer.update((v) => {
            if (reloadBefore !== undefined && (v[idx] ?? 0) !== reloadBefore) {
                debugTiming.stage('the script already redrew this message')
                return v
            }
            v[idx] = (v[idx] ?? 0) + 1
            return v
        })
    }

    const buttonTriggerActivation = createRisuTriggerActivation(activateButtonTrigger, {
        pointerDownFallback: navigator.userAgent.includes('Firefox/'),
    })

    async function handleFormTriggerWithin(event: SubmitEvent) {
        const form = event.target as HTMLFormElement
        const submitter = event.submitter as HTMLButtonElement | HTMLInputElement | null
        const method = submitter?.hasAttribute('formmethod') ? submitter.formMethod : form.method
        // A form in a message must never navigate away, reload the page or post
        // elsewhere. method="dialog" only closes its <dialog>, so it goes through.
        if (method !== 'dialog') {
            event.preventDefault()
        }
        if(readOnly) return

        const formEvent = form.getAttribute('risu-form')
        if (!formEvent) {
            return
        }
        const currentChar = getCurrentCharacter()
        if (!currentChar) {
            return
        }
        let target: GenerationTarget
        try {
            target = captureGenerationTarget(currentChar)
        }
        catch {
            return
        }
        const triggerScope = createGenerationScope(() => DBState.db.characters, target)
        const sourceChat = triggerScope.chat

        const data: Record<string, FormDataEntryValue | FormDataEntryValue[]> = Object.create(null)
        for (const [key, value] of new FormData(form, event.submitter)) {
            if (Object.hasOwn(data, key)) {
                const prev = data[key]
                if (Array.isArray(prev)) {
                    prev.push(value)
                } else {
                    data[key] = [prev, value]
                }
            } else {
                data[key] = value
            }
        }

        const fastButtonsBefore = getChatVar('__risubard_fast_buttons', undefined, sourceChat) === '1'
        const stateBefore = fastButtonsBefore ? { ...(sourceChat?.scriptstate ?? {}) } : undefined
        let reloadBefore: number | undefined
        ReloadChatPointer.update((v) => { reloadBefore = v[idx] ?? 0; return v })
        const reloadGUIBefore = get(ReloadGUIPointer)

        triggerSourceDepth += 1
        let triggerResult: any
        try {
            triggerResult = await runLuaInteractionTrigger('form', currentChar, formEvent, sourceChat, { data })
        }
        finally {
            triggerSourceDepth -= 1
        }
        writeTriggerResult(target, triggerScope, triggerResult, stateBefore, reloadBefore, reloadGUIBefore)
    }
</script>

{#snippet turnHeader()}
    {#if role === 'char' && turnNumber && turnNumber > 0 && !isComment}
        <span
            data-chat-turn-reference="header"
            class="shrink-0 rounded-full border border-darkborderc bg-darkbg/60 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-textcolor2"
            title={`${language.chatTurnLabel} ${turnNumber}`}
        >{language.chatTurnLabel} {turnNumber}</span>
    {/if}
{/snippet}

{#snippet turnFooter()}
    {#if role === 'char' && turnNumber && turnNumber > 0 && !isComment}
        <span
            data-chat-turn-reference="footer"
            class="shrink-0 text-[11px] font-medium tabular-nums text-textcolor2"
        >{language.chatTurnLabel} {turnNumber}</span>
    {/if}
{/snippet}


{#snippet genInfo()}
    <div class="flex flex-col items-end">
        {#if role === 'char' && canonicalReceipt && idx >= 0}
            <RisuBardTurnReceipt
                receipt={canonicalReceipt}
            />
        {/if}
        {#if messageGenerationInfo && (DBState.db.requestInfoInsideChat || aiLawApplies())}
            <button class="text-sm p-1 text-textcolor2 border-darkborderc float-end mr-2 my-1
                    hover:ring-darkbutton hover:ring-3 rounded-md hover:text-textcolor transition-all flex justify-center items-center" 
                    onclick={() => {
                        const currentGenerationInfo = idx >= 0 ? 
                            DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message[idx].generationInfo :
                            messageGenerationInfo

                        alertRequestData({
                            genInfo: currentGenerationInfo,
                            idx: idx,
                        })
                    }}
            >
                <BotIcon size={20} />
                <span class="ml-1 max-w-[288px] truncate">
                    {capitalize(getModelInfo(messageGenerationInfo.model).shortName.replace(/^pluginmodel:::/, ''))}
                </span>
            </button>
        {/if}
        {#if DBState.db.translatorType === 'llm' && translated}
            <button class="text-sm p-1 text-textcolor2 border-darkborderc float-end mr-2 my-1
                            hover:ring-darkbutton hover:ring-3 rounded-md hover:text-textcolor transition-all flex justify-center items-center"
                    onclick={() => {
                        retranslate = true
                    }}
            >
                <RefreshCcwIcon size={20} />
                <span class="ml-1">
                    {language.retranslate}
                </span>
            </button>
            <button class={"text-sm p-1 border-darkborderc float-end mr-2 my-1 hover:ring-darkbutton hover:ring-3 rounded-md hover:text-textcolor transition-all flex justify-center items-center " + (editTranslationMode ? 'text-info' : 'text-textcolor2')}
                    onclick={() => {
                        if(editTranslationMode){
                            saveTranslationEdit()
                        }
                        else{
                            loadTranslationForEdit()
                        }
                    }}
            >
                <PencilIcon size={20} />
                <span class="ml-1">
                    {editTranslationMode ? language.editTranslationSave : language.editTranslation}
                </span>
            </button>
        {/if}
    </div>
{/snippet}

{#snippet textBox()}
    {@const studioContext = getFirstMessageStudioContext()}
    {#if editTranslationMode}
        <AutoresizeArea bind:value={editTranslationText} handleLongPress={() => {
            saveTranslationEdit()
        }} />
    {:else if editMode}
        <AutoresizeArea bind:value={message} onkeydown={finishMessageEdit} focusOnMount handleLongPress={() => {
            editMode = false
        }} />
    {:else if isComment}
        <div class="w-full flex justify-center text-textcolor2 italic mb-12">

            {#if msgDisplay.startsWith('{{specialcomment')}
                {@const parts = msgDisplay.split('::')}
                {@const type = parts[1]}

                {#if type === 'branchedfrom'}
                    <button class="text-info hover:underline"
                        onclick={() => {
                            console.log(parts)
                            changeChatTo(parts[2] ?? '')
                            foldChatToMessage(parts[4])
                        }}
                    >
                        <GitBranch size={20} class="inline-block mr-1" />
                        {language.branchedText.replace("{}", parts[3] ?? '')}
                    </button>
                {/if}
            {:else}
                {msgDisplay}
            {/if}
        </div>
    {:else if studioContext.visible && studioContext.project}
        <div class="chat-width w-full min-w-0" data-first-message-studio-chat>
            <FirstMessageStudioRuntime
                project={studioContext.project}
                variables={studioContext.variables}
                assets={studioContext.assets}
                onChange={handleFirstMessageStudioChange}
            />
        </div>
    {:else if blankMessage}
        <div class="w-full flex justify-center text-textcolor2 italic mb-12">
            {language.noMessage}
        </div>
    {:else}
        {@const chatReloadPointer = `${appliedGuiReload}:${messageReloadPointer}`}
        {@const totalLengthPointer = (idx > totalLength - 6) ? totalLength : 0}
        <!-- chatReloadPointer is not a sum: a GUI reload resets every message pointer, so GUI+1 with pointer 1→0 kept the same key and skipped the redraw. -->

        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span class="text chat-width chattext prose minw-0"
            data-painter-message={!readOnly && idx >= 0 && !isOptimizedStreamingMessage && !translated && !editMode ? idx : undefined}
            class:prose-invert={$ColorSchemeTypeStore === 'dark'}
            bind:this={bodyRoot}
            onmousedown={(event) => {
                if (inlineEditAllowed()) getInlineEditor()?.handleMouseDown(event)
            }}
            onclick={(event) => {
            if(inlineEditAllowed() && getInlineEditor()?.handleClick(event)) return
            // Controls a bot draws in the message (tabs as labels, inputs) are not a click on the text.
            const clicked = event?.target
            const control = clicked instanceof Element ? clicked.closest('button, label, input, select, textarea, a, summary, [risu-trigger], [risu-btn]') : null
            if(!readOnly && DBState.db.clickToEdit && idx > -1 && !control && !isOptimizedStreamingMessage && !window.getSelection()?.toString()){
                editMode = true
            }
        }}
            style:font-size="{0.875 * (DBState.db.zoomsize / 100)}rem"
            style:line-height="{(DBState.db.lineHeight ?? 1.25) * (DBState.db.zoomsize / 100)}rem"
        >
            <ChatBody
                {character}
                {firstMessage}
                {idx}
                {msgDisplay}
                {name}
                {bodyRoot}
                reloadKey={`${totalLengthPointer}|${chatReloadPointer}`}
                onRemoveInlay={!readOnly && idx >= 0 && !editMode && !translated && !isOptimizedStreamingMessage && !DBState.db.characters[selIdState.selId]?.chats[DBState.db.characters[selIdState.selId].chatPage]?.isStreaming ? removeInlayImage : undefined}
                modelShortName={
                    messageGenerationInfo ? getModelInfo(messageGenerationInfo?.model).shortName : ''
                }
                role={role ?? null}
                bind:translated={translated}
                bind:translating={translating}
                bind:retranslate={retranslate}
                {renderRawStreaming}
                {rawStreamingText} />
            {#if idx >= 0 && !readOnly && !editMode && !isOptimizedStreamingMessage && partialEditEnabled && (DBState.db.enableBlockPartialEdit || DBState.db.enableDragPartialEdit)}
                <PartialEditController
                    messageData={message}
                    chatIndex={idx}
                    {bodyRoot}
                    blockEditEnabled={DBState.db.enableBlockPartialEdit}
                    dragEditEnabled={DBState.db.enableDragPartialEdit}
                    on:save={handlePartialEditSave}
                />
            {/if}
        </span>
    {/if}
{/snippet}

<svelte:window bind:innerWidth={viewportWidth} />

{#snippet iconButtons(options:{applyTextColors?:boolean} = {})}
    {#if !readOnly}
    <div class="grow flex items-center justify-end" class:text-textcolor2={options?.applyTextColors !== false}>
        {#if isComment}
            <button
                class="flex items-center hover:text-danger/80 transition-colors button-icon-remove"
                aria-label={language.remove}
                onclick={async () => {
                    await rm()
                }}
            >
                <TrashIcon size={20} />

            </button>
        {:else}
            <span class="text-xs">{statusMessage}</span>
            <div class="flex items-center ml-2 gap-2 flex-wrap justify-end" class:mobile-message-inline={viewportWidth < 640 && inlineMessageActions}>
                {#if inlineMessageActions}
                    {@render translationButton()}
                    {@render editButton()}
                    {@render majorIconButtonsBody(false)}
                    {#if DBState.db.characters[selIdState.selId] && idx > -1}
                        <PopupButton ariaLabel={language.messageMoreActions}>
                            {@render minorIconButtonsBody(true)}
                        </PopupButton>
                    {/if}
                {:else}
                    <div class="mobile-message-actions flex items-center gap-2">
                        {@render editButton()}
                        <Popover.Root bind:open={mobileActionsOpen}>
                            <Popover.Trigger class="button-icon-menu flex min-h-11 min-w-11 items-center justify-center rounded-md hover:text-primary" aria-label={language.messageMoreActions}>
                                <MenuIcon size={20} />
                            </Popover.Trigger>
                            <Popover.Portal>
                                <Popover.Content align="end" sideOffset={6} collisionPadding={8} aria-label={language.messageMoreActions} class="mobile-message-flyout z-50 flex w-64 max-w-[calc(100vw-1rem)] max-h-[min(70dvh,var(--bits-popover-content-available-height))] flex-col gap-1 overflow-y-auto rounded-md border border-darkborderc bg-darkbg p-2 text-textcolor shadow-md"
                                    onclick={(event) => {
                                        const button = (event.target as Element).closest('button')
                                        if (button && !button.disabled) mobileActionsOpen = false
                                    }}>
                                    {@render translationButton(true)}
                                    {@render majorIconButtonsBody(true)}
                                    {#if DBState.db.characters[selIdState.selId] && idx > -1}
                                        {@render minorIconButtonsBody(true)}
                                    {/if}
                                    {@render firstMessageToggle(true)}
                                    <div class="mobile-message-rerolls flex items-center justify-between gap-2">
                                        {@render rerolls()}
                                    </div>
                                </Popover.Content>
                            </Popover.Portal>
                        </Popover.Root>
                    </div>
                {/if}
                {#if inlineMessageActions}
                    {@render firstMessageToggle()}
                    <div class="flex items-center gap-1">
                        {@render rerolls()}
                    </div>
                {/if}
            </div>
        {/if}
    </div>
    {/if}
{/snippet}

{#snippet firstMessageToggle(showNames = false)}
    {#if firstMessage}
                    <button aria-label={disabled === true ? language.messageFirstEnable : language.messageFirstDisable} class={"flex items-center shrink-0 transition-colors " + (disabled === true ? 'text-danger hover:text-danger/80' : 'hover:text-primary')} onclick={async () => {
                        await sleep(1)
                        const chat = DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage]
                        if(chat.firstMessageDisabled){
                            chat.firstMessageDisabled = false
                        } else if(await alertConfirm(language.disableFirstMessageConfirm)){
                            chat.firstMessageDisabled = true
                        }
                    }}>
                        <EyeOff size={20}/>
                        {#if showNames}<span class="ml-1">{disabled === true ? language.messageFirstEnable : language.messageFirstDisable}</span>{/if}
                    </button>
    {/if}
{/snippet}


{#snippet majorIconButtonsBody(showNames:boolean)}
    {#if !blankMessage}
    <button aria-label={language.copy} class="flex items-center hover:text-primary transition-colors button-icon-copy" onclick={async ()=>{
        const copyText = renderRawStreaming
            ? risuChatParser(rawStreamingText, {chara: name, chatID: idx, rmVar: true, visualize: true, cbsConditions: getCbsCondition()})
            : msgDisplay
        if(window.navigator.clipboard.write){
            try {
                alertWait(language.loading)
                const root = document.querySelector(':root') as HTMLElement;
                const exportShadow = getComputedStyle(root).getPropertyValue('--color-shadow').trim();

                const parser = new DOMParser()
                const doc = parser.parseFromString(
                    await ParseMarkdown(copyText, getCurrentCharacter(), 'normal', idx, getCbsCondition())
                , 'text/html')
                
                doc.querySelectorAll('mark').forEach((el) => {
                    const d = el.getAttribute('risu-mark')
                    if(d === 'quote1' || d === 'quote2'){
                        const newEle = document.createElement('div')
                        newEle.textContent = el.textContent
                        newEle.setAttribute('style', `background: transparent; color: ${
                            root.style.getPropertyValue('--FontColorQuote' + d.slice(-1))
                        };`)
                        el.replaceWith(newEle)
                        return
                    }
                })
                doc.querySelectorAll('p').forEach((el) => {
                    el.setAttribute('style', `color: ${root.style.getPropertyValue('--FontColorStandard')};`)
                })
                doc.querySelectorAll('em').forEach((el) => {
                    el.setAttribute('style', `font-style: italic; color: ${root.style.getPropertyValue('--FontColorItalic')};`)
                })
                doc.querySelectorAll('strong').forEach((el) => {
                    el.setAttribute('style', `font-weight: bold; color: ${root.style.getPropertyValue('--FontColorBold')};`)
                })
                doc.querySelectorAll('em strong').forEach((el) => {
                    el.setAttribute('style', `font-weight: bold; font-style: italic; color: ${root.style.getPropertyValue('--FontColorItalicBold')};`)
                })
                doc.querySelectorAll('strong em').forEach((el) => {
                    el.setAttribute('style', `font-weight: bold; font-style: italic; color: ${root.style.getPropertyValue('--FontColorItalicBold')};`)
                })
                
                const imgs = doc.querySelectorAll('img')
                for(const img of imgs){
                    img.setAttribute('alt', 'from RisuBard')
                    const url = img.getAttribute('src')
                    
                    img.setAttribute('style', `
                        max-width: 100%;
                        margin: 10px 0;
                        border-radius: var(--risu-radius-lg);
                        box-shadow: color-mix(in srgb, ${exportShadow} 10%, transparent) 0px 2px 8px;
                        display: block;
                        margin-left: auto;
                        margin-right: auto;
                    `)
                    
                    if(url && (url.startsWith('http://asset.localhost') || url.startsWith('https://asset.localhost') || url.startsWith('https://sv.risuai') || url.startsWith('data:') || url.startsWith('http') || url.startsWith('/'))){
                        try {
                            let fetchUrl = url
                            if(url.startsWith('/')) {
                                fetchUrl = window.location.origin + url
                            }
                            
                            const data = await fetch(fetchUrl)
                            if (data.ok) {
                                const canvas = document.createElement('canvas')
                                const ctx = canvas.getContext('2d')
                                const imgElement = new Image()
                                imgElement.crossOrigin = 'anonymous'
                                imgElement.src = await data.blob().then((b) => new Promise((resolve, reject) => {
                                    const reader = new FileReader()
                                    reader.onload = () => resolve(reader.result as string)
                                    reader.onerror = reject
                                    reader.readAsDataURL(b)
                                }))
                                await new Promise((resolve) => {
                                    imgElement.onload = resolve
                                })
                                canvas.width = imgElement.width
                                canvas.height = imgElement.height
                                ctx.drawImage(imgElement, 0, 0)
                                const dataURL = canvas.toDataURL('image/jpeg', 0.6)
                                img.setAttribute('src', dataURL)
                            }
                        } catch (error) {
                            console.error('Image error:', error)
                        }
                    }
                }

                let iconDataUrl = ''
                let hasValidImage = false
                
                try {
                    const iconImage = (await getFileSrc(DBState.db.characters[selIdState.selId].image ?? '')) ?? ''
                    
                    if(iconImage && (iconImage.startsWith('http://asset.localhost') || iconImage.startsWith('https://asset.localhost') || iconImage.startsWith('https://sv.risuai') || iconImage.startsWith('data:') || iconImage.startsWith('http') || iconImage.startsWith('/'))){
                        if(iconImage.startsWith('data:')){
                            iconDataUrl = iconImage
                            hasValidImage = true
                        } else {
                            const data = await fetch(iconImage)
                            if (data.ok) {
                                const canvas = document.createElement('canvas')
                                const ctx = canvas.getContext('2d')
                                const img = new Image()
                                img.crossOrigin = 'anonymous'
                                img.src = await data.blob().then((b) => new Promise((resolve, reject) => {
                                    const reader = new FileReader()
                                    reader.onload = () => resolve(reader.result as string)
                                    reader.onerror = reject
                                    reader.readAsDataURL(b)
                                }))
                                await new Promise((resolve, reject) => {
                                    img.onload = () => {
                                        canvas.width = img.width
                                        canvas.height = img.height
                                        ctx.drawImage(img, 0, 0)
                                        iconDataUrl = canvas.toDataURL('image/jpeg', 0.9)
                                        hasValidImage = true
                                        resolve(true)
                                    }
                                    img.onerror = () => {
                                        hasValidImage = false
                                        resolve(false)
                                    }
                                })
                            }
                        }
                    }
                } catch (error) {
                    console.error('Icon error:', error)
                    hasValidImage = false
                }

                const isUserMessage = role === 'user'
                const displayName = isUserMessage ? getUserName() : name
                const modelInfo = messageGenerationInfo ? capitalize(getModelInfo(messageGenerationInfo.model).shortName) : (isUserMessage ? 'User' : 'AI')
                
                let finalIconDataUrl = iconDataUrl
                let finalHasValidImage = hasValidImage
                
                if (isUserMessage) {
                    finalHasValidImage = false
                    const userIcon = getUserIcon()
                    if (userIcon) {
                        try {
                            const userIconSrc = await getFileSrc(userIcon)
                            if (userIconSrc && (userIconSrc.startsWith('http://asset.localhost') || userIconSrc.startsWith('https://asset.localhost') || userIconSrc.startsWith('https://sv.risuai') || userIconSrc.startsWith('data:') || userIconSrc.startsWith('http') || userIconSrc.startsWith('/'))) {
                                if (userIconSrc.startsWith('data:')) {
                                    finalIconDataUrl = userIconSrc
                                    finalHasValidImage = true
                                } else {
                                    const data = await fetch(userIconSrc)
                                    if (data.ok) {
                                        const canvas = document.createElement('canvas')
                                        const ctx = canvas.getContext('2d')
                                        const img = new Image()
                                        img.crossOrigin = 'anonymous'
                                        img.src = await data.blob().then((b) => new Promise((resolve, reject) => {
                                            const reader = new FileReader()
                                            reader.onload = () => resolve(reader.result as string)
                                            reader.onerror = reject
                                            reader.readAsDataURL(b)
                                        }))
                                        await new Promise((resolve, reject) => {
                                            img.onload = () => {
                                                canvas.width = img.width
                                                canvas.height = img.height
                                                ctx.drawImage(img, 0, 0)
                                                finalIconDataUrl = canvas.toDataURL('image/jpeg', 0.9)
                                                finalHasValidImage = true
                                                resolve(true)
                                            }
                                            img.onerror = () => {
                                                finalHasValidImage = false
                                                resolve(false)
                                            }
                                        })
                                    }
                                }
                            }
                        } catch (error) {
                            console.error('User icon error:', error)
                            finalHasValidImage = false
                        }
                    }
                }
                
                const html = `<div style="font-family: 'Segoe UI', Roboto, Arial, sans-serif; color: ${root.style.getPropertyValue('--risu-theme-textcolor')}; line-height: 1.6; max-width: 600px; margin: 1rem auto; background: ${root.style.getPropertyValue('--risu-theme-bgcolor')}; border-radius: var(--risu-radius-xl); box-shadow: 0px 4px 12px color-mix(in srgb, ${exportShadow} 15%, transparent); overflow: hidden;">
<div style="padding: 20px;">
<div style="display: flex; flex-direction: column; align-items: center; margin-bottom: 1rem; text-align: center;">
    ${finalHasValidImage ? `<img style="width: 80px; height: 80px; border-radius: 50%; border: 3px solid ${root.style.getPropertyValue('--risu-theme-darkborderc')}; margin-bottom: 0.75rem; object-fit: cover;" src="${finalIconDataUrl}" alt="profile">` : ''}
    <h3 style="color: ${root.style.getPropertyValue('--risu-theme-textcolor')}; font-weight: 600; font-size: 1.5rem; margin: 0 0 0.5rem 0;">${displayName}</h3>
    ${!isUserMessage ? `<span style="display: inline-block; border-radius: var(--risu-radius-2xl); font-size: 0.8rem; padding: 0.25rem 0.75rem; background: ${root.style.getPropertyValue('--risu-theme-darkbg')}; color: ${root.style.getPropertyValue('--risu-theme-textcolor')}; border: 1px solid ${root.style.getPropertyValue('--risu-theme-darkborderc')};">${modelInfo}</span>` : ''}
</div>
<div style="border-top: 1px solid ${root.style.getPropertyValue('--risu-theme-darkborderc')}; padding-top: 1rem;">
    ${doc.body.innerHTML}
</div>
<div style="text-align: center; margin-top: 1rem; padding-top: 0.75rem; border-top: 1px solid ${root.style.getPropertyValue('--risu-theme-darkborderc')};">
    <span style="font-size: 0.75rem; color: ${root.style.getPropertyValue('--risu-theme-textcolor2')}; opacity: 0.7;">From RisuBard</span>
</div>
</div>
</div>`

                await window.navigator.clipboard.write([
                    new ClipboardItem({
                        'text/plain': new Blob([copyText], {type: 'text/plain'}),
                        'text/html': new Blob([html], {type: 'text/html'})
                    })
                ])
                notifyInfo(language.copied)
                return
            }
            catch (e) {
                alertClear()
                window.navigator.clipboard.writeText(copyText).then(() => {
                    setStatusMessage(language.copied)
                })
            }
        }
        window.navigator.clipboard.writeText(copyText).then(() => {
            setStatusMessage(language.copied)
        })
    }}>
        <CopyIcon size={20}/>
        {#if showNames}
            <span class="ml-1">{language.copy}</span>
        {/if}
    </button>    
    <button
        class="flex items-center hover:text-primary transition-colors button-icon-copy-arca"
        title={language.copyForArca}
        aria-label={language.copyForArca}
        onclick={async () => {
            if (!bodyRoot || !window.navigator.clipboard.write || typeof ClipboardItem === 'undefined') {
                notifyError(language.copyForArcaFailed)
                return
            }

            const exportRoot = bodyRoot
            alertWait(language.loading)
            // Browsers only allow a clipboard write shortly after the click, and baking a picture-heavy
            // message can take longer. Writing starts now and the item resolves once the copy is built.
            const payload = (async () => {
                const arcaLineHeight = resolveArcaLineHeightRatio(DBState.db.lineHeight)
                const bodyHtml = await exportArcaHtml(exportRoot, {
                    imageWidthPercent: DBState.db.risuBardArcaChatImageWidthPercent,
                    paragraphSpacingPercent: DBState.db.risuBardArcaChatParagraphSpacingPercent,
                    lineHeight: arcaLineHeight,
                    semanticPalette: $ColorSchemeTypeStore,
                    renderComplexBlock: renderArcaComplexBlock,
                })
                const isUserMessage = role === 'user'
                const displayName = isUserMessage ? getUserName() : name
                const modelInfo = messageGenerationInfo
                    ? capitalize(getModelInfo(messageGenerationInfo.model).shortName)
                    : (isUserMessage ? 'User' : 'AI')

                let iconDataUrl = ''
                try {
                    const iconReference = isUserMessage
                        ? getUserIcon()
                        : DBState.db.characters[selIdState.selId]?.image
                    if (iconReference) {
                        const iconSource = await getFileSrc(iconReference)
                        if (iconSource) {
                            iconDataUrl = await resolveArcaImageSource(iconSource)
                        }
                    }
                }
                catch (error) {
                    console.warn('Arca copy profile image skipped:', error)
                }

                const themeRoot = document.documentElement
                const themeStyle = getComputedStyle(themeRoot)
                const themeColor = (property: string, fallback: string) =>
                    themeStyle.getPropertyValue(property).trim()
                    || themeRoot.style.getPropertyValue(property).trim()
                    || fallback
                const html = buildArcaClipboardHtml({
                    bodyHtml,
                    displayName,
                    badge: isUserMessage ? undefined : modelInfo,
                    iconDataUrl,
                    fontSizePx: DBState.db.risuBardArcaChatFontSizePx,
                    paragraphSpacingPercent: DBState.db.risuBardArcaChatParagraphSpacingPercent,
                    lineHeight: arcaLineHeight,
                    showTitleImage: DBState.db.risuBardArcaChatShowTitleImage,
                    titleImageStyle: DBState.db.risuBardArcaChatTitleImageStyle,
                    collapsibleResponses: DBState.db.risuBardArcaChatCollapsibleResponses,
                    collapseToggleLabel: language.arcaChatLog.toggleResponse,
                    colors: {
                        background: themeColor('--risu-theme-bgcolor', '#292d3e'),
                        panel: themeColor('--risu-theme-darkbg', '#202331'),
                        text: themeColor('--risu-theme-textcolor', '#f7f8fc'),
                        mutedText: themeColor('--risu-theme-textcolor2', '#aeb6cc'),
                        border: themeColor('--risu-theme-darkborderc', '#454b61'),
                    },
                })
                const plainTextContainer = document.createElement('div')
                plainTextContainer.innerHTML = bodyHtml
                const plainText = plainTextContainer.innerText.trim() || plainTextContainer.textContent?.trim() || msgDisplay
                return { html, plainText }
            })()
            try {
                await window.navigator.clipboard.write([
                    new ClipboardItem({
                        'text/html': payload.then(({ html }) => new Blob([html], { type: 'text/html' })),
                        'text/plain': payload.then(({ plainText }) => new Blob([plainText], { type: 'text/plain' })),
                    }),
                ])
                await payload
                alertClear()
                notifyInfo(language.copyForArcaDone)
            }
            catch (error) {
                alertClear()
                console.error('Arca copy failed:', error)
                notifyError(`${language.copyForArcaFailed}: ${error instanceof Error ? error.message : String(error)}`)
            }
        }}
    >
        <ClipboardCopyIcon size={20}/>
        {#if showNames}
            <span class="ml-1">{language.copyForArca}</span>
        {/if}
    </button>
{/if}
{#if idx > -1}
    {#if DBState.db.characters[selIdState.selId].ttsMode !== 'none' && (DBState.db.characters[selIdState.selId].ttsMode)}
        <button aria-label="TTS" class="flex items-center hover:text-primary transition-colors button-icon-tts" onclick={()=>{
            return sayTTS(null, isOptimizedStreamingMessage ? rawStreamingText : message)
        }}>
            <Volume2Icon size={20}/>
            {#if showNames}
                <span class="ml-1">TTS</span>
            {/if}
        </button>
    {/if}
    <button aria-label={language.remove} class="flex items-center hover:text-danger/80 transition-colors button-icon-remove" onclick={rm}>
        <TrashIcon size={20}/>

        {#if showNames}
            <span class="ml-1">{language.remove}</span>
        {/if}
    </button>
{/if}
{/snippet}

{#snippet translationButton(showNames = false)}
    {#if DBState.db.translator !== '' && !blankMessage && !isOptimizedStreamingMessage}
        <button aria-label={language.axModelTranslate} aria-pressed={translated} class={"flex items-center cursor-pointer hover:text-primary transition-colors button-icon-translate " + (translated ? 'text-info':'')} class:translating={translating} onclick={async () => {
            translated = !translated
        }}>
            <LanguagesIcon />
            {#if showNames}
                <span class="ml-1">{language.axModelTranslate}</span>
            {/if}
        </button>
    {/if}
{/snippet}

{#snippet editButton(showNames = false)}
    {#if idx > -1
        && !isOptimizedStreamingMessage
        && !memoryConfirming}
        <button aria-label={editMode ? language.messageEditDone : language.edit} class={"flex items-center hover:text-primary transition-colors button-icon-edit "+(editMode?'text-info':'')} onclick={() => {
            if(!editMode){
                editMode = true
            }
            else{
                editMode = false
                edit()
            }
        }}>
            <PencilIcon size={20}/>

            {#if showNames}
                <span class="ml-1">{language.edit}</span>
            {/if}
        </button>
    {/if}
{/snippet}

{#snippet rerolls()}
    {#if (rerollIcon || altGreeting)
        && role !== 'user'
        && !memoryConfirmed
        && !memoryConfirming}
        {#if altGreeting}
            <!-- First message: ← counter → -->
            <button aria-label={language.chatMessagePrevious} class="flex items-center shrink-0 hover:text-primary transition-colors button-icon-unreroll" onclick={unReroll}>
                <ArrowLeft size={22}/>
            </button>
            {#if !DBState.db.hideMessagePageCount}
                <span class="flex items-center text-xs text-textcolor2 shrink overflow-hidden whitespace-nowrap min-w-0">{currentPage}/{totalPages}</span>
            {/if}
            <button aria-label={language.chatMessageNext} class="flex items-center shrink-0 hover:text-primary transition-colors button-icon-reroll" onclick={onReroll}>
                <ArrowRight size={22}/>
            </button>
        {:else}
            <!-- Normal messages: ← counter → ↻ -->
            <button aria-label={totalPages <= 1 ? language.reroll : language.chatMessagePrevious} class="flex items-center shrink-0 hover:text-primary transition-colors button-icon-unreroll" class:dyna-icon={rerollIcon === 'dynamic' || rerollIcon === 'force'} class:force-show={rerollIcon === 'force'} onclick={async () => {
                if (totalPages <= 1) {
                    if (!DBState.db.confirmReroll || await alertConfirm(language.noSwipesRerollConfirm)) onReroll()
                } else {
                    unReroll()
                }
            }}>
                <ArrowLeft size={22}/>
            </button>
            {#if !DBState.db.hideMessagePageCount}
                <span class="flex items-center text-xs text-textcolor2 shrink overflow-hidden whitespace-nowrap min-w-0" class:dyna-icon={rerollIcon === 'dynamic' || rerollIcon === 'force'} class:force-show={rerollIcon === 'force'}>{currentPage}/{totalPages}</span>
            {/if}
            <button aria-label={totalPages <= 1 ? language.reroll : language.chatMessageNext} class="flex items-center shrink-0 hover:text-primary transition-colors button-icon-reroll" class:dyna-icon={rerollIcon === 'dynamic' || rerollIcon === 'force'} class:force-show={rerollIcon === 'force'} onclick={async () => {
                if (totalPages <= 1) {
                    if (!DBState.db.confirmReroll || await alertConfirm(language.noSwipesRerollConfirm)) onReroll()
                } else {
                    onNextSwipe()
                }
            }}>
                <ArrowRight size={22}/>
            </button>
            <button aria-label={language.reroll} data-hotkey-action="reroll" class="flex items-center shrink-0 hover:text-primary transition-colors button-icon-reroll" class:dyna-icon={rerollIcon === 'dynamic' || rerollIcon === 'force'} class:force-show={rerollIcon === 'force'} onclick={async () => {
                if (!DBState.db.confirmReroll || await alertConfirm(language.rerollConfirm)) onReroll()
            }}>
                <RefreshCcwIcon size={20}/>
            </button>
        {/if}
    {/if}
{/snippet}

{#snippet minorIconButtonsBody(showNames:boolean)}
    {#if idx > -1}
    {#if role !== 'user'}
        <button
            data-risubard-confirm-memory
            class="flex items-center hover:text-primary transition-colors"
            class:text-success={memoryConfirmed}
            disabled={memoryConfirmed || memoryConfirming}
            onclick={async () => {
                const current = DBState.db.characters[selIdState.selId]
                    ?.chats[DBState.db.characters[selIdState.selId].chatPage]
                    ?.message[idx]
                if (!current?.chatId || memoryConfirmed) return
                if (isOocAssistantTurn(current)) {
                    statusMessage = 'OOC 턴은 위키 분석에서 제외됩니다.'
                    return
                }
                memoryConfirming = true
                statusMessage = language.risubardMemoryConfirming
                try {
                    const confirmed = await onConfirmMemory(current.chatId)
                    if (confirmed) {
                        memoryConfirmed = true
                        statusMessage = language.risubardMemoryConfirmed
                    }
                    else {
                        statusMessage = language.risubardMemoryAlreadyConfirmed
                    }
                }
                catch {
                    statusMessage = language.risubardMemoryConfirmFailed
                }
                finally {
                    memoryConfirming = false
                }
            }}
        >
            <BookOpenCheck size={20}/>
            {#if showNames}
                <span class="ml-1">
                    {memoryConfirmed
                        ? language.risubardMemoryConfirmed
                        : language.risubardConfirmCurrentMessage}
                </span>
            {/if}
        </button>
        <button
            data-risubard-reanalyze-memory
            class="flex items-center hover:text-primary transition-colors"
            disabled={memoryConfirming}
            title={language.risubardReanalyzeTurn}
            onclick={async () => {
                const current = DBState.db.characters[selIdState.selId]
                    ?.chats[DBState.db.characters[selIdState.selId].chatPage]
                    ?.message[idx]
                if (!current?.chatId || memoryConfirming) return
                if (isOocAssistantTurn(current)) {
                    statusMessage = 'OOC 턴은 위키 분석에서 제외됩니다.'
                    return
                }
                memoryConfirming = true
                statusMessage = language.risubardReanalyzingTurn
                try {
                    const analyzed = await onReanalyzeMemory(current.chatId)
                    statusMessage = analyzed
                        ? language.risubardReanalyzedTurn
                        : language.risubardMemoryAlreadyConfirmed
                }
                catch {
                    statusMessage = language.risubardReanalyzeFailed
                }
                finally {
                    memoryConfirming = false
                }
            }}
        >
            <SearchIcon size={20} />
            {#if showNames}<span class="ml-1">{language.risubardReanalyzeTurn}</span>{/if}
        </button>
    {/if}

    {#if totalPages > 1 && !memoryConfirmed && !memoryConfirming}
        <button class="flex items-center hover:text-danger/80 transition-colors" onclick={async () => {
            await sleep(1)
            if(await alertConfirm(language.deleteRerollMessageConfirm)){
                onDeleteSwipe()
            }
        }}>
            <TrashIcon size={20}/>
            {#if showNames}
                <span class="ml-1">{language.deleteRerollMessage}</span>
            {/if}
        </button>
    {/if}

    <button class="flex items-center hover:text-primary transition-colors" onclick={async () => {
        await sleep(1)
        const currentCharacter = DBState.db.characters[selIdState.selId]
        const currentChat = currentCharacter.chats[currentCharacter.chatPage]
        if(!canBranchFromMessage(currentChat.message, idx)){
            return
        }
        const historicalBranch = isHistoricalBranch(currentChat.message, idx)
        const currentMessage = currentChat.message[idx]
        const newChat = $state.snapshot(currentChat)
        newChat.name = createChatCopyName(newChat.name, 'Branch')
        newChat.id = v4()
        // The reboot job and its staging wiki stay with the source chat.
        delete newChat.risuBardWikiReboot
        newChat.message = newChat.message.slice(0, idx + 1)
        if(historicalBranch){
            resetImportedBardWikiState(newChat)
        }
        const messageIds = currentChat.message.flatMap(
            (message) => typeof message.chatId === 'string'
                && message.chatId.length > 0
                ? [message.chatId]
                : []
        )
        const retainedMessageIds = newChat.message.flatMap(
            (message) => typeof message.chatId === 'string'
                && message.chatId.length > 0
                ? [message.chatId]
                : []
        )
        if(!currentCharacter.chaId || !currentChat.id){
            notifyError('Memory Wiki branch requires stable chat and character IDs.')
            return
        }
        let forkReceipt: Awaited<ReturnType<typeof forkMemoryWiki>> | undefined
        if(!historicalBranch){
            try {
                forkReceipt = await forkMemoryWiki({
                    characterId: currentCharacter.chaId,
                    sourceChatId: currentChat.id,
                    destinationChatId: newChat.id,
                    mode: 'branch',
                    retainedMessageIds,
                    messageIds,
                    fetchImpl: fetch,
                    createAuth: () => forageStorage.createAuth(),
                })
            }
            catch(error){
                notifyError(
                    `Memory Wiki branch failed: ${error instanceof Error
                        ? error.message
                        : String(error)}`
                )
                return
            }
        }

        const originalFolderId = currentChat.folderId
        let createdFolderId:string|undefined
        if(DBState.db.createFolderOnBranch && !currentChat.folderId){
            createdFolderId = v4()
            currentCharacter.chatFolders ??= []
            currentCharacter.chatFolders.unshift({
                id: createdFolderId,
                name: `Branches of ${currentChat.name}`,
                folded: false,
            })
            currentChat.folderId = createdFolderId
            newChat.folderId = createdFolderId
        }
        newChat.message.push({
            role: 'char',
            data: '{{specialcomment::branchedfrom::' + currentChat.id + '::' + currentChat.name + '::' + currentMessage.chatId + '::}}',
            isComment: true,
            disabled: true,
            chatId: v4(),
        })

        currentCharacter.chats.unshift(newChat)
        try {
            // The branch's folder change rides in the patch; only the new chat body is sent.
            trackChatForSave(currentCharacter.chaId, newChat.id)
            await requestImmediateSave({ rejectOnFailure: true })
        }
        catch(error){
            currentCharacter.chats.splice(
                currentCharacter.chats.indexOf(newChat),
                1
            )
            currentChat.folderId = originalFolderId
            if(createdFolderId){
                currentCharacter.chatFolders = currentCharacter.chatFolders
                    .filter((folder) => folder.id !== createdFolderId)
            }
            let cleanupError: unknown
            if(forkReceipt){
                try {
                    await completeMemoryWikiFork({
                        characterId: currentCharacter.chaId,
                        destinationChatId: newChat.id,
                        forkToken: forkReceipt.forkToken,
                        action: 'discard',
                        fetchImpl: fetch,
                        createAuth: () => forageStorage.createAuth(),
                    })
                }
                catch(discardError){
                    cleanupError = discardError
                }
            }
            void requestImmediateSave({ forceFullWrite: true })
            notifyError(
                `Chat branch save failed: ${error instanceof Error
                    ? error.message
                    : String(error)}${cleanupError
                        ? `; Memory Wiki cleanup failed: ${cleanupError instanceof Error
                            ? cleanupError.message
                            : String(cleanupError)}`
                        : ''}`
            )
            return
        }
        if(forkReceipt){
            try {
                await completeMemoryWikiFork({
                    characterId: currentCharacter.chaId,
                    destinationChatId: newChat.id,
                    forkToken: forkReceipt.forkToken,
                    action: 'finalize',
                    fetchImpl: fetch,
                    createAuth: () => forageStorage.createAuth(),
                })
            }
            catch(error){
                notifyError(
                    `Chat branch was saved, but Memory Wiki finalization failed: ${error instanceof Error
                        ? error.message
                        : String(error)}`
                )
                return
            }
            if(forkReceipt.warnings.length > 0){
                notifyInfo(forkReceipt.warnings.join('\n'))
            }
        }
        changeChatTo(0)
        if(historicalBranch){
            notifyInfo(language.bardWikiHistoricalBranchCreated)
        }
    }}>
        <SplitIcon size={20}/>
        {#if showNames}
            <span class="ml-1">{language.branch}</span>
        {/if}
    </button>

    <button class="flex items-center hover:text-primary transition-colors" onclick={async () => {
        await sleep(1)
        const currentMessage = DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx]
        DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].disabled = !currentMessage.disabled
    }}>
        <PowerOff size={20}/>
        {#if showNames}
            <span class="ml-1">{language.disableMessage}</span>
        {/if}
    </button>

    <button class="flex items-center hover:text-primary transition-colors" onclick={async () => {
        await sleep(1)
        const currentMessage = DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx]
        DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].disabled = currentMessage.disabled === 'allBefore' ? false : 'allBefore'
    }}>
        <Scissors size={20}/>
        {#if showNames}
            <span class="ml-1">{language.disableAbove}</span>
        {/if}
    </button>
    {/if}
{/snippet}

{#snippet senderIcon(options:{rounded?:boolean,styleFix?:string} = {})}
    {#if !blankMessage && !$HideIconStore}
        {#if DBState.db.characters[selIdState.selId]?.chaId === "§playground"}
        <div class="shadow-lg border-textcolor2 border flex justify-center items-center text-textcolor2" style={options?.styleFix ?? `height:${DBState.db.iconsize * 3.5 / 100}rem;width:${DBState.db.iconsize * 3.5 / 100}rem;min-width:${DBState.db.iconsize * 3.5 / 100}rem`}
            class:rounded-md={options?.rounded} class:rounded-full={options?.rounded}>
                {#if name === 'assistant'}
                    <BotIcon />
                {:else}
                    <UserIcon />
                {/if}
            </div>
        {:else}
            {#await img}
                <div class="shadow-lg bg-textcolor2" style={options?.styleFix ??`height:${DBState.db.iconsize * 3.5 / 100}rem;width:${DBState.db.iconsize * 3.5 / 100}rem;min-width:${DBState.db.iconsize * 3.5 / 100}rem`}
                class:rounded-md={!options?.rounded} class:rounded-full={options?.rounded}></div>
            {:then m}
                {#if largePortrait && (!options?.rounded)}
                    <div class="shadow-lg bg-textcolor2" style={m + (options?.styleFix ?? `height:${DBState.db.iconsize * 3.5 / 100 / 0.75}rem;width:${DBState.db.iconsize * 3.5 / 100}rem;min-width:${DBState.db.iconsize * 3.5 / 100}rem`)}
                    class:rounded-md={!options?.rounded} class:rounded-full={options?.rounded}></div>
                {:else}
                    <div class="shadow-lg bg-textcolor2" style={m + (options?.styleFix ?? `height:${DBState.db.iconsize * 3.5 / 100}rem;width:${DBState.db.iconsize * 3.5 / 100}rem;min-width:${DBState.db.iconsize * 3.5 / 100}rem`)}
                    class:rounded-md={!options?.rounded} class:rounded-full={options?.rounded}></div>
                {/if}
            {/await}
        {/if}
    {/if}
{/snippet}

{#snippet renderGuiHtmlPart(dom:HTMLElement)}
    {#if dom.tagName === 'IMG'}
        <img class={dom.getAttribute('class') ?? ''} alt="" style={dom.getAttribute('style') ?? ''} />
    {:else if dom.tagName === 'A'}
        <a target="_blank" rel="noreferrer" href={
            (dom.getAttribute('href') && dom.getAttribute('href').startsWith('https')) ? dom.getAttribute('href') : ''
        } class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </a>
    {:else if dom.tagName === 'SPAN'}
        <span class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </span>
    {:else if dom.tagName === 'DIV'}
        <div class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </div>
    {:else if dom.tagName === 'P'}
        <p class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </p>
    {:else if dom.tagName === 'H1'}
        <h1 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h1>
    {:else if dom.tagName === 'H2'}
        <h2 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h2>
    {:else if dom.tagName === 'H3'}
        <h3 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h3>
    {:else if dom.tagName === 'H4'}
        <h4 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h4>
    {:else if dom.tagName === 'H5'}
        <h5 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h5>
    {:else if dom.tagName === 'H6'}
        <h6 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h6>
    {:else if dom.tagName === 'UL'}
        <ul class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </ul>
    {:else if dom.tagName === 'OL'}
        <ol class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </ol>
    {:else if dom.tagName === 'LI'}
        <li class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </li>
    {:else if dom.tagName === 'TABLE'}
        <table class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </table>
    {:else if dom.tagName === 'TR'}
        <tr class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </tr>
    {:else if dom.tagName === 'TD'}
        <td class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </td>
    {:else if dom.tagName === 'TH'}
        <th class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </th>
    {:else if dom.tagName === 'HR'}
        <hr class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''} />
    {:else if dom.tagName === 'BR'}
        <br class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''} />
    {:else if dom.tagName === 'CODE'}
        <code class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </code>
    {:else if dom.tagName === 'PRE'}
        <pre class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </pre>
    {:else if dom.tagName === 'BLOCKQUOTE'}
        <blockquote class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </blockquote>
    {:else if dom.tagName === 'EM'}
        <em class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </em>
    {:else if dom.tagName === 'STRONG'}
        <strong class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </strong>
    {:else if dom.tagName === 'U'}
        <u class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </u>
    {:else if dom.tagName === 'DEL'}
        <del class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </del>
    {:else if dom.tagName === 'BUTTON'}
        <button class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </button>
    {:else if dom.tagName === 'RISUTEXTBOX'}
        {@render textBox()}
    {:else if dom.tagName === 'RISUICON'}
        {@render senderIcon()}
    {:else if dom.tagName === 'RISUBUTTONS'}
        {@render iconButtons()}
    {:else if dom.tagName === 'RISUGENINFO'}
        {@render genInfo()}
    {:else if dom.tagName === 'STYLE'}
        <svelte:element this={'style'}>
            {dom.innerHTML}
        </svelte:element>
    {:else}
        <div class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </div>
    {/if}

    
{/snippet}

{#snippet renderChilds(dom:HTMLElement)}
    {#each dom.childNodes as node}
        {#if node.nodeType === Node.TEXT_NODE}
            {node.textContent}
        {:else if node.nodeType === Node.ELEMENT_NODE}
            {@render renderGuiHtmlPart((node as HTMLElement))}
        {/if}
    {/each}
{/snippet}


{#if disabled === true}
<div class="w-full border-t-2 border-dashed border-info-border"></div>
{/if}
{#if DBState.db.theme === ''}
<!-- NodeOnly Standard: 전용 외부 구조 -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex max-w-full justify-center risu-chat"
     data-skin-part="message"
     data-skin-role={role === 'user' ? 'user' : 'bot'}
     data-chat-index={idx}
     data-chat-id={DBState.db.characters?.[selIdState.selId]?.chats?.[DBState.db.characters?.[selIdState.selId]?.chatPage]?.message?.[idx]?.chatId ?? ''}
     style={isLastMemory ? `border-top:${DBState.db.memoryLimitThickness}px solid color-mix(in srgb, var(--color-borderc) 70%, transparent);` : ''}
     onpointerdowncapture={buttonTriggerActivation.pointerdown}
     onclickcapture={buttonTriggerActivation.click}
     onclick={(event) => {
        if (inlineEditAllowed() && bodyRoot && !(event.target instanceof Node && bodyRoot.contains(event.target))) {
            getInlineEditor()?.handleSelectionClick(event)
        }
     }}
     onsubmitcapture={handleFormTriggerWithin}>
    <div class="text-textcolor grow max-w-full sm:px-4 py-4">
        {#if !blankMessage}
            {@const nodeOnlyWidthClass =
                DBState.db.nodeOnlyStandardChatWidth === 'full' ? 'max-w-full' :
                DBState.db.nodeOnlyStandardChatWidth === 'wide' ? 'max-w-6xl' :
                'max-w-3xl'}
            <div data-skin-part="message-card" class="flex flex-col w-full min-w-0 {nodeOnlyWidthClass} mx-auto py-6 px-4 sm:px-8 bg-bgcolor sm:rounded-lg">
                <!-- Header: icon + name -->
                <div class="flex items-center gap-3 mb-4">
                    {@render senderIcon({rounded: DBState.db.roundIcons})}
                    {@render turnHeader()}
                    {#if DBState.db.characters[selIdState.selId]?.chaId === "§playground" && DBState.db.characters[selIdState.selId]?.chats?.[DBState.db.characters[selIdState.selId]?.chatPage]?.message?.[idx]}
                        <span class="text-lg sm:text-xl text-textcolor flex items-center">
                            <span>{DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].role === 'char' ? 'Assistant' : 'User'}</span>
                            <button class="ml-2 text-textcolor2 hover:text-textcolor" onclick={() => {
                                DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].role = DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].role === 'char' ? 'user' : 'char'
                                ReloadChatPointer.update((v) => {
                                    v[idx] = (v[idx] ?? 0) + 1
                                    return v
                                })
                            }}><ArrowLeftRightIcon size="18" /></button>
                        </span>
                    {:else if !$HideIconStore}
                        <span class="text-lg sm:text-xl text-textcolor">{name}</span>
                    {/if}
                </div>
                <!-- Body: message text -->
                <div class="mb-3 leading-relaxed">
                    {@render textBox()}
                </div>
                <!-- Footer: geninfo + buttons -->
                <div class="flex flex-wrap items-center justify-between pt-2 border-t border-darkborderc border-opacity-30 text-textcolor2 gap-2">
                    <div class="flex min-w-0 items-center gap-2">
                        {@render turnFooter()}
                        {@render genInfo()}
                    </div>
                    <div class="w-full sm:w-auto ml-auto">
                        {@render iconButtons()}
                    </div>
                </div>
            </div>
        {/if}
    </div>
</div>
{:else}
<!-- 기존 테마: 공유 외부 구조 -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex max-w-full justify-center risu-chat"
     data-skin-part="message"
     data-skin-role={role === 'user' ? 'user' : 'bot'}
     data-chat-index={idx}
     data-chat-id={DBState.db.characters?.[selIdState.selId]?.chats?.[DBState.db.characters?.[selIdState.selId]?.chatPage]?.message?.[idx]?.chatId ?? ''}
     style={isLastMemory ? `border-top:${DBState.db.memoryLimitThickness}px solid color-mix(in srgb, var(--color-borderc) 70%, transparent);` : ''}
     onpointerdowncapture={buttonTriggerActivation.pointerdown}
     onclickcapture={buttonTriggerActivation.click}
     onclick={(event) => {
        if (inlineEditAllowed() && bodyRoot && !(event.target instanceof Node && bodyRoot.contains(event.target))) {
            getInlineEditor()?.handleSelectionClick(event)
        }
     }}
     onsubmitcapture={handleFormTriggerWithin}>
    <div data-skin-part="message-card" class="text-textcolor mt-1 ml-4 mr-4 mb-1 p-2 bg-transparent grow border-t-darkborderc border-opacity/30 border-transparent flexium items-start max-w-full" >
        {#if DBState.db.theme === 'mobilechat' && !blankMessage}
            <div class={role === 'user' ? "flex items-start w-full justify-end" : "flex items-start"}>
                {#if role !== 'user'}
                    {@render senderIcon({rounded: true})}
                {/if}
                <div
                    class="bg-darkbg rounded-lg p-3 max-w-[70%] mx-2"
                    class:rounded-tl-none={role !== 'user'}
                    class:rounded-tr-none={role === 'user'}
                >
                    {#if role === 'char' && turnNumber && turnNumber > 0 && !isComment}
                        <div class="mb-1">{@render turnHeader()}</div>
                    {/if}
                    <p class="text-textcolor">{@render textBox()}</p>
                    {#if DBState.db.characters?.[selIdState.selId]?.chats?.[DBState.db.characters?.[selIdState.selId]?.chatPage]?.message?.[idx]?.time}
                        <span class="text-xs text-textcolor2 mt-1 block">
                            {new Intl.DateTimeFormat(undefined, {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                                month: '2-digit',
                                day: '2-digit',
                                hour12: false
                            }).format(DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].time)}
                        </span>
                    {/if}
                    {#if role === 'char' && turnNumber && turnNumber > 0 && !isComment}
                        <div class="mt-1">{@render turnFooter()}</div>
                    {/if}
                </div>
                {#if role === 'user'}
                    {@render senderIcon({rounded: true})}
                {/if}
            </div>
        {:else if DBState.db.theme === 'cardboard' && !blankMessage}
            <div class="w-full flex flex-col px-0 sm:px-4 py-4 relative">
                <div class="bg-linear-to-b from-darkbg to-selected rounded-lg shadow-lg border-borderc border p-4 flex flex-col">
                    <div class="flex gap-4 mt-2 flex-col sm:flex-row">
                        <div class="flex flex-col items-center">
                            <div class="sm:h-96 sm:w-72 sm:min-w-72 w-48 h-64">
                                {@render senderIcon({rounded: false, styleFix:'height:100%;width:100%;'})}
                            </div>
                            <div class="mt-2 flex max-w-full items-center justify-center gap-2">
                                {@render turnHeader()}
                                <h2 class="text-base font-bold text-textcolor2 text-center max-w-full text-ellipsis">{name}</h2>
                            </div>

                        </div>
                        {#if editMode}
                            <textarea class="grow h-138 sm:h-96 overflow-y-auto bg-transparent text-textcolor p-2 mb-2 resize-none message-edit-area" bind:value={message} onkeydown={finishMessageEdit}></textarea>
                        {:else}
                            <div class="grow h-138 sm:h-96 overflow-y-auto p-2 mb-2 sm:mb-0">
                                {@render textBox()}
                            </div>
                        {/if}
                    </div>
                </div>
                <div class="absolute bottom-0 right-0 bg-linear-to-b from-selected to-darkbutton p-2 rounded-md border border-borderc text-textcolor2">
                    {@render iconButtons({applyTextColors: false})}
                </div>
                <div class="absolute bottom-1 left-2">{@render turnFooter()}</div>
            </div>
        {:else if DBState.db.theme === 'customHTML' && !blankMessage}
            {#if role === 'char' && turnNumber && turnNumber > 0 && !isComment}
                <div class="chat-width mb-1">{@render turnHeader()}</div>
            {/if}
            {@render renderGuiHtmlPart(RenderGUIHtml(DBState.db.guiHTML))}
            {#if role === 'char' && turnNumber && turnNumber > 0 && !isComment}
                <div class="chat-width mt-1">{@render turnFooter()}</div>
            {/if}
        {:else if DBState.db.theme === 'standardRisu' && !blankMessage}
            {@render senderIcon({rounded: DBState.db.roundIcons})}
            <span class="flex flex-col ml-4 w-full max-w-full min-w-0 text-textcolor">
                <div class="flexium items-center chat-width">
                    {@render turnHeader()}
                    {#if DBState.db.characters[selIdState.selId]?.chaId === "§playground" && !blankMessage && DBState.db.characters[selIdState.selId]?.chats?.[DBState.db.characters[selIdState.selId]?.chatPage]?.message?.[idx]}
                        <span class="chat-width text-xl border-darkborderc flex items-center text-textcolor">
                            <span>{DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].role === 'char' ? 'Assistant' : 'User'}</span>
                            <button class="ml-2 text-textcolor2 hover:text-textcolor" onclick={() => {
                                DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].role = DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].role === 'char' ? 'user' : 'char'
                                ReloadChatPointer.update((v) => {
                                    v[idx] = (v[idx] ?? 0) + 1
                                    return v
                                })
                            }}><ArrowLeftRightIcon size="18" /></button>
                        </span>
                    {:else if !blankMessage && !$HideIconStore}
                        <div class="chat-width text-xl unmargin text-textcolor flex items-center">
                            <span>{name}</span>
                        </div>
                    {/if}
                    {@render iconButtons()}
                </div>
                {@render genInfo()}
                {@render textBox()}
                <div class="chat-width mt-1">{@render turnFooter()}</div>
            </span>
        {:else}
            {@render senderIcon({rounded: DBState.db.roundIcons})}
            <span class="flex flex-col ml-4 w-full max-w-full min-w-0 text-textcolor">
                <div class="flexium items-center chat-width">
                    {@render turnHeader()}
                    {#if DBState.db.characters[selIdState.selId]?.chaId === "§playground" && !blankMessage && DBState.db.characters[selIdState.selId]?.chats?.[DBState.db.characters[selIdState.selId]?.chatPage]?.message?.[idx]}
                        <span class="chat-width text-xl border-darkborderc flex items-center text-textcolor">
                            <span>{DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].role === 'char' ? 'Assistant' : 'User'}</span>
                            <button class="ml-2 text-textcolor2 hover:text-textcolor" onclick={() => {
                                DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].role = DBState.db.characters[selIdState.selId].chats[DBState.db.characters[selIdState.selId].chatPage].message[idx].role === 'char' ? 'user' : 'char'
                                ReloadChatPointer.update((v) => {
                                    v[idx] = (v[idx] ?? 0) + 1
                                    return v
                                })
                            }}><ArrowLeftRightIcon size="18" /></button>
                        </span>
                    {:else if !blankMessage && !$HideIconStore}
                        <div class="chat-width text-xl unmargin text-textcolor flex items-center">
                            <span>{name}</span>
                        </div>
                    {/if}
                    {@render iconButtons()}
                </div>
                {@render genInfo()}
                {@render textBox()}
                <div class="chat-width mt-1">{@render turnFooter()}</div>
            </span>
        {/if}
    </div>
</div>
{/if}

{#if disabled}
<div class={{
    "w-full border-t-2 border-dashed": true,
    "border-info-border": disabled === true,
    "border-warning-border": disabled === 'allBefore',
}}></div>
{/if}

<style>
    .mobile-message-actions :global(.button-icon-edit) {
        min-width: 44px;
        min-height: 44px;
        justify-content: center;
        border-radius: var(--risu-radius-md);
    }
    .mobile-message-inline :global(button) {
        min-width: 44px;
        min-height: 44px;
        justify-content: center;
    }
    :global(.mobile-message-flyout > button) {
        flex-shrink: 0;
        min-height: 44px;
        width: 100%;
        padding: 0.5rem;
        text-align: left;
    }
    :global(.mobile-message-flyout button svg) { flex-shrink: 0; }
    :global(.mobile-message-rerolls button) {
        min-width: 44px;
        min-height: 44px;
        justify-content: center;
        opacity: 1;
    }
</style>
