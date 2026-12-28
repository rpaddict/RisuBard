<script lang="ts">

    import Suggestion from './Suggestion.svelte';
    import { CameraIcon, ChevronUpIcon, ChevronDownIcon, ChevronRightIcon, ChevronsUpIcon, ChevronsDownIcon, CompassIcon, DatabaseIcon, FileTextIcon, GlobeIcon, ImagePlusIcon, LanguagesIcon, Laugh, MenuIcon, MicOffIcon, PackageIcon, Plus, RefreshCcwIcon, ReplyIcon, Send, StepForwardIcon, XIcon, BrainIcon, ArrowDown, ZapIcon, Maximize2, Minimize2, BookOpenIcon, WandSparklesIcon, Undo2Icon, LoaderCircleIcon, SquareIcon, PauseIcon } from "@lucide/svelte";
    import { runInputAssistant } from "src/ts/risubard/inputAssistantRunner";
    import { startBgmDjTurn } from "src/ts/bgm/djRunner";
    import ShDropdownMenu from 'src/lib/UI/GUI/ShDropdownMenu.svelte';
    import ShDropdownMenuTrigger from 'src/lib/UI/GUI/ShDropdownMenuTrigger.svelte';
    import ShDropdownMenuContent from 'src/lib/UI/GUI/ShDropdownMenuContent.svelte';
    import ShDropdownMenuItem from 'src/lib/UI/GUI/ShDropdownMenuItem.svelte';
    import { selectedCharID, PlaygroundStore, createSimpleCharacter, hypaV3ModalOpen, ScrollToMessageStore, additionalChatMenu, additionalFloatingActionButtons, chatDeselected, chatPanelStore, onboardingModalStore } from "../../ts/stores.svelte";
    import { getActiveOnboarding, isOnboardingPending } from "src/ts/onboarding";
    import OnboardingFloatingButton from "../Others/OnboardingFloatingButton.svelte";
    import { onDestroy, tick, untrack } from 'svelte';
    import Chat from "./Chat.svelte";
    import {
        DEFAULT_CHAT_PAGE_SIZE,
        getChatPageBounds,
        getChatPageCount,
        getChatPageForMessage,
        getLatestChatPage,
        normalizeChatPageSize,
    } from 'src/ts/chatPagination';
    import {
        buildChatTurnNavigation,
        firstShownTurnFrom,
        normalizeChatNavigationTarget,
        resolveShownTurn,
    } from 'src/ts/chatTurnNavigation';
    import { oocTurnIndices } from 'src/ts/risubard/oocTurns'
    import { summarizeWikiBacklog } from 'src/ts/risubard/wikiBacklog'
    import { type Chat as ChatData, type Message, type Database, type character } from "../../ts/storage/database.svelte";
    import { DBState } from 'src/ts/stores.svelte';
    import { getCharImage } from "../../ts/characters";
    import {
        chatProcessStage,
        cancelCurrentWikiReboot,
        confirmCurrentNarrativeMessage,
        reanalyzeNarrativeMessage,
        doingChat,
        executeCurrentNarrativeWikiCommand,
        previewCurrentCanonCompression,
        applyCurrentCanonCompression,
        prepareCurrentStoryTimeBackfill,
        runCurrentStoryTimeBackfill,
        forceCurrentNarrativeWikiUpdate,
        backfillMissingNarrativeEvents,
        dismissMissingWikiTurns,
        retryNarrativeBacklog,
        skipNarrativeBacklogTurn,
        resumeCurrentWikiReboot,
        startCurrentWikiReboot,
        stopCurrentWikiReboot,
        sendChat,
    } from "../../ts/process/index.svelte";
    import { abortGeneration, chatGenKey, endGeneration, generationStates, registerAbort } from "../../ts/process/generationState";
    import { captureGenerationTarget, resolveGenerationTarget, type GenerationTarget } from '../../ts/process/generationTarget';
    import { ensureCurrentChatReady } from "../../ts/storage/chatStorage";
    import { sleep } from "../../ts/util";
    import { language } from "../../lang";
    import { isExpTranslator, translate } from "../../ts/translator/translator";
    import { alertError, alertWait, notifySuccess, notifyError, notifyInfo } from "../../ts/alert";
    import { playNotificationSound } from '../../ts/notificationSound'
