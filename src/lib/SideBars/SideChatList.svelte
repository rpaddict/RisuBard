<script lang="ts">
    import { onDestroy, untrack } from "svelte";
    import { v4 } from "uuid";
    import Sortable from 'sortablejs/modular/sortable.core.esm.js';
    import { DownloadIcon, FileDownIcon, HardDriveUploadIcon, MergeIcon, Share2Icon, PencilIcon, TrashIcon, SplitIcon, FolderPlusIcon, FolderIcon, FolderOpenIcon, PackageIcon, CopyIcon, PlusIcon, EllipsisIcon, XIcon, ListChecksIcon, UserRoundIcon, FolderInputIcon, FolderMinusIcon, ArrowUpIcon, ArrowDownIcon, ArrowLeftIcon, GripVerticalIcon, ChevronRightIcon, ChevronDownIcon, PaletteIcon, Maximize2Icon, LayoutGridIcon, ListIcon, SmileIcon, CheckIcon, ExternalLinkIcon } from "@lucide/svelte";

    import type { Chat, ChatFolder, character } from "src/ts/storage/database.svelte";
    import { newChatModelDefaults } from "src/ts/storage/database.svelte";
    import { ensureChatHydrated } from "src/ts/storage/chatStorage";
    import { DBState, SizeStore } from 'src/ts/stores.svelte';
    import { selectedCharID, chatDeselected } from "src/ts/stores.svelte";

    import CheckInput from "../UI/GUI/CheckInput.svelte";
    import { isSidebarSectionOpen, setSidebarSectionOpen } from "src/ts/gui/sidebarSectionState.svelte";
    import { characterAppSkinId, findAppSkin } from "src/ts/gui/appSkinRuntime";
    import ShButton from "../UI/GUI/ShButton.svelte";

    import { exportAllChats, exportChat, getCharImage, importChat } from "src/ts/characters";
    import { alertConfirm, alertError, alertInput, alertSelect, alertStore, notifySuccess } from "src/ts/alert";
    import { findCharacterbyId, sleep, sortableOptions } from "src/ts/util";

    import { openModuleListStore } from "src/ts/stores.svelte";
    import { language } from "src/lang";
    import Toggles from "./Toggles.svelte";
    import PersonaBind from "./PersonaBind.svelte";
    import PromptBind from "./PromptBind.svelte";
    import ModelBind from "./ModelBind.svelte";
    import { changeChatTo, createChatCopyName, requestImmediateSave, trackChatForSave } from "src/ts/globalApi.svelte";
    import { forageStorage } from "src/ts/globalApi.svelte";
    import { completeMemoryWikiFork, forkMemoryWiki } from "src/ts/risubard/memoryWikiFork";
    import { createNewChatDisplayName, createUniqueDisplayName } from 'src/ts/displayName';
    import { doingChat, isAnyGenerating } from "src/ts/process/generationState";
    import { isWikiGenerating } from "src/ts/risubard/wikiGenerationState";
    import ChatManagerDialog from "./ChatManagerDialog.svelte";
    import ChatMergeDialog from "./ChatMergeDialog.svelte";
    import ShDropdownMenu from '../UI/GUI/ShDropdownMenu.svelte';
    import ShDropdownMenuTrigger from '../UI/GUI/ShDropdownMenuTrigger.svelte';
    import ShDropdownMenuContent from '../UI/GUI/ShDropdownMenuContent.svelte';
    import ShDropdownMenuItem from '../UI/GUI/ShDropdownMenuItem.svelte';
    import ShDropdownMenuSeparator from '../UI/GUI/ShDropdownMenuSeparator.svelte';
    import SidebarResizeHandle from './SidebarResizeHandle.svelte';
    import { normalizeChatListHeight } from 'src/ts/gui/sidebarLayout';
    import { rebindPainterChatScope } from 'src/ts/bardPainter/chatScope';
    import { deleteCharacterChats, exportCharacterChats, loadCharacterChatForMerge, mergeAndSaveCharacterChats, syncRenamedChatSaveSlots } from 'src/ts/risubard/chatListActions';
    import { chatIdRange, chatSection, gatherSelectionAfterDrag, resolveNewChatFolderId, shiftSelectedChats } from 'src/ts/risubard/chatListOrder';
    import { CHAT_THUMBNAIL_EMOJIS, normalizeThumbnailEmoji, resolveChatInitial } from 'src/ts/risubard/chatThumbnail';
    import { loadChatPreview } from 'src/ts/risubard/chatPreview';
    import { formatPreviewTime, toChatPreviewText } from 'src/ts/risubard/chatPreviewText';
    import type { ChatPreviewPayload } from 'src/ts/storage/chatContentPage';
    import { getEffectivePersona, resolveNewChatPersonaName, resolvePersonaById } from 'src/ts/personaScopes';

    interface Props {
        chara: character;
    }

    let { chara = $bindable() }: Props = $props();
    let renamingFolderId = $state<string | null>(null)
    let pendingRenameFolderId: string | null = null
    let draggingChat = $state(false)

    // Safety net: chats whose folderId references a deleted folder would
    // otherwise be invisible (excluded from both the no-folder section and
    // any folder section). Render them in the no-folder section instead.
    // The server-side fix prevents new orphans; this guard rescues existing
    // ones until boot-time normalize touches the disk.
    const validFolderIds = $derived(
        new Set((chara.chatFolders ?? []).map(f => f.id).filter(Boolean))
    )
    // One pass groups every chat by its visible folder; rows keep their array index.
    const chatGroups = $derived.by(() => {
        const groups = new Map<string | null, { chat: Chat, index: number }[]>()
        chara.chats.forEach((chat, index) => {
            const key = chatSection(chat, validFolderIds)
            const entry = { chat, index }
            const list = groups.get(key)
            if (list) list.push(entry)
            else groups.set(key, [entry])
        })
        return groups
    })
    let chatsStb: Sortable[] = []
    let folderStb: Sortable = null

    let folderEles: HTMLDivElement = $state()
    let listEle: HTMLDivElement = $state()
    let sorted = $state(0)
    const chatListExpanded = $derived(isSidebarSectionOpen(chara?.chaId, 'chatList'))
    function setChatListExpanded(open: boolean) {
        setSidebarSectionOpen(chara?.chaId, 'chatList', open)
    }
    const chatListHeight = $derived(normalizeChatListHeight(DBState.db.chatListHeight, $SizeStore.h))
    const activeChat = $derived(chara.chats[chara.chatPage])
    const isThumbnailMode = $derived(DBState.db.sidebarChatListViewMode === 'thumbnail')
    const activeChatFolderId = $derived(
        !$chatDeselected && activeChat ? chatSection(activeChat, validFolderIds) : null
    )
    let activeThumbFolderId = $state<string | null>(null)
    const activeThumbFolderIndex = $derived(
        activeThumbFolderId ? (chara.chatFolders ?? []).findIndex(f => f.id === activeThumbFolderId) : -1
    )
    const activeThumbFolder = $derived(
        activeThumbFolderIndex >= 0 ? chara.chatFolders[activeThumbFolderIndex] : null
    )
    // Display order of the chats a click can reach, for Shift range selection.
    const visibleChatIds = $derived((
        isThumbnailMode
            ? (activeThumbFolder ? (chatGroups.get(activeThumbFolder.id) ?? []) : (chatGroups.get(null) ?? []))
            : [
                ...(chara.chatFolders ?? []).filter(folder => !folder.folded).flatMap(folder => chatGroups.get(folder.id) ?? []),
                ...(chatGroups.get(null) ?? []),
            ]
    ).map(entry => entry.chat.id).filter((id): id is string => !!id))
    let lastSyncedThumbKey = ''
    $effect(() => {
        const charId = chara?.chaId ?? ''
        const chatId = !$chatDeselected ? (activeChat?.id ?? '') : ''
        const mode = isThumbnailMode ? 'thumb' : 'list'
        const syncKey = `${charId}|${chatId}|${mode}`
        if (mode === 'thumb' && syncKey !== lastSyncedThumbKey) {
            lastSyncedThumbKey = syncKey
            activeThumbFolderId = activeChatFolderId
        } else if (mode === 'list') {
            lastSyncedThumbKey = syncKey
        }
    })
    $effect(() => {
        if (activeThumbFolderId && !validFolderIds.has(activeThumbFolderId)) {
            activeThumbFolderId = null
        }
    })
    // Name of the skin pinned to this bot, or null when it follows the app-wide skin.
    const linkedSkinName = $derived.by(() => {
        const id = characterAppSkinId(DBState.db, $selectedCharID)
        if (id === null) return null
        return id === '' ? language.appSkin.defaultSkin : (findAppSkin(id, DBState.db)?.name ?? id)
    })
    let managerOpen = $state(false)
    let mergeOpen = $state(false)
    const isGroupChat = $derived((chara as { type?: string } | undefined)?.type === 'group')
    const canExportCurrentChat = $derived(!!activeChat && !$chatDeselected)
    const canExportAllChats = $derived((chara.chats?.length ?? 0) > 0)
    const canMergeChats = $derived(
        !isGroupChat && (chara.chats?.length ?? 0) >= 2 && !$doingChat && !$isAnyGenerating && !$isWikiGenerating
    )

    function loadMergeChat(id: string): Promise<Chat> {
        return loadCharacterChatForMerge(chara, id, (chat) => $state.snapshot(chat))
    }

    function mergeChats(ids: string[], name: string): Promise<void> {
        return mergeAndSaveCharacterChats(chara, ids, name, {
            isBusy: () => $doingChat || $isAnyGenerating || $isWikiGenerating,
            snapshot: (chat) => $state.snapshot(chat),
        })
    }

    function toggleViewMode(): void {
        closeThumbFlyout()
        hidePreview()
        const nextMode = isThumbnailMode ? 'list' : 'thumbnail'
        if (nextMode === 'thumbnail') {
            activeThumbFolderId = activeChatFolderId
        }
        DBState.db.sidebarChatListViewMode = nextMode
    }

    function openThumbFolder(folderId: string | null): void {
        closeThumbFlyout()
        activeThumbFolderId = folderId
    }

    function createNewChat(): void {
        const folderId = isThumbnailMode && activeThumbFolderId && validFolderIds.has(activeThumbFolderId)
            ? activeThumbFolderId
            : resolveNewChatFolderId(activeChat, $chatDeselected, validFolderIds)
        const modelDefaults = newChatModelDefaults(chara, activeChat)
        const newChat: Chat = {
            message: [] as any[],
            note: '',
            name: createNewChatDisplayName({
                mode: DBState.db.newChatNameMode,
                customName: DBState.db.newChatNameCustom,
                resolvePersonaName: () => resolveNewChatPersonaName(DBState.db, chara, activeChat, modelDefaults.bindedPersona),
                existing: chara.chats,
            }),
            localLore: [] as any[],
            fmIndex: -1,
            id: v4(),
            ...modelDefaults,
            ...(folderId ? { folderId } : {}),
        }
        if (folderId) {
            const folder = chara.chatFolders?.find(f => f.id === folderId)
            if (folder?.folded) folder.folded = false
            if (isThumbnailMode) activeThumbFolderId = folderId
        }
        chara.chats.unshift(newChat)
        chara.chats = chara.chats
        changeChatTo(0)
        void requestImmediateSave()
    }

    async function renameChat(target: Chat): Promise<void> {
        const previousName = target.name
        const nextName = await alertInput(
            `${language.edit} ${language.Chat}`,
            [],
            target.name,
        )
        if (!nextName?.trim()) return
        const resolvedName = createUniqueDisplayName(nextName, chara.chats, target.id)
        target.name = resolvedName
        chara.chats = chara.chats
        syncRenamedChatSaveSlots(chara.chaId, target.id, previousName, resolvedName)
        void requestImmediateSave()
    }

    async function deleteChat(target: Chat): Promise<void> {
        if (!target?.id) return
        if (thumbFlyout?.chatId === target.id) closeThumbFlyout()
        const removed = await deleteCharacterChats(chara, [target.id])
        if (removed.length > 0) {
            selectedChatIds = selectedChatIds.filter(id => !removed.includes(id))
        }
    }

    function openChatBranches(index: number): void {
        closeThumbFlyout()
        if (index !== chara.chatPage || $chatDeselected) {
            changeChatTo(index)
        }
        alertStore.set({ type: 'branches', msg: '' })
    }

    let selectedChatIds = $state<string[]>([])
    $effect(() => {
        chara?.chaId
        untrack(() => {
            selectedChatIds = []
            mergeOpen = false
            closeThumbFlyout()
        })
    })
    const selectedSet = $derived(new Set(selectedChatIds))

    function setChatSelected(chatId: string | undefined, checked: boolean): void {
        if (!chatId) return
        const rest = selectedChatIds.filter(id => id !== chatId)
        selectedChatIds = checked ? [...rest, chatId] : rest
    }

    async function deleteSelectedChats(): Promise<void> {
        const removed = await deleteCharacterChats(chara, selectedChatIds)
        selectedChatIds = selectedChatIds.filter(id => !removed.includes(id))
        if (thumbFlyout && removed.includes(thumbFlyout.chatId)) closeThumbFlyout()
    }

    async function copyChatWithMemory(chat: Chat): Promise<void> {
        const confirmed = await alertConfirm(
            `${language.copyChatConfirm}${chat.name}`
        )
        if (!confirmed) return
        const localThumbnailEmoji = 'thumbnailEmoji' in chat ? chat.thumbnailEmoji : undefined
        const chatIdx = chara.chats.indexOf(chat)
        if (chara.chats[chatIdx]?._placeholder) {
            await ensureChatHydrated(
                chara.chats,
                chatIdx,
                (chara as character).chaId
            )
        }
        const sourceChat = chara.chats[chatIdx]
        if (sourceChat?._placeholder) {
            alertError('Failed to load chat data.')
            return
        }
        if (!sourceChat?.id || !(chara as character).chaId) {
            alertError('Memory Wiki copy requires stable chat and character IDs.')
            return
        }
        const newChat = $state.snapshot(sourceChat)
        if (localThumbnailEmoji !== undefined) {
            newChat.thumbnailEmoji = localThumbnailEmoji
        }
        newChat.name = createChatCopyName(newChat.name, 'Copy')
        newChat.id = v4()
        // The reboot job and its staging wiki stay with the source chat.
        delete newChat.risuBardWikiReboot
        rebindPainterChatScope(newChat, (chara as character).chaId)
        try {
            const forkReceipt = await forkMemoryWiki({
                characterId: (chara as character).chaId,
                sourceChatId: sourceChat.id,
                destinationChatId: newChat.id,
                mode: 'copy',
                fetchImpl: fetch,
                createAuth: () => forageStorage.createAuth(),
            })
            chara.chats.unshift(newChat)
            chara.chats = chara.chats
            try {
                trackChatForSave((chara as character).chaId, newChat.id)
                await requestImmediateSave({ rejectOnFailure: true })
            }
            catch (error) {
                chara.chats.splice(chara.chats.indexOf(newChat), 1)
                chara.chats = chara.chats
                let cleanupError: unknown
                try {
                    await completeMemoryWikiFork({
                        characterId: (chara as character).chaId,
                        destinationChatId: newChat.id,
                        forkToken: forkReceipt.forkToken,
                        action: 'discard',
                        fetchImpl: fetch,
                        createAuth: () => forageStorage.createAuth(),
                    })
                }
                catch (discardError) {
                    cleanupError = discardError
                }
                void requestImmediateSave({ forceFullWrite: true })
                if (cleanupError) {
                    throw new Error(
                        `${error instanceof Error ? error.message : String(error)}; `
                        + `Memory Wiki cleanup failed: ${cleanupError instanceof Error
                            ? cleanupError.message
                            : String(cleanupError)}`
                    )
                }
                throw error
            }
            try {
                await completeMemoryWikiFork({
                    characterId: (chara as character).chaId,
                    destinationChatId: newChat.id,
                    forkToken: forkReceipt.forkToken,
                    action: 'finalize',
                    fetchImpl: fetch,
                    createAuth: () => forageStorage.createAuth(),
                })
            }
            catch (error) {
                alertError(
                    `Chat copy was saved, but Memory Wiki finalization failed: `
                    + `${error instanceof Error ? error.message : String(error)}`
                )
                return
            }
            changeChatTo(0)
            notifySuccess(language.copyChatSuccess)
        }
        catch (error) {
            alertError(
                `Memory Wiki copy failed: ${error instanceof Error
                    ? error.message
                    : String(error)}`
            )
        }
    }

    const destroyStb = () => {
        for (const stb of [...chatsStb, folderStb]) {
            try {
                stb?.destroy()
            } catch (error) {}
        }
        chatsStb = []
        folderStb = null
    }

    // Folder containers appear after mount and the component is reused across characters,
    // so rebuild the drop targets whenever the character, folder count, or view mode changes.
    const rebuildStb = async () => {
        sorted += 1
        await sleep(1)
        createStb()
        // Start renaming a new folder only after the remount, or the remount blurs the field.
        if (pendingRenameFolderId) {
            renamingFolderId = pendingRenameFolderId
            pendingRenameFolderId = null
        }
    }

    // Reorders keep the same chat open, so only its index moves; changeChatTo
    // would re-apply chat bindings from whatever chat sat at the new index.
    const applyChatOrder = (newChats: Chat[], activeChatRef: Chat | undefined) => {
        chara.chats = newChats
        const page = activeChatRef ? newChats.indexOf(activeChatRef) : -1
        if (page >= 0) chara.chatPage = page
    }

    const createStb = () => {
        destroyStb()
        if (!listEle || isThumbnailMode) return
        for (let chat of listEle.querySelectorAll('.risu-chat')) {
            chatsStb.push(new Sortable(chat, {
                group: 'chats',
                ...sortableOptions,
                // A mouse drags the whole row/tile (ignoring interactive action buttons);
                // touch drags only by the grip in list mode so long-press stays free for selection.
                filter: (event: Event, target: HTMLElement) => target.classList.contains('no-sort')
                    || !!(event.target as Element | null)?.closest('[data-chat-row-actions], [data-chat-thumb-select]')
                    || ((event as PointerEvent).pointerType === 'touch' || event.type.startsWith('touch'))
                        && !(event.target as Element | null)?.closest('[data-chat-drag-handle]'),
                preventOnFilter: false,
                delay: 0,
                onStart: () => {
                    draggingChat = true
                    closeThumbFlyout()
                },
                onEnd: async (event) => {
                    draggingChat = false
                    const previousChats = [...chara.chats]
                    const activeChatRef = chara.chats[chara.chatPage]
                    let newChats: Chat[] = []

                    listEle.querySelectorAll('[data-risu-chat-folder-idx]').forEach(folder => {
                        const folderIdx = parseInt(folder.getAttribute('data-risu-chat-folder-idx'))
                        folder.querySelectorAll('[data-risu-chat-idx]').forEach(chatInFolder => {
                            const chatIdx = parseInt(chatInFolder.getAttribute('data-risu-chat-idx'))
                            const newChat = chara.chats[chatIdx]
                            newChat.folderId = chara.chatFolders[folderIdx].id
                            newChats.push(newChat)
                        })
                    })

                    listEle.querySelectorAll('[data-risu-chat-idx]').forEach(chatEle => {
                        const idx = parseInt(chatEle.getAttribute('data-risu-chat-idx'))
                        const newChat = chara.chats[idx]
                        if (newChats.includes(newChat) == false) {
                            if (newChat.folderId != null)
                                newChat.folderId = null
                            newChats.push(newChat)
                        }
                    })

                    // Dragging one selected chat carries the rest of the selection with it.
                    const draggedId = previousChats[parseInt(event.item.getAttribute('data-risu-chat-idx'))]?.id
                    if (draggedId) newChats = gatherSelectionAfterDrag(newChats, previousChats, draggedId, selectedSet)

                    applyChatOrder(newChats, activeChatRef)
                    sorted += 1
                    await sleep(1)
                    createStb()
                },
            }))
        }
        if (folderEles) {
            folderStb = Sortable.create(folderEles, {
                group: 'folders',
                ...sortableOptions,
                handle: '[data-chat-folder-header]',
                onEnd: async (event) => {
                    const newFolders: ChatFolder[] = []
                    const newChats: Chat[] = []
                    const folders: HTMLElement[] = Array.from<HTMLElement>(event.to.children)

                    const activeChatRef = chara.chats[chara.chatPage]

                    folders.forEach(folder => {
                        const folderIdx = parseInt(folder.getAttribute('data-risu-chat-folder-idx'))
                        newFolders.push(chara.chatFolders[folderIdx])

                        folder.querySelectorAll('[data-risu-chat-idx]').forEach(chatEle => {
                            const idx = parseInt(chatEle.getAttribute('data-risu-chat-idx'))
                            newChats.push(chara.chats[idx])
                        })
                    })

                    listEle.querySelectorAll('[data-risu-chat-idx]').forEach(chatEle => {
                        const idx = parseInt(chatEle.getAttribute('data-risu-chat-idx'))
                        if (newChats.includes(chara.chats[idx]) == false) {
                            newChats.push(chara.chats[idx])
                        }
                    })

                    chara.chatFolders = newFolders
                    applyChatOrder(newChats, activeChatRef)
                    sorted += 1
                    await sleep(1)
                    createStb()
                },
            })
        }
    }

    $effect(() => {
        chara?.chaId
        chara?.chatFolders?.length
        isThumbnailMode
        untrack(() => void rebuildStb())
    })

    onDestroy(destroyStb)

    let rootEle: HTMLDivElement = $state()
    let selectionAnchor: string | null = null
    let checkboxShiftClick = false
    let lastPointerType = ''
    let longPressTimer: ReturnType<typeof setTimeout> | null = null
    let longPressStart = { x: 0, y: 0 }
    let suppressClickId: string | null = null

    const allSelected = $derived(chara.chats.length > 0 && chara.chats.every(chat => !chat.id || selectedSet.has(chat.id)))
    const sameOrder = (chats: Chat[]) => chats.every((chat, index) => chat === chara.chats[index])
    const canMoveUp = $derived(selectedChatIds.length > 0 && !sameOrder(shiftSelectedChats(chara.chats, selectedSet, -1, validFolderIds)))
    const canMoveDown = $derived(selectedChatIds.length > 0 && !sameOrder(shiftSelectedChats(chara.chats, selectedSet, 1, validFolderIds)))

    function toggleChatSelected(chatId: string, checked = !selectedSet.has(chatId)): void {
        setChatSelected(chatId, checked)
        selectionAnchor = chatId
    }

    function selectRangeTo(chatId: string): void {
        // Without an anchor, the range starts at the open chat, like a file manager.
        const anchor = selectionAnchor ?? (!$chatDeselected ? chara.chats[chara.chatPage]?.id : null) ?? chatId
        const range = chatIdRange(visibleChatIds, anchor, chatId)
        selectedChatIds = [...new Set([...selectedChatIds, ...range])]
        selectionAnchor = chatId
    }

    function onCheckboxChange(chatId: string | undefined, checked: boolean): void {
        if (!chatId) return
        if (checkboxShiftClick && checked && selectionAnchor) selectRangeTo(chatId)
        else toggleChatSelected(chatId, checked)
        checkboxShiftClick = false
    }

    function clearSelection(): void {
        selectedChatIds = []
        selectionAnchor = null
    }

    function toggleSelectAll(): void {
        if (allSelected) clearSelection()
        else selectedChatIds = chara.chats.map(chat => chat.id).filter((id): id is string => !!id)
    }

    function onChatRowClick(event: MouseEvent, chat: Chat, index: number): void {
        if (suppressClickId && suppressClickId === chat.id) { suppressClickId = null; return }
        if (chat.id && event.shiftKey) { selectRangeTo(chat.id); return }
        if (chat.id && (event.ctrlKey || event.metaKey)) { toggleChatSelected(chat.id); return }
        // In touch selection mode a tap adds or removes the chat instead of opening it.
        if (chat.id && selectedChatIds.length > 0 && lastPointerType === 'touch') { toggleChatSelected(chat.id); return }
        if (index !== chara.chatPage || $chatDeselected || chat._placeholder) {
            changeChatTo(index)
        }
    }

    function cancelLongPress(): void {
        if (longPressTimer) clearTimeout(longPressTimer)
        longPressTimer = null
    }

    function onChatRowPointerDown(event: PointerEvent, chat: Chat): void {
        lastPointerType = event.pointerType
        suppressClickId = null
        cancelLongPress()
        if (event.pointerType !== 'touch' || !chat.id) return
        const chatId = chat.id
        longPressStart = { x: event.clientX, y: event.clientY }
        longPressTimer = setTimeout(() => {
            longPressTimer = null
            suppressClickId = chatId
            toggleChatSelected(chatId, true)
            navigator.vibrate?.(15)
        }, 450)
    }

    function onChatRowPointerMove(event: PointerEvent): void {
        if (longPressTimer && Math.hypot(event.clientX - longPressStart.x, event.clientY - longPressStart.y) > 10) cancelLongPress()
    }

    function onWindowKeydown(event: KeyboardEvent): void {
        if (event.key !== 'Escape') return
        if (thumbFlyout) {
            closeThumbFlyout()
            return
        }
        if (selectedChatIds.length === 0) return
        const target = event.target as HTMLElement | null
        if (target?.closest('input, textarea, [contenteditable="true"], [role="dialog"], [role="menu"]')) return
        if (target && target !== document.body && !rootEle?.contains(target)) return
        clearSelection()
    }

    function onWindowPointerDown(event: PointerEvent): void {
        if (!thumbFlyout) return
        const target = event.target as HTMLElement | null
        if (!target) return
        if (flyoutEle?.contains(target)) return
        if (target.closest(`[data-chat-thumb-trigger="${CSS.escape(thumbFlyout.chatId)}"]`)) return
        closeThumbFlyout()
    }

    // One chat keeps the single-chat export with its JSON, TXT and HTML choices.
    async function exportSelectedChats(): Promise<void> {
        if (selectedChatIds.length === 1) {
            const index = chara.chats.findIndex(chat => chat.id === selectedChatIds[0])
            if (index >= 0) await exportChat(index)
            return
        }
        await exportCharacterChats(chara, selectedChatIds)
    }

    function moveSelectedChats(direction: -1 | 1): void {
        const next = shiftSelectedChats(chara.chats, selectedSet, direction, validFolderIds)
        if (sameOrder(next)) return
        applyChatOrder(next, chara.chats[chara.chatPage])
        void requestImmediateSave()
    }

    function moveSelectedToFolder(folderId: string | null): void {
        const folder = folderId ? chara.chatFolders?.find(f => f.id === folderId) : null
        if (folderId && !folder) return
        let count = 0
        for (const chat of chara.chats) {
            if (!chat.id || !selectedSet.has(chat.id)) continue
            chat.folderId = folderId
            count++
        }
        if (count === 0) return
        // Open the destination so the moved chats stay in view.
        if (folder) folder.folded = false
        chara.chats = chara.chats
        void requestImmediateSave()
        notifySuccess(folder ? `챗 ${count}개를 '${folder.name}' 폴더로 옮겼습니다.` : `챗 ${count}개를 폴더 밖으로 옮겼습니다.`)
    }

    function createFolder(): string {
        if (!chatListExpanded) setChatListExpanded(true)
        chara.chatFolders ??= []
        const id = v4()
        chara.chatFolders.unshift({
            id,
            name: `새 폴더 ${chara.chatFolders.length + 1}`,
            folded: false,
        })
        chara.chatFolders = chara.chatFolders
        if (isThumbnailMode) {
            activeThumbFolderId = id
            renamingFolderId = id
        } else {
            pendingRenameFolderId = id
        }
        return id
    }

    function commitFolderName(folder: ChatFolder, value: string): void {
        const name = value.trim()
        if (name) folder.name = name
        renamingFolderId = null
    }

    const folderColors = [
        ['red', '빨강'], ['green', '초록'], ['blue', '파랑'], ['yellow', '노랑'],
        ['indigo', '남색'], ['purple', '보라'], ['pink', '분홍'], ['default', '기본 색'],
    ] as const

    async function pickFolderColor(folder: ChatFolder): Promise<void> {
        const choice = parseInt(await alertSelect([...folderColors.map(([, label]) => label), language.cancel]))
        if (choice >= 0 && choice < folderColors.length) folder.color = folderColors[choice][0]
    }

    async function deleteFolder(folder: ChatFolder, index: number): Promise<void> {
        const count = chatGroups.get(folder.id)?.length ?? 0
        const note = count > 0 ? ` (안의 챗 ${count}개는 지워지지 않고 폴더 밖으로 옮겨집니다)` : ''
        if (!await alertConfirm(`${language.removeConfirm}${folder.name}${note}`)) return
        const folders = chara.chatFolders
        folders.splice(index, 1)
        chara.chats.forEach(chat => {
            if (chat.folderId == folder.id) {
                chat.folderId = null
            }
        })
        chara.chatFolders = folders
    }

    function focusAndSelect(node: HTMLInputElement): void {
        node.focus()
        node.select()
    }

    // ── Thumbnail mode: persona avatar cache & interactive flyout ────────────
    let personaImageCache = $state<Record<string, string>>({})
    const pendingIconLoads = new Set<string>()

    function getChatPersona(chat: Chat) {
        const bound = chat.bindedPersona ? resolvePersonaById(DBState.db, chara, chat.bindedPersona) : null
        return bound?.persona ?? getEffectivePersona(DBState.db, chara, chat)?.persona ?? null
    }

    function resolvePersonaIconSrc(icon: string | undefined): string {
        if (!icon) return ''
        if (icon in personaImageCache) return personaImageCache[icon]
        if (!pendingIconLoads.has(icon)) {
            pendingIconLoads.add(icon)
            void getCharImage(icon, 'plain')
                .then((src) => {
                    personaImageCache[icon] = src || ''
                })
                .catch(() => {
                    personaImageCache[icon] = ''
                })
                .finally(() => {
                    pendingIconLoads.delete(icon)
                })
        }
        return ''
    }

    const FLYOUT_WIDTH = 272
    let thumbFlyout = $state<{ chatId: string, top: number, left: number } | null>(null)
    let flyoutEle: HTMLDivElement | undefined = $state()
    let emojiPickerOpen = $state(false)
    let customEmojiInput = $state('')

    const flyoutEntry = $derived.by(() => {
        if (!thumbFlyout) return null
        const index = chara.chats.findIndex(chat => chat.id === thumbFlyout!.chatId)
        if (index < 0) return null
        return { chat: chara.chats[index], index, top: thumbFlyout.top, left: thumbFlyout.left }
    })

    function closeThumbFlyout(): void {
        thumbFlyout = null
        emojiPickerOpen = false
        customEmojiInput = ''
    }

    function openThumbFlyout(anchor: HTMLElement, chat: Chat): void {
        if (!chat.id) return
        if (thumbFlyout?.chatId === chat.id) {
            closeThumbFlyout()
            return
        }
        hidePreview()
        const anchorRect = anchor.getBoundingClientRect()
        const listRight = (listEle ?? anchor).getBoundingClientRect().right
        const preferredLeft = listRight + 8
        const fitsRight = preferredLeft + FLYOUT_WIDTH <= window.innerWidth - 8
        const left = fitsRight
            ? preferredLeft
            : Math.max(8, Math.min(anchorRect.left, window.innerWidth - FLYOUT_WIDTH - 8))
        const preferredTop = fitsRight ? anchorRect.top : anchorRect.bottom + 6
        const top = Math.max(8, Math.min(preferredTop, window.innerHeight - 320))
        emojiPickerOpen = false
        customEmojiInput = ''
        thumbFlyout = { chatId: chat.id, top, left }
    }

    function onThumbClick(event: MouseEvent, chat: Chat): void {
        if (suppressClickId && suppressClickId === chat.id) { suppressClickId = null; return }
        if (chat.id && event.shiftKey) { selectRangeTo(chat.id); return }
        if (chat.id && (event.ctrlKey || event.metaKey)) { toggleChatSelected(chat.id); return }
        if (chat.id && selectedChatIds.length > 0 && lastPointerType === 'touch') { toggleChatSelected(chat.id); return }
        openThumbFlyout(event.currentTarget as HTMLElement, chat)
    }

    function onThumbSelectClick(event: MouseEvent, chat: Chat): void {
        event.stopPropagation()
        if (!chat.id) return
        if (event.shiftKey && selectionAnchor) selectRangeTo(chat.id)
        else toggleChatSelected(chat.id)
    }

    function setChatThumbnailEmoji(chat: Chat, emoji: string): void {
        chat.thumbnailEmoji = normalizeThumbnailEmoji(emoji)
        chara.chats = chara.chats
        void requestImmediateSave()
    }

    function clearChatThumbnailEmoji(chat: Chat): void {
        chat.thumbnailEmoji = ''
        chara.chats = chara.chats
        void requestImmediateSave()
    }

    function applyCustomEmoji(chat: Chat): void {
        const normalized = normalizeThumbnailEmoji(customEmojiInput)
        if (!normalized) return
        setChatThumbnailEmoji(chat, normalized)
        customEmojiInput = ''
    }

    function folderColorClass(color: string | undefined, tile = false): string {
        switch (color) {
            case 'red': return tile ? 'bg-red-900/80' : 'bg-red-900'
            case 'yellow': return tile ? 'bg-yellow-900/80' : 'bg-yellow-900'
            case 'green': return tile ? 'bg-green-900/80' : 'bg-green-900'
            case 'blue': return tile ? 'bg-blue-900/80' : 'bg-blue-900'
            case 'indigo': return tile ? 'bg-indigo-900/80' : 'bg-indigo-900'
            case 'purple': return tile ? 'bg-purple-900/80' : 'bg-purple-900'
            case 'pink': return tile ? 'bg-pink-900/80' : 'bg-pink-900'
            default: return tile ? 'bg-darkbutton' : ''
        }
    }

    // ── Thumbnail explorer drag-and-drop (reordering & folder move) ──────────
    let draggedThumbChatId = $state<string | null>(null)
    let thumbDropTarget = $state<string | null>(null)

    function onThumbDragStart(event: DragEvent, chat: Chat): void {
        if (!chat.id) return
        draggedThumbChatId = chat.id
        draggingChat = true
        closeThumbFlyout()
        if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', chat.id)
        }
    }

    function onThumbDragEnd(): void {
        draggedThumbChatId = null
        thumbDropTarget = null
        draggingChat = false
    }

    function moveDraggedThumbToFolder(targetFolderId: string | null): void {
        const draggedId = draggedThumbChatId
        onThumbDragEnd()
        if (!draggedId) return
        const targetFolder = targetFolderId ? chara.chatFolders?.find(f => f.id === targetFolderId) : null
        if (targetFolderId && !targetFolder) return
        const idsToMove = selectedSet.has(draggedId)
            ? new Set(selectedChatIds)
            : new Set([draggedId])
        let moved = 0
        for (const chat of chara.chats) {
            if (!chat.id || !idsToMove.has(chat.id)) continue
            if ((chat.folderId ?? null) === targetFolderId) continue
            chat.folderId = targetFolderId
            moved++
        }
        if (moved === 0) return
        if (targetFolder) targetFolder.folded = false
        chara.chats = chara.chats
        void requestImmediateSave()
        notifySuccess(targetFolder
            ? `챗 ${moved}개를 '${targetFolder.name}' 폴더로 옮겼습니다.`
            : `챗 ${moved}개를 폴더 밖으로 옮겼습니다.`)
    }

    function dropThumbOntoChat(targetChat: Chat): void {
        const draggedId = draggedThumbChatId
        onThumbDragEnd()
        if (!draggedId || !targetChat.id || draggedId === targetChat.id) return
        const previousChats = [...chara.chats]
        const activeChatRef = chara.chats[chara.chatPage]
        const fromIdx = previousChats.findIndex(c => c.id === draggedId)
        const toIdx = previousChats.findIndex(c => c.id === targetChat.id)
        if (fromIdx < 0 || toIdx < 0) return
        const dragged = previousChats[fromIdx]
        const targetSection = chatSection(targetChat, validFolderIds)
        dragged.folderId = targetSection
        const nextChats = [...previousChats]
        nextChats.splice(fromIdx, 1)
        const insertAt = nextChats.indexOf(targetChat)
        nextChats.splice(insertAt < 0 ? toIdx : insertAt, 0, dragged)
        const gathered = gatherSelectionAfterDrag(nextChats, previousChats, draggedId, selectedSet)
        applyChatOrder(gathered, activeChatRef)
        void requestImmediateSave()
    }

    // ── Hover preview: persona and the last message, without opening the chat ──
    const PREVIEW_DELAY_MS = 400
    const PREVIEW_WIDTH = 320
    let preview = $state<{ chatId: string, top: number, left: number, data: ChatPreviewPayload | null, loading: boolean } | null>(null)
    let previewTimer: ReturnType<typeof setTimeout> | null = null
    let previewRequest = 0

    function portal(node: HTMLElement) {
        document.body.appendChild(node)
        return { destroy() { node.remove() } }
    }

    function hidePreview(): void {
        if (previewTimer) clearTimeout(previewTimer)
        previewTimer = null
        previewRequest++
        preview = null
    }

    function schedulePreview(anchor: HTMLElement, chat: Chat, index: number, delay = PREVIEW_DELAY_MS): void {
        hidePreview()
        if (!chat.id || draggingChat || isThumbnailMode) return
        const chatId = chat.id
        const request = previewRequest
        previewTimer = setTimeout(async () => {
            previewTimer = null
            const listRight = (listEle ?? anchor).getBoundingClientRect().right
            const rowTop = anchor.getBoundingClientRect().top
            const left = listRight + 8
            // No room beside the sidebar (narrow window): skip rather than cover the row.
            if (left + 240 > window.innerWidth) return
            const top = Math.max(8, Math.min(rowTop, window.innerHeight - 240))
            preview = { chatId, top, left, data: null, loading: true }
            try {
                const data = await loadChatPreview(chara, chat, index)
                if (request !== previewRequest) return
                preview = { chatId, top, left, data, loading: false }
            } catch {
                if (request === previewRequest) preview = { chatId, top, left, data: null, loading: false }
            }
        }, delay)
    }

    function onChatRowPointerEnter(event: PointerEvent, chat: Chat, index: number): void {
        if (event.pointerType === 'touch') return
        schedulePreview(event.currentTarget as HTMLElement, chat, index)
    }

    function onChatRowFocus(event: FocusEvent, chat: Chat, index: number): void {
        const target = event.currentTarget as HTMLElement
        if (target.matches(':focus-visible')) schedulePreview(target, chat, index)
    }

    const previewPersona = $derived.by(() => {
        if (!preview?.data) return null
        const bound = resolvePersonaById(DBState.db, chara, preview.data.bindedPersona)
        const persona = bound?.persona ?? getEffectivePersona(DBState.db, chara, null)?.persona
        return { name: persona?.name || DBState.db.username || 'User', bound: !!bound }
    })

    const previewMessage = $derived.by(() => {
        const message = preview?.data?.lastMessage
        if (!message) return null
        const userName = previewPersona?.name ?? 'User'
        const charName = chara.name || '캐릭터'
        const speaker = message.role === 'user'
            ? userName
            : (message.saying ? findCharacterbyId(message.saying)?.name : null) || charName
        const text = toChatPreviewText(message.data, { user: userName, char: charName })
        return { speaker, time: message.time ? formatPreviewTime(message.time) : '', text: text || '(내용 없음)' }
    })

    $effect(() => {
        if (draggingChat) untrack(hidePreview)
    })
    onDestroy(() => {
        hidePreview()
        closeThumbFlyout()
    })