import { isMobile } from 'src/ts/platform'
    import { processScript } from "src/ts/process/scripts";
    import {
        compactSwipeScriptstateCheckpoints,
        getSwipeScriptstateCheckpoints,
        restoreScriptstateBeforeReroll,
        restoreSelectedSwipeScriptstate,
        snapshotChatScriptstate,
    } from 'src/ts/chatScriptstateCheckpoint';
    import {
        cloneGenerationInfo,
        getSwipeGenerationInfos,
        restoreSelectedSwipeGenerationInfo,
    } from 'src/ts/chatSwipeGenerationInfo';
    import CreatorQuote from "./CreatorQuote.svelte";
    import { stopTTS } from "src/ts/process/tts";
    import MainMenu from '../UI/MainMenu.svelte';
    import AssetInput from './AssetInput.svelte';
    import { scrollWithinContainer } from './scrollWithin';
    import { observeChatScroll } from './observeChatScroll';
    import { reverseAutoscroll } from './reverseAutoscroll';
    import {
        captureChatScrollAnchor,
        createChatScrollEndAnchor,
        restoreChatScrollAnchor,
        type ChatScrollAnchor,
    } from './chatScrollAnchor';
    import { aiLawApplies, chatFoldedState, chatFoldedStateMessageIndex, downloadFile } from 'src/ts/globalApi.svelte';
    import { runTrigger } from 'src/ts/process/triggers';
    import { v4 } from 'uuid';
    import { processMultiCommand } from 'src/ts/process/command';
    import { postChatFile } from 'src/ts/process/files/multisend';
    import { getInlayAsset } from 'src/ts/process/files/inlays';
    import { quickMenu } from 'src/ts/hotkey';
    import { loadChatDraft, scheduleSaveChatDraft, flushChatDraft, removeChatDraftIfMatches } from 'src/ts/storage/chatDraft';
    import { blocksChatGeneration } from 'src/ts/risubard/wikiReboot';
    import {
        cancelWikiGeneration,
        isWikiGenerating,
    } from 'src/ts/risubard/wikiGenerationState';

    import Chats from './Chats.svelte';
    import Button from '../UI/GUI/Button.svelte';
    import SideBarArrow from '../UI/GUI/SideBarArrow.svelte';
    import PluginDefinedIcon from '../Others/PluginDefinedIcon.svelte';
    import PluginFloatingActionButtons from '../Others/PluginFloatingActionButtons.svelte';
    import SolarAssetIcon from '../UI/Icons/SolarAssetIcon.svelte';
    import RisuBardMemoryWiki from '../Others/RisuBardMemoryWiki.svelte';
    import BardPainterSelection from './BardPainterSelection.svelte';
    import { chooseExternalImageForPlacement } from 'src/ts/bardPainter/externalImage';
    import ArcaChatLogDialog from './ArcaChatLogDialog.svelte'
    import RisuBardSaveLoadShortcuts from './RisuBardSaveLoadShortcuts.svelte';
    import RisuBardChatFindReplaceDialog from './RisuBardChatFindReplaceDialog.svelte';
    import type { StorySourceRef } from 'src/ts/risubard/storySoFar';
    import feedIcon from 'src/assets/solar-bold/feed-bold.svg';
    import loadIcon from 'src/assets/solar-bold/undo-left-square-bold.svg';
    import { getEffectivePersona, resolvePersonaById } from 'src/ts/personaScopes';
    import type { FloatingActionButtonPlacement } from 'src/ts/plugins/floatingActionButtonLayout';

    const loadPlaygroundMenu = () => import('../Playground/PlaygroundMenu.svelte').then(m => m.default);

    function setPluginFabPlacement(
        layoutKey: string,
        placement: FloatingActionButtonPlacement | null
    ) {
        const next = { ...(DBState.db.pluginFabPlacements ?? {}) }
        if (placement) next[layoutKey] = placement
        else delete next[layoutKey]
        DBState.db.pluginFabPlacements = next
    }

    // Whether an Enter keydown should send (vs insert a newline), based on the
    // per-platform send-key mode. Mobile uses sendKeyMobile, desktop sendKeyPC.
    function shouldSendOnEnter(e: KeyboardEvent): boolean {
        const mode = isMobile ? DBState.db.sendKeyMobile : DBState.db.sendKeyPC;
        // Match the configured combo EXACTLY — every other modifier must be absent,
        // so e.g. Alt+Enter or Ctrl+Shift+Enter inserts a newline instead of sending.
        switch (mode) {
            case 'enter': return !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
            case 'ctrl-enter': return (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;
            case 'shift-enter': return e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
            default: return false; // 'button'
        }
    }

    interface Props {
        openModuleList?: boolean;
        openChatList?: boolean;
        customStyle?: string;
        onSaveChat?: () => void | Promise<void>;
        onOpenChatLoad?: () => void;
        onQuickSave?: () => void | Promise<void>;
        onQuickLoad?: () => void | Promise<void>;
        savingSlot?: boolean;
        storyTreeEnabled?: boolean;
        quickCheckpointOpen?: boolean;
        activeNodeLabel?: string;
        onCloseQuickCheckpoint?: () => void;
        onSubmitQuickCheckpoint?: (payload: { name?: string; nodeTag: import('src/ts/risubard/memorySaveSlots').StoryNodeTag; memo?: string }) => Promise<void> | void;
    }

    let messageInput:string = $state('')
    let messageInputTranslate:string = $state('')
    let openMenu = $state(false)

    async function appendPostFileResults(results: Awaited<ReturnType<typeof postChatFile>>) {
        if(!results) return
        for(const res of results){
            if(res?.type === 'asset'){
                fileInput.push(res.data)
            }
            if(res?.type === 'text'){
                messageInput += `{{file::${res.name}::${res.data}}}`
            }
        }
        updateInputSizeAll()
    }

    let chatFileDragDepth = $state(0)
    const chatFileDropOutlineClass = 'outline-2 outline-dashed -outline-offset-2 outline-borderc'
    const chatDropFileExtensions = new Set([
        'jpg', 'jpeg', 'png', 'webp', 'gif', 'avif',
        'wav', 'mp3', 'ogg', 'flac',
        'mp4', 'webm',
    ])

    function isChatDropFile(file: File) {
        const extension = file.name.split('.').at(-1)?.toLowerCase()
        return extension ? chatDropFileExtensions.has(extension) : false
    }

    function hasChatDropFileDrag(e: DragEvent) {
        return Array.from(e.dataTransfer?.items ?? []).some((item) => {
            return item.kind === 'file' && (
                item.type.startsWith('image/') ||
                item.type.startsWith('audio/') ||
                item.type.startsWith('video/')
            )
        })
    }

    function handleChatFileDragEnter(e: DragEvent) {
        if(!hasChatDropFileDrag(e)) return
        e.preventDefault()
        chatFileDragDepth += 1
    }

    function handleChatFileDragOver(e: DragEvent) {
        if(!hasChatDropFileDrag(e)) return
        e.preventDefault()
        e.stopPropagation()
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }

    function handleChatFileDragLeave(e: DragEvent) {
        if(!hasChatDropFileDrag(e)) return
        chatFileDragDepth = Math.max(0, chatFileDragDepth - 1)
    }

    async function handleChatFileDrop(e: DragEvent) {
        chatFileDragDepth = 0
        const files = Array.from(e.dataTransfer?.files ?? []).filter(isChatDropFile)
        if(files.length === 0) return
        e.preventDefault()
        e.stopPropagation()
        for(const file of files){
            await appendPostFileResults(await postChatFile({
                name: file.name,
                data: new Uint8Array(await file.arrayBuffer())
            }))
        }
    }
    let memoryWikiOpen = $state(false)
    let arcaChatLogOpen = $state(false)
    let chatPage = $state(0)
    let firstMessageCollapsed = $state(true)
    let paginationKey = $state('')
    let paginationMessageCount = $state(0)
    let paginationPageSize = $state(DEFAULT_CHAT_PAGE_SIZE)
    let preparingInput = $state(false)
    let sendingChat = $state(false)
    let sendingChatKey = $state<string | null>(null)
    let toggleStickers:boolean = $state(false)
    let fileInput:string[] = $state([])
    let showNewMessageButton = $state(false)
    let showScrollNav = $state(false)
    let scrollNavFocused = $state(false)
    let scrollNavTimer: ReturnType<typeof setTimeout> | null = null
    let scrollNavCenter = $state(0)

    function trackNavigatorViewport(node: HTMLElement) {
        const update = () => {
            scrollNavCenter = window.innerHeight / 2 - node.getBoundingClientRect().top
        }
        update()
        const observer = new ResizeObserver(update)
        observer.observe(node)
        window.addEventListener('resize', update)
        return { destroy() {
            observer.disconnect()
            window.removeEventListener('resize', update)
        } }
    }
    let pageJumpInput = $state<number | undefined>(1)
    let turnJumpInput = $state<number | undefined>(1)
    let jumpDisplayKey = ''
    // Turn a turn jump landed on, shown instead of the page's first turn.
    let landedTurn: number | null = null
    let chatsInstance: any = $state()
    let chatScrollContainer: HTMLElement | undefined = $state()
    let isScrollingToMessage = $state(false)
    let scrollJumpRequest = 0
    onDestroy(() => { scrollJumpRequest += 1 })
    let currentScrollAnchor: ChatScrollAnchor | null = null
    let scrollAnchorObserver: ReturnType<typeof observeChatScroll> | null = null
    let {
        openModuleList = $bindable(false),
        openChatList = $bindable(false),
        customStyle = '',
        onSaveChat = () => {},
        onOpenChatLoad = () => {},
        onQuickSave = () => {},
        onQuickLoad = () => {},
        savingSlot = false,
        storyTreeEnabled = false,
        quickCheckpointOpen = false,
        activeNodeLabel = '',
        onCloseQuickCheckpoint = () => {},
        onSubmitQuickCheckpoint = () => {},
    }: Props = $props();
    let currentCharacter = $derived(DBState.db.characters[$selectedCharID])
    let findReplaceOpen = $state(false)
    let currentChatSlot = $derived(currentCharacter?.chats[currentCharacter.chatPage])
    let wikiRebootBlocksGeneration = $derived(
        blocksChatGeneration(currentChatSlot?.risuBardWikiReboot)
    )
    let currentChatReady = $derived(!!currentChatSlot && !currentChatSlot._placeholder)
    let rebootNoticeBusy = $state(false)
    let rebootNotice = $derived.by(() => {
        const job = currentChatSlot?.risuBardWikiReboot
        if (!job) return undefined
        const total = job.targetAssistantMessageIds.length
        const completed = Math.min(job.completedAssistantMessageIds.length, total)
        const stopped = job.status === 'paused' || job.status === 'failed'
        return {
            stopped,
            message: job.status === 'failed'
                ? language.risuBardWikiRebootNoticeFailed(job.lastError)
                : stopped
                    ? language.risuBardWikiRebootNoticePaused
                    : language.risuBardWikiRebootNoticeRunning(completed, total),
        }
    })
    function resumeRebootFromNotice() {
        if (rebootNoticeBusy) return
        void resumeCurrentWikiReboot().catch((cause) => alertError(cause))
    }
    // A running reboot pauses here and keeps its progress; cancelling lives in the BardWiki toolbar.
    let composerRebootPause = $derived.by(() => {
        const status = currentChatSlot?.risuBardWikiReboot?.status
        return status === 'running' || status === 'stop-requested' ? status : undefined
    })
    async function pauseRebootFromComposer() {
        if (rebootNoticeBusy) return
        rebootNoticeBusy = true
        try {
            await stopCurrentWikiReboot()
        }
        catch (cause) {
            alertError(cause)
        }
        finally {
            rebootNoticeBusy = false
        }
    }
    let choosingImage = $state(false)
    let imageInsertionVersion = 0
    $effect(() => { currentCharacter?.chaId; currentChatSlot?.id; imageInsertionVersion += 1 })
    onDestroy(() => { imageInsertionVersion += 1 })
    async function insertExternalImage() {
        if (choosingImage || !currentChatReady || currentChatSlot.isStreaming || wikiRebootBlocksGeneration) return
        const characterId = currentCharacter.chaId, chatId = currentChatSlot.id, version = imageInsertionVersion
        const isCurrent = () => imageInsertionVersion === version && currentCharacter?.chaId === characterId && currentChatSlot?.id === chatId
        choosingImage = true
        try { await chooseExternalImageForPlacement(characterId, chatId, isCurrent) }
        catch (cause) { if (isCurrent()) alertError(cause instanceof Error ? cause.message : String(cause)) }
        finally { choosingImage = false }
    }
    let currentChat = $derived(currentChatReady ? currentChatSlot.message : [])
    let currentChatFmIndex = $derived(currentChatReady ? (currentChatSlot.fmIndex ?? -1) : -1)
    let chatPageSize = $derived(normalizeChatPageSize(DBState.db.chatPageSize))
    let chatBounds = $derived(getChatPageBounds(currentChat.length, chatPageSize, chatPage))
    let showSaveLoadToolbar = $derived(!!currentCharacter?.chaId
        && currentCharacter.chaId !== '§playground'
        && !$chatDeselected
        && DBState.db.showRisuBardSaveLoadShortcuts !== false)
    let targetPageNumber = $derived(normalizeChatNavigationTarget(
        pageJumpInput,
        chatBounds.pageCount,
        chatBounds.page + 1,
    ))
    let targetPageBounds = $derived(getChatPageBounds(
        currentChat.length,
        chatPageSize,
        targetPageNumber - 1,
    ))
    // Turns are numbered over the whole chat, like the "턴 N" on each message.
    let chatTurnNavigation = $derived(buildChatTurnNavigation(currentChat))
    let hiddenOocTurnIndices = $derived(oocTurnIndices(currentChat, DBState.db.risuBardHideOocTurns === true, true))
    let wikiBacklog = $derived(summarizeWikiBacklog(currentChat))

    $effect(() => {
        const nextKey = `${paginationKey}:${chatBounds.page}:${chatBounds.start}`
        untrack(() => {
            if (nextKey === jumpDisplayKey) return
            jumpDisplayKey = nextKey
            pageJumpInput = chatBounds.page + 1
            turnJumpInput = landedTurn ?? (firstShownTurnFrom(chatTurnNavigation, chatBounds.start, chatBounds.end, hiddenOocTurnIndices) || 1)
            landedTurn = null
        })
    })

    function captureCurrentScrollAnchor() {
        // A chat being fetched again has no messages; keep the anchor for its return.
        if (!DBState.db.preserveChatScrollPosition || !chatScrollContainer || !currentChatReady) return
        currentScrollAnchor = captureChatScrollAnchor(chatScrollContainer, paginationKey, currentChat.length)
    }

    $effect(() => {
        const container = chatScrollContainer
        const enabled = DBState.db.preserveChatScrollPosition
        const contextKey = paginationKey
        void chatPage
        if (!container || !enabled || !contextKey) return

        // Keep streaming changes out of this effect's dependencies.
        const observer = untrack(() => observeChatScroll(container, captureCurrentScrollAnchor, () => {
            if (!currentChatReady) return
            if (!currentScrollAnchor) {
                captureCurrentScrollAnchor()
                return
            }
            const result = restoreChatScrollAnchor(container, currentScrollAnchor, paginationKey, currentChat.length)
            if (result === 'new-message') {
                // New messages re-render while empty. Capturing now would pin an
                // older message and drag the view up once they fill in.
                currentScrollAnchor = createChatScrollEndAnchor(paginationKey, currentChat.length)
                restoreChatScrollAnchor(container, currentScrollAnchor, paginationKey, currentChat.length)
            } else if (result === 'context-changed' || result === 'missing') {
                captureCurrentScrollAnchor()
            }
        }))
        scrollAnchorObserver = observer
        return () => {
            observer.destroy()
            scrollAnchorObserver = null
            currentScrollAnchor = null
        }
    })

    // A raw scrollTop goes stale while markdown and assets re-render after a remount,
    // so reopening a chat always lands on the start of its newest rendered message.
    async function scrollToLatestMessageStart(key: string) {
        const request = ++scrollJumpRequest
        const isCurrent = () => request === scrollJumpRequest && paginationKey === key
        await tick()
        let latest: HTMLElement | null = null
        for (let i = 0; i <= 10 && isCurrent(); i++) {
            const container = chatScrollContainer
            const messages = container ? Array.from(container.querySelectorAll<HTMLElement>('[data-chat-index]')) : []
            latest = messages.reduce<HTMLElement | null>((best, el) =>
                !best || Number(el.dataset.chatIndex) > Number(best.dataset.chatIndex) ? el : best, null)
            if (latest || i === 10) break
            await sleep(100)
        }
        const container = chatScrollContainer
        if (!isCurrent() || !container || !latest) return
        scrollAnchorObserver?.reset()
        scrollWithinContainer(latest, container, { block: 'start', behavior: 'instant' })
        scrollAnchorObserver?.markProgrammaticScroll()
        // Keep the message start pinned while its images load; a new reply still follows the bottom.
        currentScrollAnchor = DBState.db.preserveChatScrollPosition ? {
            contextKey: key,
            messageIndex: Number(latest.dataset.chatIndex),
            messageCount: currentChat.length,
            offsetTop: 0,
            atLatest: true,
        } : null
    }

    $effect(() => {
        // While a chat is fetched its message list is empty. Keep the page until it returns.
        if (currentChatSlot && !currentChatReady) return
        const nextKey = `${currentCharacter?.chaId ?? ''}/${currentChatSlot?.id ?? ''}`
        const messageCount = currentChat.length
        const nextPageCount = getChatPageCount(messageCount, chatPageSize)
        const latestPage = nextPageCount - 1

        if (nextKey !== paginationKey) {
            paginationKey = nextKey
            firstMessageCollapsed = true
            chatPage = latestPage
            void scrollToLatestMessageStart(nextKey)
        } else if (chatPageSize !== paginationPageSize) {
            const anchorIndex = chatPage * paginationPageSize
            chatPage = getChatPageForMessage(anchorIndex, messageCount, chatPageSize)
        } else {
            const previousLatestPage = getLatestChatPage(paginationMessageCount, paginationPageSize)
            if (chatPage === previousLatestPage && messageCount > paginationMessageCount) {
                chatPage = latestPage
            } else if (chatPage > latestPage) {
                chatPage = latestPage
            }
        }

        paginationMessageCount = messageCount
        paginationPageSize = chatPageSize
    })

    $effect(() => {
        const foldedIndex = chatFoldedStateMessageIndex.index
        if (foldedIndex >= 0) {
            chatPage = getChatPageForMessage(foldedIndex, currentChat.length, chatPageSize)
        }
    })

    // ─── Per-chat composer draft ────────────────────────────────────────────
    // The message input is kept per chat, stored outside the chat body, so it
    // survives unmounting the chat view (e.g. accidentally opening Settings while
    // composing a long message). Keyed by character + chat id.
    let draftChaId = $derived(currentCharacter?.chaId ?? '')
    let draftChatId = $derived(currentChatSlot?.id ?? '')
    let draftLoading = $state(false)

    function persistDraftNow() {
        flushChatDraft(draftChaId, draftChatId, { m: messageInput, t: messageInputTranslate })
    }

    // Input assistant: the configured model rewrites the draft; the original
    // stays restorable until the input is sent, cleared or the chat changes.
    let inputAssistBusy = $state(false)
    let inputAssistOriginal = $state<string | null>(null)
    let inputAssistResult = ''
    let inputAssistController: AbortController | null = null
    let inputAssistEnabled = $derived(DBState.db.risuBardInputAssistantSettings?.enabled === true)

    $effect(() => {
        draftChatId
        inputAssistEnabled
        untrack(() => {
            inputAssistController?.abort()
            inputAssistController = null
            inputAssistBusy = false
            inputAssistOriginal = null
        })
    })

    $effect(() => {
        if (messageInput === '') untrack(() => { inputAssistOriginal = null })
    })

    function cancelInputAssist() {
        if (!inputAssistController) return
        inputAssistController.abort()
        inputAssistController = null
        inputAssistBusy = false
        notifyInfo(language.risuBardInputAssistant.cancelled)
        inputEle?.focus()
    }

    async function runInputAssist() {
        if (inputAssistBusy) {
            cancelInputAssist()
            return
        }
        const character = currentCharacter
        const chat = currentChatSlot
        if (!inputAssistEnabled || inputAssistBlocked || !character || !chat) return
        const original = messageInput
        // Running again on an untouched result keeps the first input restorable;
        // a new draft drops the old restore point.
        if (inputAssistOriginal !== null && original !== inputAssistResult) inputAssistOriginal = null
        const controller = new AbortController()
        inputAssistController = controller
        inputAssistBusy = true
        try {
            const result = await runInputAssistant({ character, chat, userInput: original, signal: controller.signal })
            if (controller.signal.aborted || messageInput !== original) return
            inputAssistOriginal ??= original
            inputAssistResult = result
            messageInput = result
            await tick()
            updateInputSizeAll()
            persistDraftNow()
            inputEle?.focus()
        }
        catch (error) {
            if (!controller.signal.aborted) {
                notifyError(`${language.risuBardInputAssistant.failed} ${error instanceof Error ? error.message : String(error)}`)
            }
        }
        finally {
            if (inputAssistController === controller) {
                inputAssistController = null
                inputAssistBusy = false
            }
        }
    }

    async function undoInputAssist() {
        if (inputAssistOriginal === null) return
        messageInput = inputAssistOriginal
        inputAssistOriginal = null
        await tick()
        updateInputSizeAll()
        persistDraftNow()
        inputEle?.focus()
    }

    // Load on chat enter (keyed by id, so no wait for hydration); flush the
    // latest text for the chat being left on switch / unmount.
    $effect(() => {
        const chaId = draftChaId
        const chatId = draftChatId
        if (!chaId || !chatId) return
        untrack(() => { messageInput = ''; messageInputTranslate = ''; draftLoading = true })
        let active = true
        ;(async () => {
            const draft = await loadChatDraft(chaId, chatId)
            if (!active) return
            untrack(() => {
                // Don't clobber text the user began typing during the load.
                if (draft && messageInput === '' && messageInputTranslate === '') {
                    messageInput = draft.m
                    messageInputTranslate = draft.t
                }
                draftLoading = false
            })
            // Resize the textarea to fit the cleared/loaded text (height is
            // updated imperatively, not reactively to messageInput).
            await tick()
            if (active) updateInputSizeAll()
        })()
        return () => {
            active = false
            flushChatDraft(chaId, chatId, {
                m: untrack(() => messageInput),
                t: untrack(() => messageInputTranslate),
            })
        }
    })

    // Debounced save while typing (each write is a network round-trip, so it is
    // coalesced). Suppressed during the initial load to avoid racing it.
    $effect(() => {
        const chaId = draftChaId
        const chatId = draftChatId
        const m = messageInput
        const t = messageInputTranslate
        if (!chaId || !chatId || draftLoading) return
        scheduleSaveChatDraft(chaId, chatId, { m, t })
    })

    // Best-effort persist on tab hide / unload (refresh, app switch): the
    // unmount cleanup above does not fire on a hard page teardown.
    $effect(() => {
        const onHide = () => { if (document.visibilityState === 'hidden') persistDraftNow() }
        const onPageHide = () => persistDraftNow()
        document.addEventListener('visibilitychange', onHide)
        window.addEventListener('pagehide', onPageHide)
        return () => {
            document.removeEventListener('visibilitychange', onHide)
            window.removeEventListener('pagehide', onPageHide)
        }
    })

    /** Await hydration of active chat. Returns full Chat or null on failure. */
    async function ensureActiveChatReady(selectedChar = $selectedCharID): Promise<ChatData | null> {
        const char = DBState.db.characters[selectedChar]
        if (!char) return null
        const chat = char.chats[char.chatPage]
        if (!chat) return null
        if (!chat._placeholder) return chat
        return await ensureCurrentChatReady(char.chats, char.chatPage, char.chaId)
    }

    function scrollToBottom() {
        chatsInstance?.scrollToLatestMessage();
    }

    async function navigateStorySource(source: StorySourceRef) {
        if (source.kind !== 'chat') return
        const index = currentChat.findIndex((message) =>
            source.messageIds.includes(message.chatId)
        )
        if (index < 0) return
        await scrollToMessage(index)
    }

    function bumpScrollNav() {
        showScrollNav = true
        if (scrollNavTimer) clearTimeout(scrollNavTimer)
        scrollNavTimer = null
        if (!scrollNavFocused && !DBState.db.pinChatScrollNavigator) {
            scrollNavTimer = setTimeout(() => { showScrollNav = false }, 1500)
        }
    }

    function holdScrollNav() {
        scrollNavFocused = true
        showScrollNav = true
        if (scrollNavTimer) clearTimeout(scrollNavTimer)
        scrollNavTimer = null
    }

    function releaseScrollNav() {
        scrollNavFocused = false
        bumpScrollNav()
    }

    function getLoadedMessages(container: HTMLElement) {
        return Array.from(container.querySelectorAll('[data-chat-index]'))
            .map(el => ({ el: el as HTMLElement, idx: parseInt(el.getAttribute('data-chat-index')!) }))
            .sort((a, b) => a.idx - b.idx)
    }

    function scrollToPageStart(behavior: ScrollBehavior = 'smooth') {
        const container = chatScrollContainer
        if (!container) return
        const pageStart = container.querySelector(`[data-chat-index="${chatBounds.start}"]`) as HTMLElement | null
        const target = pageStart ?? getLoadedMessages(container).find(message => message.idx >= chatBounds.start)?.el
        if (!target) return
        scrollWithinContainer(target, container, { block: 'start', behavior })
    }

    async function selectChatPage(page: number, scrollToLatest = false, behavior: ScrollBehavior = 'smooth') {
        chatPage = getChatPageBounds(currentChat.length, chatPageSize, page).page
        chatFoldedState.data = null
        await tick()
        if (scrollToLatest) chatsInstance?.scrollToLatestMessage()
        else scrollToPageStart(behavior)
    }

    async function jumpToPage() {
        pageJumpInput = targetPageNumber
        const { start, end, page } = targetPageBounds
        // The page's first message still shown; scrollToMessage waits for it to mount.
        let first = start
        while (first < end && hiddenOocTurnIndices.has(first)) first++
        if (first < end) await scrollToMessage(first)
        else await selectChatPage(page, false, 'instant')
    }

    /**
     * Goes to a turn of the whole chat; its page follows. A hidden OOC turn
     * keeps its number, so the jump lands on the nearest turn still shown
     * instead of turning the hiding off.
     */
    async function jumpToTurn() {
        if (chatTurnNavigation.turnCount === 0) return jumpToPage()
        const target = normalizeChatNavigationTarget(turnJumpInput, chatTurnNavigation.turnCount, 1)
        const shown = resolveShownTurn(chatTurnNavigation, target, hiddenOocTurnIndices)
        if (shown === 0) {
            turnJumpInput = target
            return
        }
        landedTurn = shown
        turnJumpInput = shown
        await scrollToMessage(chatTurnNavigation.messageIndexByTurn[shown - 1])
        landedTurn = null
        turnJumpInput = shown
    }

    // Literal bottom of the scroll (end of the latest message).
    function scrollToLoadedBottom() {
        const container = document.querySelector('.default-chat-screen') as HTMLElement | null
        if (!container) return
        const messages = getLoadedMessages(container)
        if (messages.length === 0) return
        scrollWithinContainer(messages[messages.length - 1].el, container, { block: 'end', behavior: 'smooth' })
    }

    function navigateMessage(direction: 'prev' | 'next') {
        const container = document.querySelector('.default-chat-screen') as HTMLElement | null
        if (!container) return
        const messages = Array.from(container.querySelectorAll('[data-chat-index]'))
            .map(el => ({ el: el as HTMLElement, idx: parseInt(el.getAttribute('data-chat-index')!) }))
            .sort((a, b) => a.idx - b.idx)
        if (messages.length === 0) return

        const containerRect = container.getBoundingClientRect()
        const threshold = 30

        // Find the message currently at the top of the viewport
        let current = messages[0]
        for (const msg of messages) {
            const rect = msg.el.getBoundingClientRect()
            if (rect.bottom > containerRect.top + threshold) {
                current = msg
                break
            }
        }

        const currentRect = current.el.getBoundingClientRect()

        if (direction === 'prev') {
            const topVisible = currentRect.top >= containerRect.top - threshold
            if (!topVisible) {
                // Current message top is hidden → scroll to its start
                scrollWithinContainer(current.el, container, { block: 'start', behavior: 'smooth' })
            } else {
                // Already at top → go to previous message start
                const prev = messages[messages.indexOf(current) - 1]
                if (prev) {
                    scrollWithinContainer(prev.el, container, { block: 'start', behavior: 'smooth' })
                }
            }
        } else {
            const bottomVisible = currentRect.bottom <= containerRect.bottom + threshold
            if (!bottomVisible) {
                // Current message bottom is hidden → scroll to its end
                scrollWithinContainer(current.el, container, { block: 'end', behavior: 'smooth' })
            } else {
                // Already see the end → go to next message start
                const next = messages[messages.indexOf(current) + 1]
                if (next) {
                    scrollWithinContainer(next.el, container, { block: 'start', behavior: 'smooth' })
                }
            }
        }
    }
    $effect(() => {
        if(ScrollToMessageStore.value !== -1){
            const index = ScrollToMessageStore.value
            ScrollToMessageStore.value = -1
            scrollToMessage(index)
        }
    })

    async function scrollToMessage(index: number){
        const request = ++scrollJumpRequest
        const contextKey = paginationKey
        const isCurrent = () => request === scrollJumpRequest && contextKey === paginationKey
        isScrollingToMessage = false
        scrollAnchorObserver?.reset()
        currentScrollAnchor = null
        // Explicit source/turn navigation must reveal its target before mounting the page.
        if (oocTurnIndices(currentChat, DBState.db.risuBardHideOocTurns === true, true).has(index)) {
            DBState.db.risuBardHideOocTurns = false
        }
        try {
            chatPage = getChatPageForMessage(index, currentChat.length, chatPageSize)
            chatFoldedState.data = null
            await tick()
            if (!isCurrent()) return
            const chatContainer = chatScrollContainer
            if (!chatContainer) return
            let element = chatContainer.querySelector<HTMLElement>(`[data-chat-index="${index}"]`)
            // Only a page that has not mounted yet needs a loading indicator.
            for(let i = 0; !element && i < 10; i++){
                isScrollingToMessage = true
                await sleep(100)
                if (!isCurrent()) return
                element = chatContainer.querySelector<HTMLElement>(`[data-chat-index="${index}"]`)
            }
            if(element){
                scrollAnchorObserver?.reset()
                scrollWithinContainer(element, chatContainer, { block: 'start', behavior: 'instant' })
                scrollAnchorObserver?.markProgrammaticScroll()
                // Existing media-load/DOM observers correct later layout shifts without blocking the jump.
                currentScrollAnchor = DBState.db.preserveChatScrollPosition ? {
                    contextKey,
                    messageIndex: index,
                    messageCount: currentChat.length,
                    // The initial scroll can be clamped while markdown is still loading.
                    offsetTop: 0,
                    atLatest: false,
                } : null
                element.classList.add('ring-2', 'ring-info')
                setTimeout(() => {
                    element.classList.remove('ring-2', 'ring-info')
                }, 2000)
            }
        } finally {
            if (request === scrollJumpRequest) isScrollingToMessage = false
        }
    }

    async function send(){
        return sendMain(false)
    }
    async function sendContinue(){
        return sendMain(true)
    }

    async function sendMain(continueResponse:boolean) {
        let selectedChar = $selectedCharID
        if($doingChat || preparingInput || sendingChat || currentChatGenerating){
            return
        }
        if (inputAssistBusy) {
            notifyInfo(language.risuBardInputAssistant.sendBlocked)
            return
        }
        if (wikiRebootBlocksGeneration) {
            alertError(language.risuBardWikiRebootChatLocked)
            return
        }

        preparingInput = true
        try {
            const target = captureGenerationTarget(DBState.db.characters[selectedChar])
            const requestSettings = {...DBState.db}
            const submittedInput = messageInput
            const submittedTranslation = messageInputTranslate
            const submittedFiles = [...fileInput]
            const isTargetVisible = () => draftChaId === target.characterId && draftChatId === target.chatId
            const clearSubmittedDraft = () => {
                fileInput = fileInput.filter(file => !submittedFiles.includes(file))
                if (isTargetVisible()) {
                    if (messageInput !== submittedInput || messageInputTranslate !== submittedTranslation) return
                    messageInput = ''
                    messageInputTranslate = ''
                }
                removeChatDraftIfMatches(target.characterId, target.chatId, {m: submittedInput, t: submittedTranslation})
            }
            const activeChat = await ensureActiveChatReady(selectedChar)
            if(!activeChat) return

            let cha = activeChat.message

            if(submittedInput.startsWith('/')){
                const commandTarget = resolveGenerationTarget(DBState.db.characters, target)
                const commandProcessed = await processMultiCommand(submittedInput, {
                    character: commandTarget.character, chat: commandTarget.chat,
                })
                if(commandProcessed !== false){
                    clearSubmittedDraft()
                    return
                }
            }

            const input = submittedInput + submittedFiles.map(file => `{{inlayed::${file}}}`).join('')

            if(input === ''){
                if(cha.length === 0 || cha[cha.length - 1].role !== 'user'){
                    if(DBState.db.useSayNothing){
                        cha.push({
                            role: 'user',
                            data: DBState.db.sayNothingText?.trim() ? DBState.db.sayNothingText : '*says nothing*',
                            name: null
                        })
                    }
                }
            }
            else{
                const char = resolveGenerationTarget(DBState.db.characters, target)?.character
                if (!char) return
                if(char.type === 'character'){
                    let triggerResult = await runTrigger(char,'input', {chat: activeChat})
                    if(triggerResult){
                        cha = triggerResult.chat.message
                    }

                    cha.push({
                        role: 'user',
                        data: await processScript(char,input,'editinput', {}, target, requestSettings),
                        time: Date.now(),
                        name: null
                    })
                }
                else{
                    cha.push({
                        role: 'user',
                        data: input,
                        time: Date.now(),
                        name: null
                    })
                }
            }
            const destination = resolveGenerationTarget(DBState.db.characters, target)
            if (!destination) return
            destination.chat.message = cha
            // The BGM auto DJ reads this new message beside the main request.
            const sentMessage = cha.at(-1)
            if (!continueResponse && input !== '' && sentMessage?.role === 'user') {
                startBgmDjTurn({ character: destination.character as character, chat: destination.chat, userInput: sentMessage.data })
            }
            clearSubmittedDraft()
            if (isTargetVisible()) chatPage = getLatestChatPage(cha.length, chatPageSize)

            await sleep(10)
            if (isTargetVisible()) updateInputSizeAll()
            preparingInput = false
            await sendChatMain(continueResponse, target, requestSettings)
        } catch (error) {
            console.error(error)
            alertError(error)
        } finally {
            preparingInput = false
        }
    }

    // Fullscreen compose mode: the same messageInput, just shown in a full-screen
    // editor. Enter inserts a newline (no send); sending is via the Send button.
    let composerFullscreen = $state(false)
    let fullscreenEle:HTMLTextAreaElement = $state()
    $effect(() => {
        if (composerFullscreen && fullscreenEle) {
            const el = fullscreenEle
            requestAnimationFrame(() => {
                el.focus()
                el.selectionStart = el.selectionEnd = el.value.length
            })
        }
    })
    async function exitFullscreen(){
        composerFullscreen = false
        persistDraftNow()   // checkpoint the draft on return from the expanded composer
        await tick()   // let the inline composer re-measure with the latest text
        updateInputSizeAll()
        updateInputTransateMessage(false)
    }
    function sendFullscreen(){
        composerFullscreen = false
        send()
    }

    // With an empty input (and no attachments) and the last message being the
    // user's, pressing send doesn't add a new message — it regenerates a reply
    // to that last message. Surface that as a reroll affordance.
    const willResend = $derived.by(() => {
        if (messageInput !== '' || fileInput.length > 0) return false
        const cha = DBState.db.characters[$selectedCharID]
        if (!cha) return false
        const msgs = cha.chats?.[cha.chatPage]?.message
        if (!msgs || msgs.length === 0) return false
        return msgs[msgs.length - 1].role === 'user'
    })

    function getLastCharMsg() {
        const msgs = DBState.db.characters[$selectedCharID]?.chats[DBState.db.characters[$selectedCharID].chatPage]?.message
        if (!msgs || msgs.length === 0) return null
        for (let i = msgs.length - 1; i >= 0; i--) {
            if (msgs[i].role === 'char' && !msgs[i].isComment && !msgs[i].disabled) return msgs[i]
        }
        return null
    }

    async function reroll() {
        if($doingChat || preparingInput || sendingChat || currentChatGenerating) return
        if (inputAssistBusy) {
            notifyInfo(language.risuBardInputAssistant.sendBlocked)
            return
        }
        if (wikiRebootBlocksGeneration) {
            alertError(language.risuBardWikiRebootChatLocked)
            return
        }
        const lastMsg = getLastCharMsg()
        if (!lastMsg) return

        // Save existing swipes before clone replaces the array
        const savedSwipes = lastMsg.swipes ? [...lastMsg.swipes] : [lastMsg.data]
        const savedSwipeCheckpoints = getSwipeScriptstateCheckpoints(lastMsg, savedSwipes.length)
        const savedSwipeGenerationInfos = getSwipeGenerationInfos(lastMsg, savedSwipes.length)
        const originalScriptstate = snapshotChatScriptstate(
            DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].scriptstate,
        )

        // Generate new response
        // Preserve trailing comment/disabled messages (e.g. branch comments)
        let cha = safeStructuredClone(DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message)
        const originalMessages = safeStructuredClone(cha)
        if(cha.length === 0) return
        openMenu = false

        const trailingComments = []
        while(cha.length > 0 && (cha[cha.length - 1].isComment || cha[cha.length - 1].disabled)) {
            trailingComments.unshift(cha.pop())
        }

        if(cha.length === 0) return
        const saying = cha[cha.length - 1].saying
        let sayingQu = 2
        while(cha[cha.length - 1].role !== 'user'){
            if(cha[cha.length - 1].saying === saying){
                sayingQu -= 1
                if(sayingQu === 0) break
            }
            let msg = cha.pop()
            if(!msg) return
        }
        restoreScriptstateBeforeReroll(
            DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage],
            lastMsg,
        )
        DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message = cha
        const generated = await sendChatMain()

        const currentMsgs = DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message

        // If generation failed, restore original messages
        if (!generated) {
            DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message = originalMessages
            const currentChat = DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage]
            if(originalScriptstate === null) delete currentChat.scriptstate
            else currentChat.scriptstate = { ...originalScriptstate }
            return
        }

        // Restore trailing comments after the new message
        if (trailingComments.length > 0) {
            currentMsgs.push(...trailingComments)
            DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message = currentMsgs
        }

        // Save new response to swipes
        const newLastMsg = getLastCharMsg()
        if (newLastMsg && !newLastMsg.swipes) {
            newLastMsg.swipes = [...savedSwipes, newLastMsg.data]
            newLastMsg.swipeId = newLastMsg.swipes.length - 1
            newLastMsg.swipeGenerationInfos = [
                ...savedSwipeGenerationInfos,
                cloneGenerationInfo(newLastMsg.generationInfo),
            ]
            newLastMsg.scriptstateSwipeCheckpoints = compactSwipeScriptstateCheckpoints([
                ...savedSwipeCheckpoints,
                newLastMsg.scriptstateCheckpoint ?? null,
            ])
        }
    }

    async function unReroll() {
        if($doingChat || preparingInput || sendingChat || currentChatGenerating) return
        const lastMsg = getLastCharMsg()
        if (!lastMsg || !lastMsg.swipes || lastMsg.swipeId === undefined) return

        lastMsg.swipeId = lastMsg.swipeId <= 0 ? lastMsg.swipes.length - 1 : lastMsg.swipeId - 1
        lastMsg.data = lastMsg.swipes[lastMsg.swipeId]
        restoreSelectedSwipeGenerationInfo(lastMsg)
        restoreSelectedSwipeScriptstate(
            DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage],
            lastMsg,
        )
        DBState.db.characters[$selectedCharID].reloadKeys += 1
    }

    function nextSwipe() {
        const lastMsg = getLastCharMsg()
        if (!lastMsg || !lastMsg.swipes || lastMsg.swipeId === undefined) return

        lastMsg.swipeId = lastMsg.swipeId >= lastMsg.swipes.length - 1 ? 0 : lastMsg.swipeId + 1
        lastMsg.data = lastMsg.swipes[lastMsg.swipeId]
        restoreSelectedSwipeGenerationInfo(lastMsg)
        restoreSelectedSwipeScriptstate(
            DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage],
            lastMsg,
        )
        DBState.db.characters[$selectedCharID].reloadKeys += 1
    }

    function deleteSwipe() {
        const lastMsg = getLastCharMsg()
        if (!lastMsg || !lastMsg.swipes || lastMsg.swipes.length <= 1) return

        const idx = lastMsg.swipeId ?? 0
        const swipeCheckpoints = getSwipeScriptstateCheckpoints(lastMsg, lastMsg.swipes.length)
        const swipeGenerationInfos = Array.isArray(lastMsg.swipeGenerationInfos)
            ? getSwipeGenerationInfos(lastMsg, lastMsg.swipes.length)
            : null
        lastMsg.swipes.splice(idx, 1)
        swipeCheckpoints.splice(idx, 1)
        swipeGenerationInfos?.splice(idx, 1)

        if (idx >= lastMsg.swipes.length) {
            lastMsg.swipeId = lastMsg.swipes.length - 1
        }
        lastMsg.data = lastMsg.swipes[lastMsg.swipeId]

        if (lastMsg.swipes.length === 1) {
            delete lastMsg.swipes
            delete lastMsg.swipeId
            delete lastMsg.scriptstateSwipeCheckpoints
            const checkpoint = swipeCheckpoints[0]
            if(checkpoint) lastMsg.scriptstateCheckpoint = checkpoint
            else delete lastMsg.scriptstateCheckpoint
            delete lastMsg.swipeGenerationInfos
            if (swipeGenerationInfos) {
                const remainingInfo = cloneGenerationInfo(swipeGenerationInfos[0])
                if (remainingInfo) lastMsg.generationInfo = remainingInfo
                else delete lastMsg.generationInfo
            }
        }
        else{
            lastMsg.scriptstateSwipeCheckpoints = compactSwipeScriptstateCheckpoints(swipeCheckpoints)
            if (swipeGenerationInfos) {
                lastMsg.swipeGenerationInfos = swipeGenerationInfos
                restoreSelectedSwipeGenerationInfo(lastMsg)
            }
        }
        restoreSelectedSwipeScriptstate(
            DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage],
            lastMsg,
        )
        DBState.db.characters[$selectedCharID].reloadKeys += 1
    }

    // The abort controller lives in the per-chat generation-state registry so
    // the Stop button aborts the generation of the chat it is shown for (not
    // whatever this screen instance last started). See generationState.ts.
    function currentChatGenKey(){
        const char = DBState.db.characters[$selectedCharID]
        return chatGenKey(char?.chats?.[char.chatPage]?.id)
    }

    // Stop affordance is per-chat: shown when the CURRENTLY SELECTED chat has
    // a generation entry (live or background), so the button always targets
    // the chat it is rendered for — generate in A, switch to B, and B shows
    // Send while A (revisited) still shows a working Stop. Recomputes on chat
    // switch because currentChatGenKey reads the selected char/chatPage.
    let currentChatGenerating = $derived($generationStates.has(currentChatGenKey()))
    // Chat generation and the input assistant never run at the same time.
    let inputAssistBlocked = $derived(Boolean(currentChatGenerating || sendingChat || preparingInput || $doingChat))

    async function sendChatMain(continued:boolean = false, target?: GenerationTarget, requestSettings?: Database) {
        if (sendingChat) return false
        target ??= captureGenerationTarget(DBState.db.characters[$selectedCharID])
        const destination = resolveGenerationTarget(DBState.db.characters, target)
        if (blocksChatGeneration(destination.chat.risuBardWikiReboot)) return false
        const genKey = chatGenKey(target.chatId)
        // Mirror sendChat's per-chat guard BEFORE any side effects: a blocked
        // send must not run the unconditional conclude below, which would tear
        // down the RUNNING generation's guard entry and tombstone (e.g. Enter
        // pressed while an auto-resume is streaming).
        if ($generationStates.has(genKey)) {
            return false
        }
        sendingChat = true
        sendingChatKey = genKey
        const abortController = new AbortController()
        registerAbort(genKey, abortController)
        let generated = false
        try {
            generated = await sendChat(-1, {
                signal:abortController.signal,
                continue:continued,
                target,
                requestSettings,
            })
        } catch (error) {
            console.error(error)
            alertError(error)
        } finally {
            sendingChat = false
            sendingChatKey = null
            endGeneration(genKey)
        }
        if(DBState.db.playMessage){
            playNotificationSound(DBState.db.messageSound, DBState.db.messageSoundVolume)
        }
        return generated
    }

    function abortChat(){
        abortGeneration(currentChatGenKey())
    }

    let { userIconPortrait, currentUsername, userIcon } = $derived.by(() => {
        const character = DBState.db.characters[$selectedCharID]
        const chat = character?.chats?.[character.chatPage]
        const bound = resolvePersonaById(DBState.db, character, chat?.bindedPersona)
        const effective = bound ?? getEffectivePersona(DBState.db, character, chat)
        const persona = effective?.persona
        return {
            currentUsername: persona?.name ?? DBState.db.username,
            userIconPortrait: persona?.largePortrait ?? false,
            userIcon: persona?.icon ?? DBState.db.userIcon,
        }
    })

    let inputHeight = $state("44px")
    let multiline = $state(false)
    let inputOverflow = $state(false)
    let inputEle:HTMLTextAreaElement = $state()
    let inputTranslateHeight = $state("44px")
    let inputTranslateEle:HTMLTextAreaElement = $state()

    // Standard theme: composer width follows the configured chat width (matches message cards).
    // Other themes: no width limit (original full-width behavior).
    let isStandardTheme = $derived(DBState.db.theme === '')
    let composerWidthClass = $derived(
        !isStandardTheme ? '' :
        DBState.db.nodeOnlyStandardChatWidth === 'full' ? 'max-w-full' :
        DBState.db.nodeOnlyStandardChatWidth === 'wide' ? 'max-w-6xl' :
        'max-w-3xl'
    )
    // Effective persona name for the input placeholder (chat-bound persona overrides the selected one).
    let activePersonaName = $derived.by(() => {
        const character = DBState.db.characters[$selectedCharID]
        const chat = character?.chats?.[character.chatPage]
        return getEffectivePersona(DBState.db, character, chat)?.persona.name || 'User'
    })

    function updateInputSizeAll() {
        updateInputSize()
        updateInputTranslateSize()
    }

    function updateInputTranslateSize() {
        if(inputTranslateEle) {
            inputTranslateEle.style.height = "0";
            inputTranslateHeight = (inputTranslateEle.scrollHeight) + "px";
            inputTranslateEle.style.height = inputTranslateHeight
        }
    }
    // Measure the textarea's content height at a given css width (empty = current
    // flex width), restoring the override afterwards.
    function measureHeightAt(cssWidth:string):number {
        const prev = inputEle.style.width
        inputEle.style.height = "0"
        if(cssWidth) inputEle.style.width = cssWidth
        const h = inputEle.scrollHeight
        inputEle.style.width = prev
        return h
    }

    // Width the textarea would have on a single inline row (pill content minus the
    // icon buttons and gaps). Computed from layout-independent sizes — the pill is
    // always full width and the icons are fixed-size — so it does NOT depend on the
    // current `multiline` state. That's what stops the 1↔2 line flip-flop.
    function inlineColWidth():number {
        const pill = inputEle.parentElement
        if(!pill) return 0
        const cs = getComputedStyle(pill)
        const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
        const gap = parseFloat(cs.columnGap || cs.gap || '0') || 0
        let used = 0, others = 0
        for(const c of Array.from(pill.children) as HTMLElement[]){
            if(c === inputEle) continue
            used += c.offsetWidth
            others++
        }
        return pill.clientWidth - padX - used - gap * others
    }

    function updateInputSize() {
        if(inputEle){
            const col = inlineColWidth()
            const ref = col > 0 ? col + "px" : ""
            // Gemini-style hysteresis: once the text grows past one line it stays
            // multiline until the input is fully cleared. Reflow is therefore a
            // one-way latch (cleared only on empty), so the layout toggle can never
            // feed back into the width measurement and flip-flop 1↔2 lines.
            if(messageInput === ''){
                multiline = false
            } else if(!multiline && measureHeightAt(ref) > 50){
                multiline = true
            }
            // Height for the width that will actually be shown.
            const sh = measureHeightAt(multiline ? "100%" : ref)
            // Cap the composer at ~60% of the viewport; beyond that it scrolls.
            const maxH = Math.round(window.innerHeight * 0.6)
            inputHeight = Math.min(sh, maxH) + "px"
            inputEle.style.height = inputHeight
            inputOverflow = sh > maxH
        }
    }

    $effect.pre(() => {
        updateInputSizeAll()
    });

    async function updateInputTransateMessage(reverse: boolean) {
        // The menu toggle is hidden while Translator Language is Disabled (''),
        // so a stale useAutoTranslateInput must not keep translating.
        if(!DBState.db.useAutoTranslateInput || DBState.db.translator === ''){
            return
        }
        if(isExpTranslator()){
            if(!reverse){
                messageInputTranslate = ''
                return
            }
            if(messageInputTranslate === '') {
                messageInput = ''
                return
            }
            const lastMessageInputTranslate = messageInputTranslate
            await sleep(1500)
            if(lastMessageInputTranslate === messageInputTranslate){
                translate(reverse ? messageInputTranslate : messageInput, reverse).then((translatedMessage) => {
                    if(translatedMessage){
                        if(reverse)
                            messageInput = translatedMessage
                        else
                            messageInputTranslate = translatedMessage
                    }
                })
            }
            return

        }
        if(reverse && messageInputTranslate === '') {
            messageInput = ''
            return
        }
        if(!reverse && messageInput === '') {
            messageInputTranslate = ''
            return
        }
        translate(reverse ? messageInputTranslate : messageInput, reverse).then((translatedMessage) => {
            if(translatedMessage){
                if(reverse)
                    messageInput = translatedMessage
                else
                    messageInputTranslate = translatedMessage
            }
        })
    }

    async function screenShot(){
        try {
            const html2canvas = await import('html-to-image');
            const chats = document.querySelectorAll('.default-chat-screen .risu-chat')
            alertWait("Taking screenShot...")
            let canvases:HTMLCanvasElement[] = []

            for(const chat of chats){
                const cnv = await html2canvas.toCanvas(chat as HTMLElement)
                alertWait("Taking screenShot... "+canvases.length+"/"+chats.length)
                canvases.push(cnv)
            }

            canvases.reverse()

            alertWait("Merging images...")

            let mergedCanvas = document.createElement('canvas');
            mergedCanvas.width = 0;
            mergedCanvas.height = 0;
            let mergedCtx = mergedCanvas.getContext('2d');

            let totalHeight = 0;
            let maxWidth = 0;
            for(let i = 0; i < canvases.length; i++) {
                let canvas = canvases[i];
                totalHeight += canvas.height;
                maxWidth = Math.max(maxWidth, canvas.width);

                mergedCanvas.width = maxWidth;
                mergedCanvas.height = totalHeight;
            }

            mergedCtx.fillStyle = 'var(--risu-theme-bgcolor)'
            mergedCtx.fillRect(0, 0, maxWidth, totalHeight);
            let indh = 0
            for(let i = 0; i < canvases.length; i++) {
                let canvas = canvases[i];
                indh += canvas.height
                mergedCtx.drawImage(canvas, 0, indh - canvas.height);
                canvases[i].remove();
            }

            if(mergedCanvas){
                await downloadFile(`chat-page-${chatBounds.page + 1}-${v4()}.png`, Buffer.from(mergedCanvas.toDataURL('png').split(',').at(-1), 'base64'))
                mergedCanvas.remove();
            }
            notifySuccess(language.screenshotSaved)
        } catch (error) {
            console.error(error)
            notifyError("Error while taking screenshot")
        }
    }

    
</script>



<div class="w-full h-full relative flex overflow-hidden" data-chat-wiki-workspace style={customStyle}>
    <!-- Layout containment makes the pane the containing block for position:fixed, so bot FABs
         and panels follow the pane edge (like the scroll navigator) instead of sliding under side panels. -->
    <main class="relative z-0 h-full min-w-0 flex-1 [contain:layout]" data-chat-pane use:trackNavigatorViewport>
    <!-- Inside the chat pane's z-0 stacking context so bot UI (FAB panels) can cover it. -->
    <SideBarArrow />

    {#if DBState.db.nodeOnlyScrollButtonType !== 'off' && currentChat.length > 0}
        <div
            data-chat-scroll-navigator
            class="absolute right-3 z-40 flex w-8 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-darkborderc border-opacity-30 bg-bgcolor/90 shadow-lg backdrop-blur-sm transition-opacity duration-300"
            style:top={`clamp(5rem, calc(${scrollNavCenter}px + ${DBState.db.chatScrollNavigatorOffset ?? 0}px), calc(100% - 5rem))`}
            class:opacity-0={!DBState.db.pinChatScrollNavigator && !showScrollNav && !scrollNavFocused}
            class:pointer-events-none={!DBState.db.pinChatScrollNavigator && !showScrollNav && !scrollNavFocused}
            onfocusin={holdScrollNav}
            onfocusout={releaseScrollNav}
        >
            {#if DBState.db.nodeOnlyScrollButtonType === 'four'}
            <button
                data-chat-page-top
                type="button"
                class="h-9 w-full text-textcolor2 hover:text-textcolor hover:bg-darkbg/50 flex items-center justify-center transition-colors"
                title={language.chatPageTop}
                aria-label={language.chatPageTop}
                onclick={() => { bumpScrollNav(); scrollToPageStart() }}
            >
                <ChevronsUpIcon size={18} />
            </button>
            <div class="border-t border-darkborderc border-opacity-30"></div>
            {/if}
            <button
                data-chat-message-previous
                type="button"
                class="h-9 w-full text-textcolor2 hover:text-textcolor hover:bg-darkbg/50 flex items-center justify-center transition-colors"
                title={language.chatMessagePrevious}
                aria-label={language.chatMessagePrevious}
                onclick={() => { bumpScrollNav(); navigateMessage('prev') }}
            >
                <ChevronUpIcon size={18} />
            </button>
            <div class="border-t border-darkborderc border-opacity-30"></div>
            <button
                data-chat-message-next
                type="button"
                class="h-9 w-full text-textcolor2 hover:text-textcolor hover:bg-darkbg/50 flex items-center justify-center transition-colors"
                title={language.chatMessageNext}
                aria-label={language.chatMessageNext}
                onclick={() => { bumpScrollNav(); navigateMessage('next') }}
            >
                <ChevronDownIcon size={18} />
            </button>
            {#if DBState.db.nodeOnlyScrollButtonType === 'four'}
            <div class="border-t border-darkborderc border-opacity-30"></div>
            <button
                data-chat-page-bottom
                type="button"
                class="h-9 w-full text-textcolor2 hover:text-textcolor hover:bg-darkbg/50 flex items-center justify-center transition-colors"
                title={language.chatPageBottom}
                aria-label={language.chatPageBottom}
                onclick={() => { bumpScrollNav(); scrollToLoadedBottom() }}
            >
                <ChevronsDownIcon size={18} />
            </button>
            {/if}
        </div>
    {/if}

    {#if showNewMessageButton}
        {#if (DBState.db.newMessageButtonStyle === 'bottom-center' || !DBState.db.newMessageButtonStyle)}
            <button class="absolute bottom-16 left-1/2 -translate-x-1/2 bg-primary text-accenttext px-4 py-2 rounded-full shadow-lg z-50 flex items-center gap-2 hover:bg-primary/90 transition-colors" onclick={scrollToBottom}>
                <ArrowDown size={16} />
                <span>{language.newMessage}</span>
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'bottom-right'}
            <button class="absolute bottom-20 right-4 bg-primary text-accenttext px-4 py-2 rounded-full shadow-lg z-50 flex items-center gap-2 hover:bg-primary/90 transition-colors" onclick={scrollToBottom}>
                <ArrowDown size={16} />
                <span>{language.newMessage}</span>
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'bottom-left'}
            <button class="absolute bottom-20 left-4 bg-primary text-accenttext px-4 py-2 rounded-full shadow-lg z-50 flex items-center gap-2 hover:bg-primary/90 transition-colors" onclick={scrollToBottom}>
                <ArrowDown size={16} />
                <span>{language.newMessage}</span>
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'floating-circle'}
            <button class="absolute bottom-36 right-4 bg-primary text-accenttext w-12 h-12 rounded-full shadow-lg z-50 flex items-center justify-center hover:bg-primary/90 transition-colors" onclick={scrollToBottom} title="4. 원형 (우하단)">
                <ArrowDown size={20} />
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'right-center'}
            <button class="absolute top-1/2 right-2 -translate-y-1/2 bg-primary text-accenttext px-2 py-3 rounded-l-lg shadow-lg z-50 flex flex-col items-center gap-1 hover:bg-primary/90 transition-colors" onclick={scrollToBottom}>
                <ArrowDown size={14} />
                <span class="text-xs writing-mode-vertical">{language.newMessage}</span>
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'top-bar'}
            <button class="absolute top-2 left-1/2 -translate-x-1/2 bg-primary text-accenttext px-6 py-1.5 rounded-full shadow-lg z-50 flex items-center gap-2 hover:bg-primary/90 transition-colors text-sm" onclick={scrollToBottom}>
                <ArrowDown size={14} />
                <span>{language.newMessage}</span>
            </button>
        {/if}
    {/if}
    {#if isScrollingToMessage}
        <div class="absolute inset-0 z-50 flex items-center justify-center bg-overlay/50 text-media-text text-xl font-bold backdrop-blur-sm">
            Loading...
        </div>
    {/if}
    {#if $selectedCharID < 0}
        {#if $PlaygroundStore === 0}
            <MainMenu />
        {:else}
            {#await loadPlaygroundMenu() then PlaygroundMenu}
                <PlaygroundMenu />
            {/await}
        {/if}
    {:else if $chatDeselected}
        <div class="h-full w-full flex items-center justify-center text-textcolor2">
            <span>{language.selectChatToView}</span>
        </div>
    {:else}
        {#snippet composerCluster()}
            <div
                    data-skin-part="composer"
                    class="{DBState.db.fixedChatTextarea ? 'sticky pt-2 pb-2 right-0 bottom-0 bg-bgcolor' : 'mt-2 mb-2'} w-full"
                    style="{DBState.db.fixedChatTextarea ? 'z-index:29;' : ''}"
            >
              <div class="mx-auto w-full {composerWidthClass} px-2">
                {#if showSaveLoadToolbar}
                    <div data-composer-save-toolbar>
                        <RisuBardSaveLoadShortcuts
                            saving={savingSlot}
                            onSave={onSaveChat}
                            onLoad={onOpenChatLoad}
                            {onQuickSave}
                            {onQuickLoad}
                            {storyTreeEnabled}
                            {quickCheckpointOpen}
                            {activeNodeLabel}
                            {onCloseQuickCheckpoint}
                            onOpenStoryTree={onOpenChatLoad}
                            {onSubmitQuickCheckpoint}
                            bind:page={pageJumpInput}
                            bind:turn={turnJumpInput}
                            pageCount={chatBounds.pageCount}
                            currentPage={chatBounds.page + 1}
                            turnCount={chatTurnNavigation.turnCount}
                            onJumpPage={jumpToPage}
                            onJumpTurn={jumpToTurn}
                            onPreviousPage={() => selectChatPage(chatBounds.page - 1)}
                            onNextPage={() => selectChatPage(chatBounds.page + 1, chatBounds.page + 1 >= chatBounds.pageCount - 1)}
                            onFindReplace={() => findReplaceOpen = true}
                            findReplaceDisabled={!currentChatReady || !currentChatSlot?.id}
                        />
                    </div>
                {/if}
                {#if rebootNotice}
                    <div class="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border border-warning/60 bg-warning/10 px-3 py-2 text-sm text-textcolor" role="status" data-risubard-wiki-reboot-notice>
                        <span class="min-w-0 flex-1 basis-56 wrap-break-word">{rebootNotice.message}</span>
                        {#if rebootNotice.stopped}
                            <div class="flex shrink-0 items-center gap-1.5">
                                <button type="button" data-risubard-wiki-reboot-notice-resume disabled={rebootNoticeBusy} onclick={resumeRebootFromNotice}
                                        class="rounded-full bg-warning px-3 py-1 text-xs font-bold text-on-warning transition-colors hover:bg-warning/85 disabled:opacity-45">
                                    {language.risuBardWikiRebootResume}
                                </button>
                            </div>
                        {/if}
                    </div>
                {/if}
                <!-- "plugin-compat-items-stretch" is a compat hook (not a Tailwind class):
                     plugins that locate the composer via div[class*="items-stretch"] (e.g. gemini-cache-keeper)
                     relied on the pre-redesign container class. Keep it so they can still find/anchor their UI,
                     and it scopes the timer re-flow rules in <style> below. -->
                <div
                    role="region"
                    aria-label="Message composer"
                    data-skin-part="composer-field"
                    class="flex flex-wrap items-center gap-1 rounded-3xl border border-darkborderc bg-bgcolor px-2 py-1.5 transition-colors focus-within:border-textcolor plugin-compat-items-stretch {chatFileDragDepth > 0 ? chatFileDropOutlineClass : ''}"
                    ondragenter={handleChatFileDragEnter}
                    ondragover={handleChatFileDragOver}
                    ondragleave={handleChatFileDragLeave}
                    ondrop={handleChatFileDrop}
                >
                {#if DBState.db.characters[$selectedCharID]?.chaId !== '§playground'}
                    <ShDropdownMenu bind:open={openMenu}>
                        <ShDropdownMenuTrigger>
                            {#snippet child({ props })}
                                <button {...props}
                                        aria-label="menu"
                                        class="shrink-0 flex justify-center items-center w-9 h-9 rounded-full text-textcolor hover:bg-primary/20 transition-colors">
                                    <MenuIcon size={20} />
                                </button>
                            {/snippet}
                        </ShDropdownMenuTrigger>
                        <ShDropdownMenuContent side="top" align="start" class="min-w-48 max-h-[70vh] overflow-y-auto">
                            {#if DBState.db.characters[$selectedCharID].ttsMode === 'webspeech' || DBState.db.characters[$selectedCharID].ttsMode === 'elevenlab'}
                                <ShDropdownMenuItem onSelect={() => stopTTS()}>
                                    <MicOffIcon /><span>{language.ttsStop}</span>
                                </ShDropdownMenuItem>
                            {/if}
                            <ShDropdownMenuItem
                                disabled={(DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message.length < 2) || (DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message[DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message.length - 1].role !== 'char')}
                                onSelect={() => sendContinue()}>
                                <StepForwardIcon /><span>{language.continueResponse}</span>
                            </ShDropdownMenuItem>
                            <ShDropdownMenuItem data-composer-save-chat disabled={savingSlot} onSelect={() => void onSaveChat()}>
                                <SolarAssetIcon src={feedIcon} name="feed-bold" size={18} />
                                <span>{language.saveChatFileAction}</span>
                            </ShDropdownMenuItem>
                            <ShDropdownMenuItem data-composer-load-chat onSelect={onOpenChatLoad}>
                                <SolarAssetIcon src={loadIcon} name="undo-left-square-bold" size={18} />
                                <span>{language.loadChatFileAction}</span>
                            </ShDropdownMenuItem>
                            {#if DBState.db.showMenuChatList}
                                <ShDropdownMenuItem onSelect={() => { openChatList = true }}>
                                    <DatabaseIcon /><span>{language.chatList}</span>
                                </ShDropdownMenuItem>
                            {/if}
                            <ShDropdownMenuItem data-open-arca-chat-log disabled={!currentChatReady}
                                onSelect={() => { arcaChatLogOpen = true }}>
                                <FileTextIcon /><span>{language.arcaChatLog.menu}</span>
                            </ShDropdownMenuItem>
                            {#each additionalChatMenu as menu}
                                <ShDropdownMenuItem onSelect={() => { menu.callback() }}>
                                    <PluginDefinedIcon ico={menu} /><span>{menu.name}</span>
                                </ShDropdownMenuItem>
                            {/each}
                            {#if DBState.db.showMenuHypaMemoryModal && DBState.db.hypaV3}
                                <ShDropdownMenuItem onSelect={() => { $hypaV3ModalOpen = true }}>
                                    <BrainIcon /><span>{language.hypaMemoryV3Modal}</span>
                                </ShDropdownMenuItem>
                            {/if}
                            <ShDropdownMenuItem onSelect={() => { memoryWikiOpen = true }}>
                                <BookOpenIcon /><span>{language.risuBardMemoryWiki}</span>
                            </ShDropdownMenuItem>
                            {#if DBState.db.translator !== ''}
                                <ShDropdownMenuItem class={DBState.db.useAutoTranslateInput ? 'text-success' : ''} onSelect={() => { DBState.db.useAutoTranslateInput = !DBState.db.useAutoTranslateInput }}>
                                    <GlobeIcon /><span>{language.autoTranslateInput}</span>
                                </ShDropdownMenuItem>
                            {/if}
                            <ShDropdownMenuItem onSelect={() => { screenShot() }}>
                                <CameraIcon /><span>{language.screenshot}</span>
                            </ShDropdownMenuItem>
                            <ShDropdownMenuItem onSelect={async () => {
                                await appendPostFileResults(await postChatFile(messageInput))
                            }}>
                                <ImagePlusIcon /><span>{language.postFile}</span>
                            </ShDropdownMenuItem>
                            <ShDropdownMenuItem data-composer-insert-image disabled={choosingImage || !currentChatReady || !!currentChatSlot?.isStreaming || wikiRebootBlocksGeneration}
                                onSelect={() => void insertExternalImage()}>
                                <ImagePlusIcon /><span>{choosingImage ? '이미지를 여는 중...' : '이미지 삽입'}</span>
                            </ShDropdownMenuItem>
                            <ShDropdownMenuItem class={DBState.db.useAutoSuggestions ? 'text-success' : ''} onSelect={() => { DBState.db.useAutoSuggestions = !DBState.db.useAutoSuggestions }}>
                                <ReplyIcon /><span>{language.autoSuggest}</span>
                            </ShDropdownMenuItem>
                            <ShDropdownMenuItem onSelect={() => {
                                openModuleList = true
                            }}>
                                <PackageIcon /><span>{language.modules}</span>
                            </ShDropdownMenuItem>
                            {#if getActiveOnboarding(currentCharacter)}
                                <ShDropdownMenuItem data-composer-onboarding onSelect={() => {
                                    onboardingModalStore.open = true
                                }}>
                                    <CompassIcon /><span>{language.onboarding}</span>
                                </ShDropdownMenuItem>
                            {/if}
                            {#if DBState.db.sideMenuRerollButton}
                                <ShDropdownMenuItem onSelect={() => { reroll() }}>
                                    <RefreshCcwIcon /><span>{language.reroll}</span>
                                </ShDropdownMenuItem>
                            {/if}
                            <ShDropdownMenuItem onSelect={() => { quickMenu() }}>
                                <ZapIcon /><span>{language.hotkeyDesc.quickMenu}</span>
                            </ShDropdownMenuItem>
                        </ShDropdownMenuContent>
                    </ShDropdownMenu>
                {:else}
                    <button type="button" aria-label={language.add} onclick={() => {
                        DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message.push({
                            role: 'char',
                            data: ''
                        })
                        DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage] = DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage]
                    }}
                         class="shrink-0 flex justify-center items-center w-9 h-9 rounded-full text-textcolor hover:bg-primary/20 transition-colors cursor-pointer"
                    >
                        <Plus size={20} />
                    </button>
                {/if}

                {#if DBState.db.useChatSticker}
                    <button type="button" aria-label={language.useChatSticker} onclick={()=>{toggleStickers = !toggleStickers}}
                         class={"shrink-0 flex justify-center items-center w-9 h-9 rounded-full hover:bg-primary/20 transition-colors cursor-pointer "+(toggleStickers ? 'text-success':'text-textcolor')}>
                        <Laugh size={20}/>
                    </button>
                {/if}

                <textarea class="text-input-area outline-hidden text-textcolor px-2 py-1.5 min-w-0 bg-transparent input-text text-base resize-none overflow-x-hidden max-w-full"
                          class:flex-1={!multiline}
                          class:basis-full={multiline}
                          class:order-first={multiline}
                          class:overflow-y-auto={inputOverflow}
                          class:overflow-y-hidden={!inputOverflow}
                          placeholder={willResend ? language.resendLastMessage : language.enterMessageToPersona(activePersonaName)}
                          bind:value={messageInput}
                          bind:this={inputEle}
                          readonly={inputAssistBusy}
                          aria-busy={inputAssistBusy}
                          onkeydown={(e) => {
                        if(e.key === "Escape" && inputAssistBusy){
                            e.preventDefault()
                            cancelInputAssist()
                            return
                        }
                        if(e.key.toLocaleLowerCase() === "z" && (e.ctrlKey || e.metaKey) && !e.shiftKey
                            && inputAssistOriginal !== null && messageInput === inputAssistResult){
                            e.preventDefault()
                            undoInputAssist()
                            return
                        }
                        if(e.key.toLocaleLowerCase() === "enter" && !e.isComposing){
                            if(shouldSendOnEnter(e)){
                                send()
                                e.preventDefault()
                            }
                        }
                        if(e.key.toLocaleLowerCase() === "m" && (e.ctrlKey)){
                            reroll()
                            e.preventDefault()
                        }
                    }}
                          onpaste={(e) => {
                        const items = e.clipboardData?.items
                        if(!items){
                            return
                        }
                        let canceled = false

                        for(const item of items){
                            if(item.kind === 'file' && item.type.startsWith('image')){
                                if(!canceled){
                                    e.preventDefault()
                                    canceled = true
                                }
                                const file = item.getAsFile()
                                if(file){
                                    const reader = new FileReader()
                                    reader.onload = async (e) => {
                                        const buf = e.target?.result as ArrayBuffer
                                        const uint8 = new Uint8Array(buf)
                                        await appendPostFileResults(await postChatFile({
                                            name: file.name,
                                            data: uint8
                                        }))
                                    }
                                    reader.readAsArrayBuffer(file)
                                }
                            }
                        }
                    }}
                          oninput={()=>{updateInputSizeAll();updateInputTransateMessage(false)}}
                          onblur={persistDraftNow}
                          style:height={inputHeight}
                ></textarea>

                <button
                        onclick={() => composerFullscreen = true}
                        aria-label={language.chatInputExpandTitle}
                        class="composer-expand-btn order-1 shrink-0 flex justify-center items-center w-9 h-9 rounded-full text-textcolor hover:bg-primary/20 transition-colors"
                        class:ml-auto={multiline}
                >
                    <Maximize2 size={18} />
                </button>

                {#if inputAssistOriginal !== null && !inputAssistBusy}
                    <button
                            type="button"
                            data-input-assistant-undo
                            onclick={undoInputAssist}
                            aria-label={language.risuBardInputAssistant.undo}
                            title={language.risuBardInputAssistant.undo}
                            class="order-2 shrink-0 flex justify-center items-center w-9 h-9 rounded-full text-textcolor hover:bg-primary/20 transition-colors"
                    >
                        <Undo2Icon size={18} />
                    </button>
                {/if}
                {#if inputAssistEnabled && currentCharacter && currentChatSlot}
                    <button
                            type="button"
                            data-input-assistant
                            onclick={runInputAssist}
                            disabled={!inputAssistBusy && inputAssistBlocked}
                            aria-busy={inputAssistBusy}
                            aria-label={inputAssistBusy ? language.risuBardInputAssistant.busy : language.risuBardInputAssistant.button}
                            title={inputAssistBusy ? language.risuBardInputAssistant.busy : language.risuBardInputAssistant.button}
                            class="order-2 shrink-0 flex justify-center items-center w-9 h-9 rounded-full bg-primary text-accenttext hover:bg-primary/80 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                        {#if inputAssistBusy}
                            <LoaderCircleIcon size={18} class="animate-spin" />
                            <span class="sr-only" role="status">{language.risuBardInputAssistant.busy}</span>
                        {:else}
                            <WandSparklesIcon size={18} />
                        {/if}
                    </button>
                {/if}

                {#if currentChatGenerating || (sendingChat && sendingChatKey === currentChatGenKey())}
                    <button
                            aria-label={language.cancel}
                            title={currentChatGenerating ? language.cancel : language.chatSendPreparing}
                            class="order-2 shrink-0 flex justify-center items-center w-9 h-9 rounded-full text-textcolor hover:bg-primary/20 transition-colors" onclick={abortChat}
                    >
                        <div class="loadmove chat-process-stage-{$chatProcessStage}"></div>
                        <span class="sr-only" role="status">{currentChatGenerating ? language.loading : language.chatSendPreparing}</span>
                    </button>
                {:else if preparingInput || sendingChat || $doingChat}
                    <button
                            disabled
                            aria-busy="true"
                            aria-label={preparingInput ? language.chatSendPreparing : language.chatSendBusy}
                            title={preparingInput ? language.chatSendPreparing : language.chatSendBusy}
                            class="order-2 shrink-0 flex justify-center items-center w-9 h-9 rounded-full text-textcolor"
                    >
                        <div class="loadmove chat-process-stage-0"></div>
                        <span class="sr-only" role="status">{preparingInput ? language.chatSendPreparing : language.chatSendBusy}</span>
                    </button>
                {:else}
                    <button
                            onclick={send}
                            disabled={wikiRebootBlocksGeneration || inputAssistBusy}
                            title={wikiRebootBlocksGeneration
                                ? language.risuBardWikiRebootChatLocked
                                : inputAssistBusy ? language.risuBardInputAssistant.sendBlocked : undefined}
                            aria-label={willResend ? language.reroll : language.send}
                            class="order-2 shrink-0 flex justify-center items-center w-9 h-9 rounded-full bg-primary text-accenttext hover:bg-primary/80 transition-colors button-icon-send disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                        {#if willResend}
                            <RefreshCcwIcon size={18} />
                        {:else}
                            <Send size={18} />
                        {/if}
                    </button>
                {/if}

                {#if currentCharacter?.chaId !== '§playground' && currentCharacter?.chaId && currentChatSlot?.id}
                    <div class="relative order-3 shrink-0 flex items-center h-9" data-risubard-wiki-controls>
                        {#if composerRebootPause}
                            <button
                                    type="button"
                                    data-risubard-wiki-reboot-pause
                                    onclick={pauseRebootFromComposer}
                                    disabled={rebootNoticeBusy || composerRebootPause === 'stop-requested'}
                                    aria-label={composerRebootPause === 'stop-requested' ? language.risuBardWikiRebootStopping : language.risuBardWikiRebootStop}
                                    title={composerRebootPause === 'stop-requested' ? language.risuBardWikiRebootStopping : language.risuBardWikiRebootStop}
                                    class="mr-1 shrink-0 flex justify-center items-center w-9 h-9 rounded-full bg-danger text-on-danger shadow-sm transition-colors hover:bg-danger/85 active:bg-danger/75 disabled:opacity-60"
                            >
                                <PauseIcon size={14} fill="currentColor" strokeWidth={0} />
                            </button>
                        {:else if $isWikiGenerating}
                            <button
                                    type="button"
                                    data-risubard-wiki-cancel
                                    onclick={cancelWikiGeneration}
                                    aria-label={language.risuBardWikiCancel}
                                    title={language.risuBardWikiCancel}
                                    class="mr-1 shrink-0 flex justify-center items-center w-9 h-9 rounded-full bg-danger text-on-danger shadow-sm transition-colors hover:bg-danger/85 active:bg-danger/75"
                            >
                                <SquareIcon size={14} fill="currentColor" strokeWidth={0} />
                            </button>
                        {/if}
                        <button
                                type="button"
                                data-risubard-wiki-button
                                onclick={() => memoryWikiOpen = !memoryWikiOpen}
                                aria-expanded={memoryWikiOpen}
                                aria-label={wikiBacklog.count > 0 ? `${language.risuBardMemoryOpenManual} - ${language.risuBardWikiPendingTooltip}` : language.risuBardMemoryOpenManual}
                                title={wikiBacklog.count > 0 ? `${language.risuBardMemoryOpenManual} (${language.risuBardWikiPendingTooltip})` : language.risuBardMemoryOpenManual}
                                style="left: 5px"
                                class="relative z-10 shrink-0 flex justify-center items-center w-9 h-9 rounded-full bg-warning text-on-warning shadow-sm hover:bg-warning/85 active:bg-warning/75 transition-colors"
                                class:wiki-generating={$isWikiGenerating}
                        >
                            <BookOpenIcon size={18} strokeWidth={2.2} />
                            {#if wikiBacklog.count > 0}
                                <span
                                    data-risubard-wiki-pending-badge
                                    aria-hidden="true"
                                    class="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-bgcolor bg-danger shadow-sm"
                                ></span>
                            {/if}
                        </button>
                        <button
                                type="button"
                                role="switch"
                                data-risubard-auto-wiki
                                aria-checked={DBState.db.risuBardAutoWikiEnabled !== false}
                                aria-label={language.risuBardAutoWiki}
                                title={DBState.db.risuBardAutoWikiEnabled !== false
                                    ? language.risuBardAutoWikiOn
                                    : language.risuBardAutoWikiOff}
                                onclick={() => {
                                    DBState.db.risuBardAutoWikiEnabled =
                                        DBState.db.risuBardAutoWikiEnabled === false
                                }}
                                class={`-ml-1 flex h-7 items-center gap-1 rounded-r-full border py-0.5 pl-2.5 pr-1.5 text-[9px] font-bold uppercase tracking-wider transition-colors ${
                                    DBState.db.risuBardAutoWikiEnabled !== false
                                        ? 'border-warning bg-warning/20 text-warning'
                                        : 'border-darkborderc bg-darkbg text-textcolor2'
                                }`}
                        >
                            <span>auto</span>
                            <span
                                    aria-hidden="true"
                                    class="flex h-4 w-4 items-center justify-center rounded-full border transition-colors"
                                    class:border-warning={DBState.db.risuBardAutoWikiEnabled !== false}
                                    class:bg-warning={DBState.db.risuBardAutoWikiEnabled !== false}
                                    class:shadow-sm={DBState.db.risuBardAutoWikiEnabled !== false}
                                    class:border-darkborderc={DBState.db.risuBardAutoWikiEnabled === false}
                                    class:bg-bgcolor={DBState.db.risuBardAutoWikiEnabled === false}
                            >
                                <span class="h-1.5 w-1.5 rounded-full bg-on-warning/90"></span>
                            </span>
                        </button>
                    </div>
                {/if}
                </div>
              </div>
            </div>
            {#if DBState.db.useAutoTranslateInput && DBState.db.translator !== '' && DBState.db.characters[$selectedCharID]?.chaId !== '§playground'}
                <div class="flex items-center mt-2 mb-2">
                    <label for='messageInputTranslate' class="text-textcolor ml-4">
                        <LanguagesIcon />
                    </label>
                    <textarea id = 'messageInputTranslate' class="text-textcolor rounded-md p-2 min-w-0 bg-transparent input-text text-xl grow ml-4 mr-2 border-darkbutton resize-none focus:bg-selected overflow-y-hidden overflow-x-hidden max-w-full"
                              bind:value={messageInputTranslate}
                              bind:this={inputTranslateEle}
                              onkeydown={(e) => {
                            if(e.key.toLocaleLowerCase() === "enter" && !e.isComposing){
                                if(shouldSendOnEnter(e)){
                                    send()
                                    e.preventDefault()
                                }
                            }
                            if(e.key.toLocaleLowerCase() === "m" && (e.ctrlKey)){
                                reroll()
                                e.preventDefault()
                            }
                        }}
                              oninput={()=>{updateInputSizeAll();updateInputTransateMessage(true)}}
                              placeholder={language.enterMessageForTranslateToEnglish}
                              style:height={inputTranslateHeight}
                    ></textarea>
                </div>
            {/if}

            {#if fileInput.length > 0}
                <div
                    role="region"
                    aria-label="Attached files"
                    class="flex items-center ml-4 flex-wrap p-2 m-2 border-darkborderc border rounded-md {chatFileDragDepth > 0 ? chatFileDropOutlineClass : ''}"
                    ondragenter={handleChatFileDragEnter}
                    ondragover={handleChatFileDragOver}
                    ondragleave={handleChatFileDragLeave}
                    ondrop={handleChatFileDrop}
                >
                    {#each fileInput as file, i}
                        {#await getInlayAsset(file) then inlayAsset}
                            <div class="relative">
                                {#if inlayAsset.type === 'image'}
                                    <img src={inlayAsset.data} alt="Inlay" class="max-w-48 max-h-48 border border-darkborderc">
                                {:else if inlayAsset.type === 'video'}
                                    <video controls class="max-w-48 max-h-48 border border-darkborderc">
                                        <source src={inlayAsset.data} type="video/mp4" />
                                        <track kind="captions" />
                                        Your browser does not support the video tag.
                                    </video>
                                {:else if inlayAsset.type === 'audio'}
                                    <audio controls class="max-w-48 max-h-24 border border-darkborderc">
                                        <source src={inlayAsset.data} type="audio/mpeg" />
                                        Your browser does not support the audio tag.
                                    </audio>
                                {:else}
                                    <div class="max-w-24 max-h-24">{file}</div>
                                {/if}
                                <button class="absolute -right-1 -top-1 p-1 bg-darkbg text-textcolor rounded-md transition-colors hover:text-draculared focus:text-draculared" onclick={() => {
                                    fileInput.splice(i, 1)
                                    updateInputSizeAll()
                                }}>
                                    <XIcon size={18} />
                                </button>
                            </div>
                        {/await}
                    {/each}
                </div>

            {/if}

            {#if toggleStickers}
                <div class="ml-4 flex flex-wrap">
                    <AssetInput currentCharacter={currentCharacter} onSelect={(additionalAsset)=>{
                        let fileType = 'img'
                        if(additionalAsset.length > 2 && additionalAsset[2]) {
                            const fileExtension = additionalAsset[2]
                            if(fileExtension === 'mp4' || fileExtension === 'webm')
                                fileType = 'video'
                            else if(fileExtension === 'mp3' || fileExtension === 'wav')
                                fileType = 'audio'
                        }
                        messageInput += `<span class='notranslate' translate='no'>{{${fileType}::${additionalAsset[0]}}}</span> *${additionalAsset[0]} added*`
                        updateInputSizeAll()
                    }}/>
                </div>
            {/if}

            {#if DBState.db.useAutoSuggestions}
                <Suggestion messageInput={(msg)=>messageInput=(
                    (DBState.db.subModel === "textgen_webui" || DBState.db.subModel === "mancer" || DBState.db.subModel.startsWith('local_')) && DBState.db.autoSuggestClean
                    ? msg.replace(/ +\(.+?\) *$| - [^"'*]*?$/, '')
                    : msg
                )} {send}/>
            {/if}
        {/snippet}

        <!-- overscroll-y-contain: without it, repeated overscroll at the chat's end chains the
             gesture to the viewport; mobile Chrome then collapses its URL bar, the visual viewport
             resizes, and the sticky composer inside this col-reverse scroller gets misanchored
             (bar floats up with a gap below). PWA/standalone has no URL bar, hence unaffected. -->
        <div data-skin-part="chat-screen" class="h-full w-full flex flex-col-reverse overflow-y-auto overscroll-y-contain relative default-chat-screen"
            bind:this={chatScrollContainer}
            use:reverseAutoscroll
            data-custom-background={(DBState.db.customBackground?.length ?? 0) >= 2 ? '' : undefined}
            class:nodeonly-standard={DBState.db.theme === ''}
            class:no-chat-width-wide={DBState.db.theme === '' && DBState.db.nodeOnlyStandardChatWidth === 'wide'}
            class:no-chat-width-full={DBState.db.theme === '' && DBState.db.nodeOnlyStandardChatWidth === 'full'}
            onscroll={(e) => {
            if (DBState.db.nodeOnlyScrollButtonType !== 'off') {
                bumpScrollNav()
            }
            const chatTarget = e.target as HTMLElement;
            const chatsContainer = (DBState.db.fixedChatTextarea && chatTarget.children[1]) ? chatTarget.children[1] : chatTarget.children[0];
            const lastEl = chatsContainer?.firstElementChild;
            const isAtBottom = lastEl ? lastEl.getBoundingClientRect().top <= chatTarget.getBoundingClientRect().bottom + 100 : true;
            if(isAtBottom){
                showNewMessageButton = false;
            }
        }}>
            {@render composerCluster()}

            {#if chatPanelStore.length > 0}
                <div class="mx-4 my-2 flex flex-col gap-2">
                    {#each chatPanelStore as panel (panel.id)}
                        <section class={`rounded-md border border-darkborderc bg-darkbg/80 p-3 text-textcolor ${panel.className ?? ''}`} data-plugin-chat-panel={panel.id}>
                            {@html panel.html}
                        </section>
                    {/each}
                </div>
            {/if}

            {#if !currentChatReady}
                <div class="w-full flex justify-center text-textcolor2 italic mb-12">
                    {language.loadingChatData}
                </div>
            {:else}

            {#if chatFoldedStateMessageIndex.index !== -1}
                <button class="w-full flex justify-center max-w-full p-4">
                    <Button className="max-w-xl w-full" onclick={() => {
                        void selectChatPage(getLatestChatPage(currentChat.length, chatPageSize), true)
                    }}>
                        {language.loadMore}
                    </Button>
                </button>
            {/if}

            <!-- The composer toolbar carries the page controls when it is shown. -->
            {#if chatBounds.pageCount > 1 && !showSaveLoadToolbar}
                <nav
                    data-chat-pagination
                    class="mx-auto my-3 flex max-w-xl items-center justify-center gap-2 rounded-full border border-darkborderc bg-darkbg/90 px-3 py-2 text-sm text-textcolor shadow-sm"
                    aria-label={language.chatPageNavigation}
                >
                    <button
                        data-chat-page-previous
                        class="rounded-full px-3 py-1 transition-colors hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-40"
                        disabled={chatBounds.page === 0}
                        onclick={() => void selectChatPage(chatBounds.page - 1)}
                    >{language.chatPagePrevious}</button>
                    <span class="min-w-20 text-center tabular-nums">
                        {chatBounds.page + 1} / {chatBounds.pageCount}
                    </span>
                    <button
                        data-chat-page-next
                        class="rounded-full px-3 py-1 transition-colors hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-40"
                        disabled={chatBounds.page >= chatBounds.pageCount - 1}
                        onclick={() => void selectChatPage(chatBounds.page + 1, chatBounds.page + 1 >= chatBounds.pageCount - 1)}
                    >{language.chatPageNext}</button>
                    <button
                        data-chat-page-latest
                        class="rounded-full px-3 py-1 transition-colors hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-40"
                        disabled={chatBounds.page >= chatBounds.pageCount - 1}
                        onclick={() => void selectChatPage(chatBounds.pageCount - 1, true)}
                    >{language.chatPageLatest}</button>
                </nav>
            {/if}
            
            {#if isOnboardingPending(currentCharacter, currentCharacter?.chats?.[currentCharacter.chatPage])}
                <div class="mx-4 my-2 flex justify-center">
                    <button
                        type="button"
                        data-onboarding-banner
                        class="w-full max-w-xl flex items-center gap-3 px-4 py-3 rounded-lg border border-darkborderc bg-darkbg text-left text-textcolor hover:bg-selected transition-colors cursor-pointer shadow-sm"
                        onclick={() => { onboardingModalStore.open = true }}
                    >
                        <CompassIcon size={20} class="shrink-0 text-textcolor2" />
                        <span class="flex flex-col min-w-0 flex-1">
                            <span class="text-sm font-semibold">{language.onboardingAvailable}</span>
                            <span class="text-xs text-textcolor2">{language.onboardingAvailableDesc}</span>
                        </span>
                        <ChevronRightIcon size={18} class="shrink-0 text-textcolor2" />
                    </button>
                </div>
            {/if}

            <Chats
                bind:this={chatsInstance}
                messages={currentChat}
                pageStart={chatBounds.start}
                pageEnd={chatBounds.end}
                precomputedTurnNavigation={chatTurnNavigation}
                precomputedHiddenOocIndices={hiddenOocTurnIndices}
                onReroll={reroll}
                onNextSwipe={nextSwipe}
                onDeleteSwipe={deleteSwipe}
                onConfirmMemory={confirmCurrentNarrativeMessage}
                onReanalyzeMemory={reanalyzeNarrativeMessage}
                unReroll={unReroll}
                currentCharacter={currentCharacter}
                currentUsername={currentUsername}
                userIcon={userIcon}
                userIconPortrait={userIconPortrait}
                bind:hasNewUnreadMessage={showNewMessageButton}
            />

            <section class="w-full" data-chat-pinned-first-message>
                {#if chatBounds.page === 0 || !firstMessageCollapsed}
                    <div id="chat-pinned-first-message-content">
                        <Chat
                            character={createSimpleCharacter(DBState.db.characters[$selectedCharID])}
                            name={DBState.db.characters[$selectedCharID].name}
                            message={currentChatFmIndex === -1 ? DBState.db.characters[$selectedCharID].firstMessage :
                                DBState.db.characters[$selectedCharID].alternateGreetings[currentChatFmIndex]}
                            role='char'
                            img={getCharImage(DBState.db.characters[$selectedCharID].image, 'css')}
                            idx={-1}
                            altGreeting={DBState.db.characters[$selectedCharID].alternateGreetings.length > 0}
                            disabled={DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].firstMessageDisabled === true}
                            largePortrait={DBState.db.characters[$selectedCharID].largePortrait}
                            firstMessage={true}
                            onReroll={() => {
                                const cha = DBState.db.characters[$selectedCharID]
                                const chat = DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage]
                                if (chat._placeholder) return
                                const cur = Number.isFinite(chat.fmIndex as number) ? (chat.fmIndex as number) : -1
                                chat.fmIndex = (cur >= cha.alternateGreetings.length - 1) ? -1 : cur + 1
                                DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage] = chat
                            }}
                            unReroll={() => {
                                const cha = DBState.db.characters[$selectedCharID]
                                const chat = DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage]
                                if (chat._placeholder) return
                                const cur = Number.isFinite(chat.fmIndex as number) ? (chat.fmIndex as number) : -1
                                chat.fmIndex = (cur === -1) ? cha.alternateGreetings.length - 1 : cur - 1
                                DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage] = chat
                            }}
                            isLastMemory={false}
                            currentPage={(Number.isFinite(DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].fmIndex as number) ? (DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].fmIndex as number) : -1) + 2}
                            totalPages={DBState.db.characters[$selectedCharID].alternateGreetings.length + 1}
                        />
                    </div>
                {/if}
                {#if chatBounds.page > 0}
                    <div class="mx-auto flex w-full max-w-xl justify-end px-4 pt-3">
                        <button
                            type="button"
                            data-chat-first-message-toggle
                            aria-controls="chat-pinned-first-message-content"
                            aria-expanded={!firstMessageCollapsed}
                            class="flex items-center gap-1.5 rounded-full border border-darkborderc bg-darkbg/90 px-3 py-1.5 text-sm text-textcolor shadow-sm transition-colors hover:bg-primary/20"
                            onclick={() => firstMessageCollapsed = !firstMessageCollapsed}
                        >
                            {#if firstMessageCollapsed}
                                <ChevronDownIcon size={16} />
                                {language.chatFirstMessageExpand}
                            {:else}
                                <ChevronUpIcon size={16} />
                                {language.chatFirstMessageCollapse}
                            {/if}
                        </button>
                    </div>
                {/if}
            </section>

            {#if chatBounds.page === 0}
                {#if (aiLawApplies() && DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].message.length === 0)}
                    <div class="ml-auto mr-auto mt-4 text-textcolor2 italic max-w-2/3 wrap-break-word text-center">
                        {language.aiGenerationWarning}
                    </div>
                {/if}
                {#if !DBState.db.characters[$selectedCharID].removedQuotes && DBState.db.characters[$selectedCharID].creatorNotes.length >= 2}
                    <CreatorQuote quote={DBState.db.characters[$selectedCharID].creatorNotes} onRemove={() => {
                        const cha = DBState.db.characters[$selectedCharID]
                        cha.removedQuotes = true
                        DBState.db.characters[$selectedCharID] = cha
                    }} />
                {/if}
            {/if}

            {/if}

        </div>

    {/if}
        <PluginFloatingActionButtons
            buttons={additionalFloatingActionButtons}
            placements={DBState.db.pluginFabPlacements}
            onPlacementChange={setPluginFabPlacement}
        />
        {#if currentCharacter}
            {@const activeOnboarding = getActiveOnboarding(currentCharacter)}
            {#if activeOnboarding?.floatingButton}
                <div class="fixed top-4 right-4 flex flex-col items-end gap-3 z-40">
                    <OnboardingFloatingButton
                        char={currentCharacter}
                        onboarding={activeOnboarding}
                        onclick={() => { onboardingModalStore.open = true }}
                    />
                </div>
            {/if}
        {/if}
    </main>
    {#if currentCharacter?.chaId && currentChatSlot?.id}
        <BardPainterSelection characterId={currentCharacter.chaId} chatId={currentChatSlot.id} />
        {#key currentCharacter.chaId + currentChatSlot.id}
            <RisuBardChatFindReplaceDialog bind:open={findReplaceOpen} characterId={currentCharacter.chaId} chatId={currentChatSlot.id} blocked={!!currentChatSlot.isStreaming || !!currentChatSlot.risuBardWikiReboot} />
        {/key}
        <RisuBardMemoryWiki
            bind:open={memoryWikiOpen}
            characterId={currentCharacter.chaId}
            chatId={currentChatSlot.id}
            onForceWikiUpdate={forceCurrentNarrativeWikiUpdate}
            onBackfillMissingEvents={backfillMissingNarrativeEvents}
            onDismissMissingTurns={dismissMissingWikiTurns}
            onRetryWikiBacklog={retryNarrativeBacklog}
            onSkipWikiBacklogTurn={skipNarrativeBacklogTurn}
            rebootJob={currentChatSlot.risuBardWikiReboot}
            onStartWikiReboot={startCurrentWikiReboot}
            onStopWikiReboot={stopCurrentWikiReboot}
            onResumeWikiReboot={resumeCurrentWikiReboot}
            onCancelWikiReboot={cancelCurrentWikiReboot}
            onExecuteWikiCommand={executeCurrentNarrativeWikiCommand}
            onPreviewCanonCompression={previewCurrentCanonCompression}
            onApplyCanonCompression={applyCurrentCanonCompression}
            onPrepareStoryTimeBackfill={prepareCurrentStoryTimeBackfill}
            onRunStoryTimeBackfill={runCurrentStoryTimeBackfill}
            onNavigateStorySource={navigateStorySource}
            onNavigateOocMessage={scrollToMessage}
        />
        {#if currentChatReady}
            <ArcaChatLogDialog
                open={arcaChatLogOpen}
                onOpenChange={(next) => { arcaChatLogOpen = next }}
                character={currentCharacter}
                chat={currentChatSlot}
                {currentUsername}
                {userIcon}
            />
        {/if}
    {/if}
</div>

{#if composerFullscreen}
    <div class="fixed inset-0 z-50 bg-bgcolor flex flex-col p-4">
        <div class="mx-auto w-full max-w-3xl flex flex-col flex-1 min-h-0">
            <div class="flex items-center justify-between mb-2">
                <span class="text-textcolor text-sm">{language.chatInputExpandTitle}</span>
                <button onclick={exitFullscreen} aria-label="minimize"
                        class="shrink-0 flex justify-center items-center w-9 h-9 rounded-full text-textcolor hover:bg-primary/20 transition-colors">
                    <Minimize2 size={18} />
                </button>
            </div>
            <textarea
                    bind:value={messageInput}
                    bind:this={fullscreenEle}
                    onblur={persistDraftNow}
                    placeholder={language.enterMessageToPersona(activePersonaName)}
                    class="flex-1 min-h-0 w-full resize-none rounded-md border border-darkborderc bg-transparent p-3 text-textcolor text-base outline-hidden overflow-y-auto focus:border-textcolor transition-colors"
            ></textarea>
            <div class="flex justify-end mt-3">
                <button onclick={sendFullscreen} aria-label="send"
                        disabled={wikiRebootBlocksGeneration}
                        title={wikiRebootBlocksGeneration
                            ? language.risuBardWikiRebootChatLocked
                            : undefined}
                        class="flex items-center gap-1 px-4 h-10 rounded-full bg-primary text-accenttext hover:bg-primary/80 transition-colors disabled:opacity-45 disabled:cursor-not-allowed">
                    <Send size={18} />
                    <span>{language.send}</span>
                </button>
            </div>
        </div>
    </div>
{/if}

<style>

    :global(.wiki-generating svg) {
        animation: risubard-wiki-spin 1s linear infinite;
        transform-origin: center;
    }

    @keyframes risubard-wiki-spin {
        to { transform: rotate(360deg); }
    }

    .chat-process-stage-1{
        border-top: 0.4rem solid var(--color-info);
        border-left: 0.4rem solid var(--color-info);
    }

    .chat-process-stage-2{
        border-top: 0.4rem solid var(--color-danger);
        border-left: 0.4rem solid var(--color-danger);
    }

    .chat-process-stage-3{
        border-top: 0.4rem solid var(--color-success);
        border-left: 0.4rem solid var(--color-success);
    }

    .chat-process-stage-4{
        border-top: 0.4rem solid var(--color-secondary);
        border-left: 0.4rem solid var(--color-secondary);
    }


    @keyframes spin {

        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
    }

    /* gemini-cache-keeper compat: the plugin injects #gck-cache-timer into the composer
       (found via the .plugin-compat-items-stretch hook) and absolutely positions it over
       the send button — which now overlaps the expand button and floats at the composer's
       vertical center. Re-flow it as an in-line flex item: order:0 (default, appended last)
       places it just left of the expand button (order-1) and send button (order-2). */
    :global(.plugin-compat-items-stretch #gck-cache-timer) {
        position: relative !important;  /* stay a positioned ancestor so the popup still anchors to it */
        inset: auto !important;         /* clear the plugin's top/right offsets */
        transform: none !important;     /* clear translateY(-50%) */
        margin-left: auto;              /* right-align the trailing cluster when the composer wraps (multiline) */
    }
    /* when the timer is present it owns the auto margin, so drop the expand button's own
       ml-auto to avoid a double gap splitting the timer away from the buttons */
    :global(.plugin-compat-items-stretch:has(#gck-cache-timer) .composer-expand-btn) {
        margin-left: 0;
    }
</style>