</script>
<svelte:window onkeydown={onWindowKeydown} onpointerdown={onWindowPointerDown} />
{#snippet chatSelectBox(chat: Chat)}
    <!-- Capture Shift before the checkbox reports its change, for range selection. -->
    <span class="contents" onclickcapture={(e) => { checkboxShiftClick = e.shiftKey }}>
        <CheckInput check={selectedSet.has(chat.id)} onChange={(checked) => onCheckboxChange(chat.id, checked)}
            margin={false} hiddenName name={`${chat.name} 선택`} className="shrink-0 self-stretch pl-2 pr-1" />
    </span>
{/snippet}
{#if mergeOpen}
    <ChatMergeDialog open={mergeOpen} chats={chara.chats} loadChat={loadMergeChat}
        onMerge={mergeChats} onOpenChange={(open) => { mergeOpen = open }} />
{/if}
{#if managerOpen}
    <ChatManagerDialog open={managerOpen} bind:chara onOpenChange={(open) => { managerOpen = open }} />
{/if}
<div class="flex flex-col w-full" bind:this={rootEle}>
    <div data-chat-list-disclosure>
    <div class="w-full overflow-hidden rounded-md border border-darkborderc">
        <div data-chat-list-header class="flex h-10 items-center gap-0.5 px-1.5">
            <button
                type="button"
                aria-expanded={chatListExpanded}
                aria-controls="sidebar-chat-list-panel"
                class="flex min-w-0 flex-1 items-center rounded-md px-1.5 py-1 text-left transition-colors hover:bg-selected/30 focus-visible:outline-2 focus-visible:outline-borderc"
                onclick={() => setChatListExpanded(!chatListExpanded)}
            >
                <span data-current-chat-title class="min-w-0 truncate text-sm font-semibold text-primary"
                    title={activeChat?.name ?? language.newChat}>{activeChat?.name ?? language.newChat}</span>
            </button>
            <div data-chat-header-actions class="flex shrink-0 items-center gap-0.5">
                <ShButton data-sidebar-new-chat variant="ghost" size="icon-sm" className="size-7" aria-label={language.newChat} title={language.newChat} onclick={createNewChat}>
                    <PlusIcon size={16} />
                </ShButton>
                <ShButton data-chat-new-folder variant="ghost" size="icon-sm" className="size-7" aria-label="새 폴더" title="새 폴더" onclick={() => { createFolder() }}>
                    <FolderPlusIcon size={16} />
                </ShButton>
                <ShButton data-chat-view-mode-toggle variant={isThumbnailMode ? 'binding' : 'ghost'} size="icon-sm" className="size-7"
                    aria-pressed={isThumbnailMode}
                    aria-label={isThumbnailMode ? '목록 보기로 전환' : '썸네일 보기로 전환'}
                    title={isThumbnailMode ? '목록 보기로 전환' : '썸네일 보기로 전환'}
                    onclick={toggleViewMode}>
                    {#if isThumbnailMode}
                        <ListIcon size={16} />
                    {:else}
                        <LayoutGridIcon size={16} />
                    {/if}
                </ShButton>
                <ShButton data-chat-manager-open variant="ghost" size="icon-sm" className="size-7" aria-label="챗 목록 크게 보기" title="챗 목록 크게 보기" onclick={() => { managerOpen = true }}>
                    <Maximize2Icon size={15} />
                </ShButton>
                <ShDropdownMenu onOpenChange={(open) => { if (open) { closeThumbFlyout(); hidePreview() } }}>
                    <ShDropdownMenuTrigger
                        data-chat-share-menu
                        aria-label="챗 공유 및 내보내기"
                        title="챗 공유 / 내보내기"
                        class="risu-button-lift inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-transparent text-textcolor transition-colors select-none outline-none hover:bg-selected/30 focus-visible:border-borderc focus-visible:ring-2 focus-visible:ring-borderc/50 data-[state=open]:bg-selected/40 cursor-pointer"
                    >
                        <Share2Icon size={15} />
                    </ShDropdownMenuTrigger>
                    <ShDropdownMenuContent align="end" class="min-w-44">
                        <ShDropdownMenuItem
                            data-chat-share-export-current
                            disabled={!canExportCurrentChat}
                            onSelect={() => { if (canExportCurrentChat) void exportChat(chara.chatPage) }}
                        >
                            <FileDownIcon size={15} />현재 챗 내보내기
                        </ShDropdownMenuItem>
                        <ShDropdownMenuItem
                            data-chat-share-export-all
                            disabled={!canExportAllChats}
                            onSelect={() => void exportAllChats()}
                        >
                            <DownloadIcon size={15} />모든 챗 내보내기
                        </ShDropdownMenuItem>
                        <ShDropdownMenuItem
                            data-chat-share-import
                            onSelect={() => void importChat()}
                        >
                            <HardDriveUploadIcon size={15} />챗 가져오기
                        </ShDropdownMenuItem>
                        {#if !isGroupChat}
                            <ShDropdownMenuSeparator />
                            <ShDropdownMenuItem
                                data-chat-share-merge
                                disabled={!canMergeChats}
                                onSelect={() => { mergeOpen = true }}
                            >
                                <MergeIcon size={15} />챗 이어 붙이기
                            </ShDropdownMenuItem>
                        {/if}
                    </ShDropdownMenuContent>
                </ShDropdownMenu>
                <ShButton data-chat-list-toggle variant="ghost" size="icon-sm" className="size-7"
                    aria-expanded={chatListExpanded}
                    aria-controls="sidebar-chat-list-panel"
                    aria-label={chatListExpanded ? '챗 목록 접기' : '챗 목록 펼치기'}
                    title={chatListExpanded ? '챗 목록 접기' : '챗 목록 펼치기'}
                    onclick={() => setChatListExpanded(!chatListExpanded)}>
                    <ChevronDownIcon size={16} class="transition-transform duration-150 {chatListExpanded ? 'rotate-180' : ''}" />
                </ShButton>
            </div>
        </div>

        <div
            id="sidebar-chat-list-panel"
            role="region"
            aria-label="챗 목록"
            aria-hidden={!chatListExpanded}
            inert={!chatListExpanded}
            class="grid transition-[grid-template-rows] duration-150"
            style:grid-template-rows={chatListExpanded ? '1fr' : '0fr'}
        >
            <div class="overflow-hidden">
                <div class="border-t border-darkborderc p-2">
                    <span class="sr-only" aria-live="polite">{selectedChatIds.length > 0 ? `챗 ${selectedChatIds.length}개 선택됨` : ''}</span>
                    {#if selectedChatIds.length > 0}
                    <div data-chat-selection-bar role="toolbar" aria-label="선택한 챗 작업" class="mb-1.5 grid grid-cols-8 items-center gap-0.5 border-b border-darkborderc pb-1.5">
                        <ShButton data-chat-selection-clear variant="ghost" size="sm" className="col-span-2 min-w-0 w-full justify-center gap-0.5 px-1" aria-label={`선택 해제, 챗 ${selectedChatIds.length}개 선택됨`} title="선택 해제 (Esc)" onclick={clearSelection}>
                            <XIcon size={16} class="shrink-0" />
                            <span class="text-sm font-semibold tabular-nums">{selectedChatIds.length}</span>
                        </ShButton>
                        <ShButton data-chat-select-all variant="ghost" size="icon-sm" className="min-w-0 w-full" aria-pressed={allSelected}
                            aria-label={allSelected ? '전체 선택 해제' : '전체 선택'} title={allSelected ? '전체 선택 해제' : '전체 선택'} onclick={toggleSelectAll}>
                            <ListChecksIcon size={18} />
                        </ShButton>
                        <ShDropdownMenu>
                            <ShDropdownMenuTrigger data-chat-move-to-folder aria-label="폴더로 이동" title="폴더로 이동"
                                class="risu-button-lift flex h-8 min-w-0 w-full items-center justify-center rounded-md text-textcolor hover:bg-selected/30 focus-visible:outline-2 focus-visible:outline-borderc">
                                <FolderInputIcon size={18} />
                            </ShDropdownMenuTrigger>
                            <ShDropdownMenuContent align="start">
                                {#each chara.chatFolders ?? [] as folder (folder.id)}
                                    <ShDropdownMenuItem onSelect={() => moveSelectedToFolder(folder.id)}><FolderInputIcon size={16} /><span class="truncate">{folder.name}</span></ShDropdownMenuItem>
                                {/each}
                                <ShDropdownMenuItem onSelect={() => moveSelectedToFolder(null)}><FolderMinusIcon size={16} />폴더 밖으로</ShDropdownMenuItem>
                                <ShDropdownMenuSeparator />
                                <ShDropdownMenuItem onSelect={() => moveSelectedToFolder(createFolder())}><FolderPlusIcon size={16} />새 폴더 만들어 옮기기</ShDropdownMenuItem>
                            </ShDropdownMenuContent>
                        </ShDropdownMenu>
                        <ShButton data-chat-move-up variant="ghost" size="icon-sm" className="min-w-0 w-full" aria-label="위로 옮기기" title="위로 옮기기" disabled={!canMoveUp} onclick={() => moveSelectedChats(-1)}>
                            <ArrowUpIcon size={18} />
                        </ShButton>
                        <ShButton data-chat-move-down variant="ghost" size="icon-sm" className="min-w-0 w-full" aria-label="아래로 옮기기" title="아래로 옮기기" disabled={!canMoveDown} onclick={() => moveSelectedChats(1)}>
                            <ArrowDownIcon size={18} />
                        </ShButton>
                        <ShButton data-chat-export-selected variant="ghost" size="icon-sm" className="min-w-0 w-full" aria-label="선택한 챗 내보내기" title="선택한 챗 내보내기" onclick={() => void exportSelectedChats()}>
                            <DownloadIcon size={18} />
                        </ShButton>
                        <ShButton data-chat-delete-selected variant="destructive" size="icon-sm" className="min-w-0 w-full" aria-label={`선택한 챗 ${selectedChatIds.length}개 삭제`} title={`선택한 챗 ${selectedChatIds.length}개 삭제`} onclick={() => void deleteSelectedChats()}>
                            <TrashIcon size={18} />
                        </ShButton>
                    </div>
                    {/if}

                    {#key sorted}
                    <div data-chat-list-scroll data-chat-view-mode={isThumbnailMode ? 'thumbnail' : 'list'} class="chat-list-scroll flex flex-col overflow-y-auto overflow-x-hidden" bind:this={listEle} style:height={`${chatListHeight}px`} onscroll={() => { hidePreview(); closeThumbFlyout() }}>
                    {#snippet chatRow(chat: Chat, index: number)}
                        {@const isActive = index === chara.chatPage && !$chatDeselected}
                        <div data-chat-list-row data-risu-chat-idx={index} class="chat-row group flex items-center rounded-md select-none"
                            class:bg-selected={isActive} class:chat-row-checked={!isActive && selectedSet.has(chat.id)}>
                            {@render chatSelectBox(chat)}
                            <button aria-current={isActive ? 'true' : undefined}
                                aria-describedby={preview?.chatId === chat.id ? 'chat-preview-card' : undefined}
                                onclick={(e) => { hidePreview(); onChatRowClick(e, chat, index) }}
                                onpointerdown={(e) => { hidePreview(); onChatRowPointerDown(e, chat) }}
                                onpointerenter={(e) => onChatRowPointerEnter(e, chat, index)}
                                onfocus={(e) => onChatRowFocus(e, chat, index)} onblur={hidePreview}
                                onpointermove={onChatRowPointerMove}
                                onpointerup={cancelLongPress} onpointercancel={cancelLongPress} onpointerleave={() => { cancelLongPress(); hidePreview() }}
                                oncontextmenu={(e) => { if (lastPointerType === 'touch') e.preventDefault() }}
                                class="flex min-w-0 grow items-center text-textcolor border-solid border-0 border-darkborderc py-2 pl-1 pr-1 cursor-pointer rounded-md">
                                <span class="truncate">{chat.name}</span>
                            </button>
                            <div data-chat-row-actions class="chat-row-actions flex shrink-0 items-center pr-1">
                                <div class="chat-row-actions-inline items-center gap-0.5 transition-opacity {isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100'}">
                                    <button type="button" data-chat-rename class="rounded-md p-1 text-textcolor2 transition-colors hover:bg-selected/40 hover:text-primary cursor-pointer"
                                        aria-label={`${chat.name} 이름 바꾸기`} title={language.edit}
                                        onclick={(e) => { e.stopPropagation(); void renameChat(chat) }}>
                                        <PencilIcon size={14} />
                                    </button>
                                    <button type="button" data-chat-copy class="rounded-md p-1 text-textcolor2 transition-colors hover:bg-selected/40 hover:text-primary cursor-pointer"
                                        aria-label={`${chat.name} 복제하기`} title={language.copy}
                                        onclick={(e) => { e.stopPropagation(); void copyChatWithMemory(chat) }}>
                                        <CopyIcon size={14} />
                                    </button>
                                    <button type="button" data-chat-branch class="rounded-md p-1 text-textcolor2 transition-colors hover:bg-selected/40 hover:text-primary cursor-pointer"
                                        aria-label={`${chat.name} 챗 분할 (브랜치)`} title="챗 분할 (브랜치)"
                                        onclick={(e) => { e.stopPropagation(); openChatBranches(index) }}>
                                        <SplitIcon size={14} />
                                    </button>
                                    <button type="button" data-chat-delete class="rounded-md p-1 text-textcolor2 transition-colors hover:bg-danger/15 hover:text-danger cursor-pointer"
                                        aria-label={`${chat.name} 삭제`} title="챗 삭제"
                                        onclick={(e) => { e.stopPropagation(); void deleteChat(chat) }}>
                                        <TrashIcon size={14} />
                                    </button>
                                </div>
                                <div class="chat-row-actions-overflow items-center transition-opacity {isActive ? 'opacity-100' : 'opacity-65 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100'}">
                                    <ShDropdownMenu>
                                        <ShDropdownMenuTrigger data-chat-row-more aria-label={`${chat.name} 작업 더 보기`} title="더 보기"
                                            onclick={(e: MouseEvent) => e.stopPropagation()}
                                            class="flex size-7 items-center justify-center rounded-md text-textcolor2 transition-colors hover:bg-selected/40 hover:text-textcolor focus-visible:outline-2 focus-visible:outline-borderc cursor-pointer">
                                            <EllipsisIcon size={15} />
                                        </ShDropdownMenuTrigger>
                                        <ShDropdownMenuContent align="end">
                                            <ShDropdownMenuItem onSelect={() => void renameChat(chat)}><PencilIcon size={15} />이름 바꾸기</ShDropdownMenuItem>
                                            <ShDropdownMenuItem onSelect={() => void copyChatWithMemory(chat)}><CopyIcon size={15} />복제하기</ShDropdownMenuItem>
                                            <ShDropdownMenuItem onSelect={() => openChatBranches(index)}><SplitIcon size={15} />챗 분할 (브랜치)</ShDropdownMenuItem>
                                            <ShDropdownMenuSeparator />
                                            <ShDropdownMenuItem variant="destructive" onSelect={() => void deleteChat(chat)}><TrashIcon size={15} />챗 삭제</ShDropdownMenuItem>
                                        </ShDropdownMenuContent>
                                    </ShDropdownMenu>
                                </div>
                            </div>
                            <span data-chat-drag-handle aria-hidden="true" title="끌어서 순서 바꾸기"
                                class="chat-drag-handle hidden shrink-0 cursor-grab items-center self-stretch px-1.5 text-textcolor2 opacity-70 pointer-coarse:flex">
                                <GripVerticalIcon size={16} />
                            </span>
                        </div>
                    {/snippet}

                    {#snippet chatThumb(chat: Chat, index: number)}
                        {@const isActive = index === chara.chatPage && !$chatDeselected}
                        {@const isSelected = !!chat.id && selectedSet.has(chat.id)}
                        {@const isFlyoutOpen = !!chat.id && thumbFlyout?.chatId === chat.id}
                        {@const isDropOver = !!chat.id && thumbDropTarget === `chat:${chat.id}`}
                        {@const persona = getChatPersona(chat)}
                        {@const personaSrc = !chat.thumbnailEmoji ? resolvePersonaIconSrc(persona?.icon) : ''}
                        <div
                            role="listitem"
                            data-chat-list-row
                            data-chat-thumb-item
                            data-risu-chat-idx={index}
                            draggable="true"
                            ondragstart={(e) => onThumbDragStart(e, chat)}
                            ondragend={onThumbDragEnd}
                            ondragover={(e) => {
                                if (!draggedThumbChatId || draggedThumbChatId === chat.id) return
                                e.preventDefault()
                                e.stopPropagation()
                                if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
                                thumbDropTarget = `chat:${chat.id}`
                            }}
                            ondragleave={(e) => {
                                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                                if (thumbDropTarget === `chat:${chat.id}`) thumbDropTarget = null
                            }}
                            ondrop={(e) => { e.preventDefault(); e.stopPropagation(); dropThumbOntoChat(chat) }}
                            class="chat-thumb-wrap group relative select-none"
                        >
                            <button
                                type="button"
                                data-chat-thumb-trigger={chat.id ?? ''}
                                data-skin-part="chat-thumbnail"
                                aria-current={isActive ? 'true' : undefined}
                                aria-expanded={isFlyoutOpen}
                                aria-label={chat.name}
                                title={chat.name}
                                class="chat-thumb-btn relative flex aspect-square w-full items-center justify-center overflow-hidden border transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-borderc {DBState.db.roundIcons ? 'rounded-full' : 'chat-thumb-square'} {isDropOver ? 'border-primary ring-2 ring-primary scale-105 bg-selected/60' : isActive ? 'border-primary ring-2 ring-primary ring-offset-2 ring-offset-darkbg bg-selected' : isSelected ? 'border-borderc ring-2 ring-borderc bg-selected/50' : isFlyoutOpen ? 'border-primary/80 bg-selected/40' : 'border-darkborderc bg-darkbutton hover:border-borderc hover:bg-selected/30'}"
                                onclick={(e) => onThumbClick(e, chat)}
                                ondblclick={() => { if (!isActive || chat._placeholder) changeChatTo(index); closeThumbFlyout() }}
                                onpointerdown={(e) => onChatRowPointerDown(e, chat)}
                                onpointermove={onChatRowPointerMove}
                                onpointerup={cancelLongPress}
                                onpointercancel={cancelLongPress}
                                onpointerleave={cancelLongPress}
                                oncontextmenu={(e) => { if (lastPointerType === 'touch') e.preventDefault() }}
                            >
                                {#if chat.thumbnailEmoji}
                                    <span data-chat-thumb-emoji class="pb-3 text-2xl leading-none select-none">{chat.thumbnailEmoji}</span>
                                {:else if personaSrc}
                                    <img data-chat-thumb-avatar src={personaSrc} alt={chat.name} class="size-full object-cover object-top pointer-events-none" draggable="false" />
                                {:else}
                                    <span data-chat-thumb-initial class="pb-3 text-xs font-semibold tracking-tight text-textcolor select-none">{resolveChatInitial(chat.name)}</span>
                                {/if}
                                {#if !DBState.db.roundIcons}
                                    <span
                                        data-chat-thumb-caption
                                        title={chat.name}
                                        class="chat-thumb-label-tail pointer-events-none absolute inset-x-0 bottom-0 bg-black/65 px-1.5 py-0.5 text-[10px] leading-tight text-white {isActive ? 'font-semibold' : ''}"
                                    ><bdi dir="ltr">{chat.name}</bdi></span>
                                {/if}
                            </button>
                            {#if DBState.db.roundIcons}
                                <span
                                    data-chat-thumb-caption
                                    title={chat.name}
                                    class="chat-thumb-label-tail pointer-events-none absolute inset-x-0 -bottom-0.5 z-10 mx-auto max-w-full rounded-full bg-black/75 px-1.5 py-0.5 text-[10px] leading-tight text-white shadow-xs {isActive ? 'font-semibold' : ''}"
                                ><bdi dir="ltr">{chat.name}</bdi></span>
                            {/if}
                            <button
                                type="button"
                                data-chat-thumb-select
                                role="checkbox"
                                aria-checked={isSelected}
                                aria-label={`${chat.name} 선택`}
                                title={isSelected ? '선택 해제' : '선택'}
                                class="absolute -top-1 -left-1 z-10 flex size-5 items-center justify-center rounded-full border transition-opacity cursor-pointer focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-borderc {isSelected ? 'border-primary bg-primary text-accenttext opacity-100 shadow-xs' : selectedChatIds.length > 0 ? 'border-darkborderc bg-darkbg/90 text-transparent opacity-100 hover:border-primary' : 'border-darkborderc bg-darkbg/90 text-transparent opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-85 hover:border-primary'}"
                                onclick={(e) => onThumbSelectClick(e, chat)}
                            >
                                <CheckIcon size={11} strokeWidth={3} />
                            </button>
                        </div>
                    {/snippet}

                    {#if isThumbnailMode}
                        {#if activeThumbFolder}
                            {@const openFolderChats = chatGroups.get(activeThumbFolder.id) ?? []}
                            {@const isRootDropOver = thumbDropTarget === 'root'}
                            <div
                                role="group"
                                data-chat-thumb-folder-bar
                                ondragover={(e) => {
                                    if (!draggedThumbChatId) return
                                    e.preventDefault()
                                    e.stopPropagation()
                                    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
                                    thumbDropTarget = 'root'
                                }}
                                ondragleave={(e) => {
                                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                                    if (thumbDropTarget === 'root') thumbDropTarget = null
                                }}
                                ondrop={(e) => { e.preventDefault(); e.stopPropagation(); moveDraggedThumbToFolder(null) }}
                                class="mb-2 flex items-center gap-0.5 rounded-md border p-1 text-textcolor transition-colors {isRootDropOver ? 'border-primary bg-selected/60 ring-1 ring-primary' : `border-darkborderc ${folderColorClass(activeThumbFolder.color) || 'bg-darkbutton/50'}`}"
                            >
                                <button
                                    type="button"
                                    data-chat-thumb-folder-back
                                    aria-label="상위 폴더 목록으로"
                                    title="상위 목록으로"
                                    class="shrink-0 rounded-md p-1 text-textcolor2 hover:bg-selected/40 hover:text-primary cursor-pointer"
                                    onclick={() => openThumbFolder(null)}
                                >
                                    <ArrowLeftIcon size={16} />
                                </button>
                                {#if renamingFolderId === activeThumbFolder.id}
                                    <input use:focusAndSelect value={activeThumbFolder.name} aria-label="폴더 이름"
                                        class="min-w-0 grow rounded-md border border-darkborderc bg-bgcolor px-2 py-0.5 text-sm text-textcolor focus:outline-2 focus:outline-borderc"
                                        onkeydown={(e) => {
                                            if (e.key === 'Enter') commitFolderName(activeThumbFolder, e.currentTarget.value)
                                            else if (e.key === 'Escape') { e.stopPropagation(); renamingFolderId = null }
                                        }}
                                        onblur={(e) => { if (renamingFolderId === activeThumbFolder.id) commitFolderName(activeThumbFolder, e.currentTarget.value) }} />
                                {:else}
                                    <button
                                        type="button"
                                        class="flex min-w-0 grow items-center gap-1.5 rounded-md px-1 py-0.5 text-left cursor-pointer"
                                        title={isRootDropOver ? '여기에 놓으면 폴더 밖으로 옮깁니다' : `${activeThumbFolder.name} (클릭하여 상위 목록으로)`}
                                        onclick={() => openThumbFolder(null)}
                                    >
                                        <span class="truncate text-sm font-medium">{isRootDropOver ? '여기에 놓으면 폴더 밖으로 이동' : activeThumbFolder.name}</span>
                                        {#if !isRootDropOver}
                                            <span class="shrink-0 text-xs text-textcolor2">{openFolderChats.length}</span>
                                        {/if}
                                    </button>
                                {/if}
                                <button type="button" class="shrink-0 rounded-md p-1 text-textcolor2 hover:text-primary cursor-pointer" aria-label={`${activeThumbFolder.name} 폴더 색 바꾸기`} title="폴더 색 바꾸기"
                                    onclick={() => void pickFolderColor(activeThumbFolder)}>
                                    <PaletteIcon size={15} />
                                </button>
                                <button type="button" class="shrink-0 rounded-md p-1 text-textcolor2 hover:text-primary cursor-pointer" aria-label={`${activeThumbFolder.name} 폴더 이름 바꾸기`} title="폴더 이름 바꾸기"
                                    onclick={() => { renamingFolderId = activeThumbFolder.id }}>
                                    <PencilIcon size={15} />
                                </button>
                                <button type="button" class="shrink-0 rounded-md p-1 text-textcolor2 hover:text-danger/80 cursor-pointer" aria-label={`${activeThumbFolder.name} 폴더 삭제`} title="폴더 삭제"
                                    onclick={() => void deleteFolder(activeThumbFolder, activeThumbFolderIndex)}>
                                    <TrashIcon size={15} />
                                </button>
                            </div>
                            {#if openFolderChats.length > 0}
                                <div data-chat-thumb-folder-contents class="chat-thumb-grid p-1">
                                    {#each openFolderChats as { chat, index } (chat.id ?? index)}
                                        {@render chatThumb(chat, index)}
                                    {/each}
                                </div>
                            {:else}
                                <p class="py-6 text-center text-xs text-textcolor2">이 폴더에 챗이 없습니다</p>
                            {/if}
                        {:else}
                            <div data-chat-thumb-root-grid class="chat-thumb-grid p-1">
                                {#each chara.chatFolders ?? [] as folder (folder.id)}
                                    {@const folderChats = chatGroups.get(folder.id) ?? []}
                                    {@const containsActive = activeChatFolderId === folder.id}
                                    {@const isDropOver = thumbDropTarget === `folder:${folder.id}`}
                                    <div
                                        role="listitem"
                                        data-chat-thumb-folder-tile={folder.id}
                                        ondragover={(e) => {
                                            if (!draggedThumbChatId) return
                                            e.preventDefault()
                                            e.stopPropagation()
                                            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
                                            thumbDropTarget = `folder:${folder.id}`
                                        }}
                                        ondragleave={(e) => {
                                            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                                            if (thumbDropTarget === `folder:${folder.id}`) thumbDropTarget = null
                                        }}
                                        ondrop={(e) => { e.preventDefault(); e.stopPropagation(); moveDraggedThumbToFolder(folder.id) }}
                                        class="relative select-none"
                                    >
                                        <button
                                            type="button"
                                            aria-label={`${folder.name} 폴더 열기, 챗 ${folderChats.length}개`}
                                            title={`${folder.name} (${folderChats.length})`}
                                            class="chat-thumb-square relative flex aspect-square w-full items-center justify-center overflow-hidden border transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-borderc {folderColorClass(folder.color, true)} {isDropOver ? 'border-primary ring-2 ring-primary scale-105' : containsActive ? 'border-primary ring-2 ring-primary ring-offset-2 ring-offset-darkbg' : 'border-darkborderc hover:border-borderc hover:brightness-110'}"
                                            onclick={() => openThumbFolder(folder.id)}
                                        >
                                            <span class="pb-3.5">
                                                {#if containsActive}
                                                    <FolderOpenIcon size={22} class="text-primary" />
                                                {:else}
                                                    <FolderIcon size={22} class="text-textcolor" />
                                                {/if}
                                            </span>
                                            <span class="absolute top-1 right-1 rounded-full border border-darkborderc bg-darkbg/85 px-1.5 text-[10px] font-semibold tabular-nums leading-4 text-textcolor">
                                                {folderChats.length}
                                            </span>
                                            <span
                                                data-chat-thumb-folder-caption
                                                title={folder.name}
                                                class="chat-thumb-label-tail pointer-events-none absolute inset-x-0 bottom-0 bg-black/65 px-1.5 py-0.5 text-[10px] leading-tight text-white {containsActive ? 'font-semibold' : ''}"
                                            ><bdi dir="ltr">{folder.name}</bdi></span>
                                        </button>
                                    </div>
                                {/each}
                                {#each chatGroups.get(null) ?? [] as { chat, index } (chat.id ?? index)}
                                    {@render chatThumb(chat, index)}
                                {/each}
                            </div>
                        {/if}
                    {:else}
                        <!-- folder div -->
                        <div class="flex flex-col" bind:this={folderEles}>
                            <!-- chat folder -->
                            {#each chara.chatFolders as folder, i}
                            {@const folderChats = chatGroups.get(folder.id) ?? []}
                            <div data-risu-chat-folder-idx={i}
                                class="flex flex-col mb-2 border-solid border-1 border-darkborderc rounded-md">
                                <!-- folder header: also the folder's drag handle -->
                                <div data-chat-folder-header
                                    class="flex items-center gap-0.5 text-textcolor p-1 rounded-md cursor-grab {folderColorClass(folder.color)}"
                                >
                                    {#if renamingFolderId === folder.id}
                                        <input use:focusAndSelect value={folder.name} aria-label="폴더 이름"
                                            class="min-w-0 grow rounded-md border border-darkborderc bg-bgcolor px-2 py-1 text-sm text-textcolor focus:outline-2 focus:outline-borderc"
                                            onkeydown={(e) => {
                                                if (e.key === 'Enter') commitFolderName(folder, e.currentTarget.value)
                                                else if (e.key === 'Escape') { e.stopPropagation(); renamingFolderId = null }
                                            }}
                                            onblur={(e) => { if (renamingFolderId === folder.id) commitFolderName(folder, e.currentTarget.value) }} />
                                    {:else}
                                        <button aria-expanded={!folder.folded} aria-label={`${folder.name} 폴더, 챗 ${folderChats.length}개`}
                                            onclick={() => {
                                                chara.chatFolders[i].folded = !folder.folded
                                            }}
                                            class="flex min-w-0 grow items-center gap-1.5 rounded-md p-1 text-left cursor-pointer">
                                            <ChevronRightIcon size={16} class="shrink-0 text-textcolor2 transition-transform {folder.folded ? '' : 'rotate-90'}" />
                                            <span class="truncate">{folder.name}</span>
                                            <span class="shrink-0 text-xs text-textcolor2">{folderChats.length}</span>
                                        </button>
                                    {/if}
                                    <button class="shrink-0 rounded-md p-1 text-textcolor2 hover:text-primary cursor-pointer" aria-label={`${folder.name} 폴더 색 바꾸기`} title="폴더 색 바꾸기"
                                        onclick={() => void pickFolderColor(folder)}>
                                        <PaletteIcon size={16}/>
                                    </button>
                                    <button class="shrink-0 rounded-md p-1 text-textcolor2 hover:text-primary cursor-pointer" aria-label={`${folder.name} 폴더 이름 바꾸기`} title="폴더 이름 바꾸기"
                                        onclick={() => { renamingFolderId = folder.id }}>
                                        <PencilIcon size={16}/>
                                    </button>
                                    <button class="shrink-0 rounded-md p-1 text-textcolor2 hover:text-danger/80 cursor-pointer" aria-label={`${folder.name} 폴더 삭제`} title="폴더 삭제"
                                        onclick={() => void deleteFolder(folder, i)}>
                                        <TrashIcon size={16}/>
                                    </button>
                                </div>
                                <!-- chats in folder -->
                                <!-- The empty label is CSS-only so the whole empty folder stays a Sortable drop target.
                                     While a chat is dragged, a folded folder turns into a slim drop zone. -->
                                <div class="risu-chat flex flex-col w-full text-textcolor border-solid border-0 border-darkborderc p-2 rounded-md
                                    {folder.folded && draggingChat ? 'chat-folder-drop-zone' : 'chat-folder-body'}
                                    {folder.folded && !draggingChat ? 'hidden' : ''}">
                                    {#each folderChats as { chat, index } (chat.id ?? index)}
                                        {@render chatRow(chat, index)}
                                    {/each}
                                </div>
                            </div>
                            {/each}
                        </div>
                        <!-- chat without folder div -->
                        <div class="risu-chat flex flex-col">
                            {#each chatGroups.get(null) ?? [] as { chat, index } (chat.id ?? index)}
                                {@render chatRow(chat, index)}
                            {/each}
                        </div>
                    {/if}
                    </div>
                    {/key}
                    <SidebarResizeHandle axis="height" target={listEle} />
                </div>
            </div>
        </div>
    </div>
    </div>

    {#if flyoutEntry}
        {@const flyChat = flyoutEntry.chat}
        {@const flyIndex = flyoutEntry.index}
        {@const flyActive = flyIndex === chara.chatPage && !$chatDeselected}
        {@const flyPersona = getChatPersona(flyChat)}
        {@const flyPersonaSrc = !flyChat.thumbnailEmoji ? resolvePersonaIconSrc(flyPersona?.icon) : ''}
        <div
            use:portal
            bind:this={flyoutEle}
            data-chat-thumb-flyout
            role="dialog"
            aria-label={`${flyChat.name} 챗 메뉴`}
            class="fixed z-50 rounded-lg border border-darkborderc bg-darkbg p-2.5 text-textcolor shadow-xl"
            style:top={`${flyoutEntry.top}px`}
            style:left={`${flyoutEntry.left}px`}
            style:width={`min(${FLYOUT_WIDTH}px, calc(100vw - 16px))`}
        >
            <div class="flex items-start gap-2">
                <div class="flex size-9 shrink-0 items-center justify-center overflow-hidden border border-darkborderc bg-darkbutton {DBState.db.roundIcons ? 'rounded-full' : 'chat-thumb-square'}">
                    {#if flyChat.thumbnailEmoji}
                        <span class="text-lg leading-none">{flyChat.thumbnailEmoji}</span>
                    {:else if flyPersonaSrc}
                        <img src={flyPersonaSrc} alt="" class="size-full object-cover object-top" />
                    {:else}
                        <span class="text-xs font-semibold">{resolveChatInitial(flyChat.name)}</span>
                    {/if}
                </div>
                <div class="min-w-0 flex-1">
                    <button
                        type="button"
                        data-chat-flyout-open
                        class="block w-full text-left text-sm font-semibold leading-snug text-textcolor hover:text-primary cursor-pointer line-clamp-2"
                        title={flyChat.name}
                        onclick={() => { const targetIndex = flyIndex; const shouldOpen = !flyActive || flyChat._placeholder; closeThumbFlyout(); if (shouldOpen) changeChatTo(targetIndex) }}
                    >{flyChat.name}</button>
                    <div class="mt-0.5 flex items-center gap-1.5 text-[11px] text-textcolor2">
                        {#if flyActive}
                            <span class="rounded bg-primary/15 px-1.5 py-0.5 font-medium text-primary">현재 챗</span>
                        {:else}
                            <button
                                type="button"
                                class="inline-flex items-center gap-1 font-medium text-primary hover:underline cursor-pointer"
                                onclick={() => { const targetIndex = flyIndex; closeThumbFlyout(); changeChatTo(targetIndex) }}
                            ><ExternalLinkIcon size={11} />이 챗 열기</button>
                        {/if}
                    </div>
                </div>
                <button
                    type="button"
                    aria-label="닫기"
                    class="shrink-0 rounded-md p-1 text-textcolor2 hover:bg-selected/30 hover:text-textcolor cursor-pointer"
                    onclick={closeThumbFlyout}
                >
                    <XIcon size={14} />
                </button>
            </div>

            <div class="mt-2.5 grid grid-cols-5 gap-1 border-t border-darkborderc pt-2">
                <ShButton
                    data-chat-flyout-emoji
                    variant={emojiPickerOpen || !!flyChat.thumbnailEmoji ? 'binding' : 'ghost'}
                    size="icon-sm"
                    className="w-full min-w-0"
                    aria-pressed={emojiPickerOpen}
                    aria-label="이모지 선택"
                    title="이모지 선택"
                    onclick={() => { emojiPickerOpen = !emojiPickerOpen }}
                >
                    <SmileIcon size={16} />
                </ShButton>
                <ShButton
                    data-chat-flyout-rename
                    variant="ghost"
                    size="icon-sm"
                    className="w-full min-w-0"
                    aria-label="이름 바꾸기"
                    title="이름 바꾸기"
                    onclick={() => { const target = flyChat; closeThumbFlyout(); void renameChat(target) }}
                >
                    <PencilIcon size={16} />
                </ShButton>
                <ShButton
                    data-chat-flyout-copy
                    variant="ghost"
                    size="icon-sm"
                    className="w-full min-w-0"
                    aria-label="복제하기"
                    title="복제하기"
                    onclick={() => { const target = flyChat; closeThumbFlyout(); void copyChatWithMemory(target) }}
                >
                    <CopyIcon size={16} />
                </ShButton>
                <ShButton
                    data-chat-flyout-branch
                    variant="ghost"
                    size="icon-sm"
                    className="w-full min-w-0"
                    aria-label="챗 분할 (브랜치)"
                    title="챗 분할 (브랜치)"
                    onclick={() => { const targetIndex = flyIndex; openChatBranches(targetIndex) }}
                >
                    <SplitIcon size={16} />
                </ShButton>
                <ShButton
                    data-chat-flyout-delete
                    variant="destructive"
                    size="icon-sm"
                    className="w-full min-w-0"
                    aria-label="챗 삭제"
                    title="챗 삭제"
                    onclick={() => { const target = flyChat; void deleteChat(target) }}
                >
                    <TrashIcon size={16} />
                </ShButton>
            </div>

            {#if emojiPickerOpen}
                <div data-chat-emoji-picker class="mt-2 border-t border-darkborderc pt-2">
                    <div class="mb-1.5 flex items-center justify-between gap-2">
                        <span class="text-xs font-medium text-textcolor2">썸네일 이모지</span>
                        <button
                            type="button"
                            data-chat-emoji-clear
                            disabled={!flyChat.thumbnailEmoji}
                            class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 text-danger hover:bg-danger/15"
                            onclick={() => clearChatThumbnailEmoji(flyChat)}
                        >
                            <TrashIcon size={12} />이모지 삭제
                        </button>
                    </div>
                    <div class="chat-emoji-grid grid max-h-36 grid-cols-8 gap-1 overflow-y-auto pr-0.5">
                        {#each CHAT_THUMBNAIL_EMOJIS as emoji (emoji)}
                            <button
                                type="button"
                                data-chat-emoji-option={emoji}
                                aria-pressed={flyChat.thumbnailEmoji === emoji}
                                class="flex aspect-square items-center justify-center rounded-md text-base transition-colors cursor-pointer {flyChat.thumbnailEmoji === emoji ? 'bg-primary/25 ring-1 ring-primary' : 'hover:bg-selected/40'}"
                                onclick={() => setChatThumbnailEmoji(flyChat, emoji)}
                            >{emoji}</button>
                        {/each}
                    </div>
                    <form
                        class="mt-2 flex items-center gap-1"
                        onsubmit={(e) => { e.preventDefault(); applyCustomEmoji(flyChat) }}
                    >
                        <input
                            type="text"
                            bind:value={customEmojiInput}
                            placeholder="직접 입력 (예: 🎸)"
                            aria-label="커스텀 이모지 입력"
                            class="min-w-0 flex-1 rounded-md border border-darkborderc bg-bgcolor px-2 py-1 text-xs text-textcolor placeholder:text-textcolor2 focus:outline-2 focus:outline-borderc"
                        />
                        <ShButton type="submit" size="sm" variant="default" className="h-7 px-2 text-xs" disabled={!customEmojiInput.trim()}>
                            적용
                        </ShButton>
                    </form>
                </div>
            {/if}
        </div>
    {/if}

    {#if preview}
        <div use:portal id="chat-preview-card" role="tooltip" data-chat-preview-card
            class="chat-preview-card fixed z-50 rounded-md border border-darkborderc bg-darkbg p-3 text-sm text-textcolor shadow-lg pointer-events-none"
            style:top={`${preview.top}px`} style:left={`${preview.left}px`} style:width={`min(${PREVIEW_WIDTH}px, calc(100vw - ${preview.left + 8}px))`}>
            {#if preview.loading}
                <p class="text-textcolor2">불러오는 중...</p>
            {:else}
                {#if previewPersona}
                    <div class="flex min-w-0 items-center gap-1.5 text-xs text-textcolor2">
                        <UserRoundIcon size={14} class="shrink-0" />
                        <span class="truncate text-textcolor">{previewPersona.name}</span>
                        {#if !previewPersona.bound}<span class="shrink-0">(챗에 고정 안 됨)</span>{/if}
                    </div>
                {/if}
                {#if previewMessage}
                    <div class="mt-2 flex min-w-0 items-baseline gap-1.5 border-t border-darkborderc pt-2 text-xs text-textcolor2">
                        <span class="truncate font-semibold text-textcolor">{previewMessage.speaker}</span>
                        {#if previewMessage.time}<span class="shrink-0">{previewMessage.time}</span>{/if}
                    </div>
                    <p class="chat-preview-text mt-1 whitespace-pre-line break-words">{previewMessage.text}</p>
                {:else if preview.data}
                    <p class="mt-2 text-textcolor2">아직 주고받은 메시지가 없습니다.</p>
                {:else}
                    <p class="text-textcolor2">미리보기를 불러오지 못했습니다.</p>
                {/if}
            {/if}
        </div>
    {/if}

    <div class="border-t border-selected mt-2">
        {#if DBState.db.characters[$selectedCharID]?.chaId !== '§playground' && !$chatDeselected}
            {#if DBState.db.showModelInSidebar}
                <ModelBind minimal={DBState.db.sidebarMinimalMode} />
            {/if}
            {#if DBState.db.sidebarMinimalMode}
                <Toggles bind:chara={chara} noContainer minimal>
                    {#snippet leading()}
                        {#if DBState.db.showPersonaInSidebar}
                            <PersonaBind minimal />
                        {/if}
                        {#if DBState.db.showPresetInSidebar}
                            <PromptBind minimal />
                        {/if}
                    {/snippet}
                </Toggles>
            {:else}
                {#if DBState.db.showPersonaInSidebar}
                    <PersonaBind />
                {/if}
                {#if DBState.db.showPresetInSidebar}
                    <PromptBind />
                {/if}
                <Toggles bind:chara={chara} noContainer />
            {/if}
            <div data-sidebar-module-skin-row class="mt-2 grid grid-cols-2 gap-1">
                <ShButton data-sidebar-open-modules className="w-full min-w-0" onclick={() => {
                    if (!DBState.db.characters[$selectedCharID]) return
                    openModuleListStore.set('modules')
                }}>
                    <PackageIcon size={16} class="shrink-0" />
                    <span class="truncate">{language.modules}</span>
                </ShButton>
                <ShButton data-sidebar-open-skins variant={linkedSkinName !== null ? 'binding' : 'default'} className="w-full min-w-0"
                    aria-pressed={linkedSkinName !== null}
                    title={linkedSkinName !== null ? `${language.appSkin.botActive}: ${linkedSkinName}` : language.appSkin.botTab}
                    onclick={() => {
                        if (!DBState.db.characters[$selectedCharID]) return
                        openModuleListStore.set('skins')
                    }}>
                    <PaletteIcon size={16} class="shrink-0" />
                    <span class="truncate">{language.appSkin.botTab}</span>
                </ShButton>
            </div>
        {/if}
    </div>
</div>

<style>
    .chat-list-scroll {
        container-type: inline-size;
        container-name: chat-list;
        scrollbar-gutter: stable;
        scrollbar-width: thin;
        overscroll-behavior-y: contain;
        scrollbar-color: color-mix(in srgb, var(--color-textcolor2) 40%, transparent) transparent;
    }
    .chat-list-scroll::-webkit-scrollbar { width: 6px; }
    .chat-list-scroll::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--color-textcolor2) 40%, transparent); border-radius: 999px; }
    .chat-list-scroll :global([data-chat-list-row]) { flex-shrink: 0; }
    .chat-preview-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; line-clamp: 5; overflow: hidden; line-height: 1.5; }
    .chat-list-scroll :global(.chat-row) { -webkit-touch-callout: none; }
    .chat-list-scroll :global(.chat-row-checked) { background: color-mix(in srgb, var(--color-borderc) 22%, transparent); }
    .chat-list-scroll :global(.chat-drag-handle) { touch-action: none; }

    /* Responsive row actions: show inline buttons when wide, collapse into overflow menu when narrow. */
    .chat-row-actions-inline { display: none; }
    .chat-row-actions-overflow { display: flex; }
    @container chat-list (min-width: 310px) {
        .chat-row-actions-inline { display: flex; }
        .chat-row-actions-overflow { display: none; }
    }

    /* Thumbnail mode grid and skin-aware square corners. */
    .chat-thumb-grid:not(.hidden) {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(3.35rem, 1fr));
        gap: 0.5rem;
        align-items: start;
    }
    .chat-thumb-square {
        border-radius: var(--risu-radius-md, 0.5rem);
    }
    .chat-thumb-label-tail {
        direction: rtl;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        text-align: center;
    }

    .chat-emoji-grid {
        scrollbar-width: thin;
        scrollbar-color: color-mix(in srgb, var(--color-textcolor2) 40%, transparent) transparent;
    }

    .chat-list-scroll :global(.chat-folder-body:empty::before) { content: '챗을 끌어 놓거나, 선택한 뒤 폴더로 이동하세요'; display: block; grid-column: 1 / -1; text-align: center; font-size: 0.8125rem; color: var(--color-textcolor2); }
    .chat-list-scroll :global(.chat-folder-drop-zone) { min-height: 2.25rem; margin: 0 0.5rem 0.5rem; border: 1px dashed color-mix(in srgb, var(--color-textcolor2) 60%, transparent); justify-content: center; }
    .chat-list-scroll :global(.chat-folder-drop-zone > [data-chat-list-row]:not(.sortable-ghost)) { display: none; }
    .chat-list-scroll :global(.chat-folder-drop-zone::before) { content: '여기에 놓으면 이 폴더로 옮깁니다'; grid-column: 1 / -1; text-align: center; font-size: 0.8125rem; color: var(--color-textcolor2); }
</style>
