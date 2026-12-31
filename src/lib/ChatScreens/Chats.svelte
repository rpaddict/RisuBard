<script lang="ts">
    import type { character, Message, StreamingDisplayOptimizationMode } from 'src/ts/storage/database.svelte';
    import { mount, onDestroy, unmount, untrack } from 'svelte';
    import Chat from './Chat.svelte';
    import { getCharImage } from 'src/ts/characters';
    import { createSimpleCharacter, DBState, selectedCharID, ReloadChatPointer } from 'src/ts/stores.svelte';
    import { get } from 'svelte/store';
    import { scrollWithinContainer } from './scrollWithin';
    import { buildChatTurnNavigation } from 'src/ts/chatTurnNavigation';
    import { oocTurnIndices } from 'src/ts/risubard/oocTurns';
    
    const getCurrentChatRoomId = () => {
        const charId = get(selectedCharID);
        if (charId < 0) return null;
        const char = DBState.db.characters[charId];
        if (!char) return null;
        return char.chats?.[char.chatPage]?.id ?? null;
    };

    let {
        messages,
        currentCharacter,
        onReroll,
        onNextSwipe = () => {},
        unReroll,
        onDeleteSwipe = () => {},
        onConfirmMemory = async () => false,
        onReanalyzeMemory = async () => false,
        currentUsername,
        userIcon,
        pageStart,
        pageEnd,
        precomputedTurnNavigation,
        precomputedHiddenOocIndices,
        userIconPortrait,
        hasNewUnreadMessage = $bindable(false)
    }:{
        messages: Message[]
        currentCharacter: character
        onReroll: () => void
        onNextSwipe?: () => void
        unReroll: () => void
        onDeleteSwipe?: () => void
        onConfirmMemory?: (messageId: string) => Promise<boolean>
        onReanalyzeMemory?: (messageId: string) => Promise<boolean>
        currentUsername: string
        userIcon: string
        pageStart: number
        pageEnd: number
        precomputedTurnNavigation?: ReturnType<typeof buildChatTurnNavigation>
        precomputedHiddenOocIndices?: ReadonlySet<number>
        userIconPortrait?: boolean
        hasNewUnreadMessage?: boolean
    } = $props();

    const NOOP = () => {};
    let chatBody: HTMLDivElement;
    let hiddenOocIndices = $derived(precomputedHiddenOocIndices ?? oocTurnIndices(messages, DBState.db.risuBardHideOocTurns === true, true));
    let pageOnlyHasOoc = $derived(pageEnd > pageStart
        && messages.slice(pageStart, pageEnd).every((_, index) => hiddenOocIndices.has(pageStart + index)));
    let hashes: Set<number> = new Set();
    type RerollControlsState = {
        rerollIcon: false | 'force'
        onNextSwipe: () => void
        onDeleteSwipe: () => void
        currentPage: number
        totalPages: number
    }
    type StreamingDisplayState = {
        isOptimizedStreamingMessage: boolean
        streamingOptimizationMode: StreamingDisplayOptimizationMode
        rawStreamingText: string
        messageGenerationInfo?: Message['generationInfo']
        memoryConfirmed?: boolean
        canonicalReceipt?: Message['risubardCanonicalReceipt']
    }
    type ChatInstance = {
        updateRerollControls?: (state: RerollControlsState) => void
        updateStreamingDisplay?: (state: StreamingDisplayState) => void
        updateTotalLength?: (totalLength: number) => void
    }
    let mountInstances: Map<number, ChatInstance> = new Map();
    let pendingUpdates: Map<number, {
        rerollControls: RerollControlsState
        streamingDisplay: StreamingDisplayState
        totalLength: number
    }> = new Map();

    //Non-cryptographic hash function to generate a unique hash for each message
    function hashCode(str:string):number {
        let hash = 0;
        for (let i = 0, len = str.length; i < len; i++) {
            let chr = str.charCodeAt(i);
            hash = (hash << 5) - hash + chr;
            hash |= 0; // Convert to 32bit integer
        }
        if(hash == 0){
            hash = 1; // Ensure hash is not zero
        }
        return hash;
    }

    const updateChatBody = () => {
        if(!chatBody){
            return
        }

        let nextHash = 0;
        let currentHashes: Set<number> = new Set();
        const charImage = getCharImage(currentCharacter.image, 'css')
        const userImage = getCharImage(userIcon, 'css')
        const simpleChar = createSimpleCharacter(currentCharacter);
        let loadStart = pageEnd - 1
        let loadEnd = pageStart
        const currentChat = currentCharacter.chats?.[currentCharacter.chatPage]
        const configuredPerformanceMode = DBState.db.streamingDisplayOptimizationMode ?? 'off';
        const performanceMode = currentChat?.isStreaming
            ? currentChat.activeStreamingDisplayOptimizationMode ?? configuredPerformanceMode
            : configuredPerformanceMode
        const activeStreamingIndex = performanceMode !== 'off' && currentChat?.isStreaming
            ? messages.length - 1
            : -1
        const turnNavigation = precomputedTurnNavigation ?? buildChatTurnNavigation(messages)

        // Find the last real (non-comment, non-disabled) char message index
        // Only show reroll if it's the actual last non-disabled message
        let lastRealCharIdx = -1;
        let lastNonDisabledIdx = -1;
        for (let i = messages.length - 1; i >= 0; i--) {
            if (!messages[i].isComment && !messages[i].disabled) {
                lastNonDisabledIdx = i;
                break;
            }
        }
        if (lastNonDisabledIdx >= 0 && messages[lastNonDisabledIdx].role === 'char') {
            lastRealCharIdx = lastNonDisabledIdx;
        }

        const reloadPointerMap = get(ReloadChatPointer);

        for(let i=loadStart ; i >= loadEnd; i--){
            if(i < 0) break; // Prevent out of bounds
            if(hiddenOocIndices.has(i)) continue;
            const message = messages[i];
            const messageLargePortrait = message.role === 'user' ? (userIconPortrait ?? false) : ((currentCharacter as character).largePortrait ?? false);
            const reloadPointer = reloadPointerMap[i] ?? 0;
            const isRerollTarget = i === lastRealCharIdx;
            const activeStreamingMessage = i === activeStreamingIndex && message.role === 'char';
            const turnNumber = turnNavigation.turnByMessageIndex.get(i)
            // Keep the reading DOM alive through final text, receipt, and reload updates.
            // Swipes and structural changes still replace the message.
            const preserveReadingPosition = DBState.db.preserveChatScrollPosition === true;
            const hashMessageData = activeStreamingMessage || preserveReadingPosition ? '' : message.data;
            const hashMemoryState = preserveReadingPosition ? '' : (message.risubardMemoryConfirmed ?? false).toString() + JSON.stringify(message.risubardCanonicalReceipt ?? null);
            const hashReloadPointer = preserveReadingPosition ? '' : reloadPointer.toString();
            const hashRenderContext = preserveReadingPosition
                ? JSON.stringify([currentCharacter.chaId, currentChat?.id || currentCharacter.chatPage, message.role, message.isComment])
                : '';
            // Becoming an older reply only changes controls, not the reading DOM.
            let hashd = hashRenderContext + hashMessageData + (message.chatId ?? '') + i.toString() + messageLargePortrait.toString() + message.disabled?.toString() + hashReloadPointer + (message.swipeId ?? 0).toString() + (message.swipes?.length ?? 0).toString() + (turnNumber ?? 0).toString() + hashMemoryState;
            const currentHash = hashCode(hashd);
            currentHashes.add(currentHash);
            const swipes = message.swipes;
            const swipeId = message.swipeId ?? 0;
            // Read mutable message fields before branching so this effect stays
            // subscribed even when the hash leaves them out (streaming, preserved
            // reading position) or a newly added message is still awaiting its mount microtask.
            const messageData = message.data;
            const memoryConfirmed = message.risubardMemoryConfirmed === true;
            const canonicalReceipt = message.risubardCanonicalReceipt;
            const messageGenerationInfo = message.generationInfo;
            const totalLength = messages.length;
            const rerollControls: RerollControlsState = {
                rerollIcon: isRerollTarget ? 'force' : false,
                onNextSwipe: isRerollTarget ? onNextSwipe : NOOP,
                onDeleteSwipe: isRerollTarget ? onDeleteSwipe : NOOP,
                currentPage: isRerollTarget ? swipeId + 1 : 1,
                totalPages: isRerollTarget ? swipes?.length ?? 1 : 1,
            };
            const streamingDisplay: StreamingDisplayState = {
                isOptimizedStreamingMessage: activeStreamingMessage,
                streamingOptimizationMode: performanceMode,
                rawStreamingText: messageData,
                messageGenerationInfo,
                memoryConfirmed,
                canonicalReceipt,
            };
            if(!hashes.has(currentHash)){
                const b = document.createElement('div');
                b.setAttribute('x-hashed', currentHash.toString());
                b.classList.add('chat-message-container');
                pendingUpdates.delete(currentHash);
                // Mounting inside this $effect would make the message a child of it. When the effect
                // re-runs, Svelte detaches it while an update may still be pending, and the message
                // stops reacting (the edit button did nothing until the bot was reopened).
                queueMicrotask(() => {
                if(!b.isConnected || mountInstances.has(currentHash)) return
                const inst = mount(Chat, {
                    target: b,
                    props: {
                        message: messageData,
                        isLastMemory: false,
                        idx: i,
                        totalLength,
                        img: message.role === 'user' ? userImage : charImage,
                        onReroll: onReroll,
                        onNextSwipe: i === lastRealCharIdx ? onNextSwipe : NOOP,
                        unReroll: unReroll,
                        onDeleteSwipe: i === lastRealCharIdx ? onDeleteSwipe : NOOP,
                        onConfirmMemory,
                        onReanalyzeMemory,
                        memoryConfirmed,
                        canonicalReceipt,
                        rerollIcon: i === lastRealCharIdx ? 'force' : false,
                        character: simpleChar,
                        largePortrait: message.role === 'user' ? (userIconPortrait ?? false) : ((currentCharacter as character).largePortrait ?? false),
                        messageGenerationInfo,
                        role: message.role,
                        turnNumber: turnNavigation.turnByMessageIndex.get(i),
                        name: message.role === 'user' ? currentUsername : currentCharacter.name,
                        isComment: message.isComment ?? false,
                        disabled: message.disabled ?? false,
                        isOptimizedStreamingMessage: activeStreamingMessage,
                        streamingOptimizationMode: performanceMode,
                        rawStreamingText: messageData,
                        ...(i === lastRealCharIdx ? {
                            currentPage: (swipeId ?? 0) + 1,
                            totalPages: swipes?.length ?? 1,
                        } : {}),
                    },

                })
                mountInstances.set(currentHash, inst);
                const pending = pendingUpdates.get(currentHash);
                if(pending){
                    pendingUpdates.delete(currentHash);
                    inst.updateRerollControls?.(pending.rerollControls);
                    inst.updateStreamingDisplay?.(pending.streamingDisplay);
                    inst.updateTotalLength?.(pending.totalLength);
                }
                })
                const nextElement = nextHash === 0 ? null : chatBody.querySelector(`[x-hashed="${nextHash}"]`);
                if(nextElement){
                    chatBody.insertBefore(b, nextElement?.nextSibling);
                }
                else{
                    chatBody.prepend(b);
                }
            }
            else{
                if(mountInstances.has(currentHash)){
                    // Keep child prop reads/writes (e.g. updateTotalLength) out of this
                    // effect's dependencies so it never re-runs synchronously before a
                    // newly added message finishes its mount microtask.
                    untrack(() => {
                        mountInstances.get(currentHash)?.updateRerollControls?.(rerollControls)
                        mountInstances.get(currentHash)?.updateStreamingDisplay?.(streamingDisplay)
                        mountInstances.get(currentHash)?.updateTotalLength?.(messages.length)
                    })
                }
                else{
                    pendingUpdates.set(currentHash, {
                        rerollControls,
                        streamingDisplay,
                        totalLength,
                    });
                }
            }
            nextHash = currentHash;

        }

        //@ts-expect-error Set<T> requires type arg, and Set.difference needs 'esnext' lib (polyfilled by Core-js)
        const toRemove:Set = hashes.difference(currentHashes);
        toRemove.forEach((hash) => {
            pendingUpdates.delete(hash);
            const inst = mountInstances.get(hash);
            if(inst){
                unmount(inst);
                mountInstances.delete(hash);
            }
            const element = chatBody.querySelector(`[x-hashed="${hash}"]`);
            if(element){
                chatBody.removeChild(element);
            }
        });

        hashes = currentHashes;
    };

    onDestroy(() => {
        console.log('Unmounting Chats');
        hashes.clear();
        mountInstances.forEach((inst) => {
            unmount(inst);
        });
        mountInstances.clear();
        pendingUpdates.clear();
    })

    function checkIfAtBottom() {
        if (!chatBody || !chatBody.parentElement) return true;
        const sc = chatBody.parentElement;
        const lastEl = chatBody.firstElementChild;
        if (!lastEl) return true;
        const rect = lastEl.getBoundingClientRect();
        const scRect = sc.getBoundingClientRect();
        return rect.top <= scRect.bottom + 100;
    }

    function scrollLatestIntoChatScreen() {
        if(!chatBody) return;
        const element = chatBody.firstElementChild as HTMLElement | null;
        const chatScreen = chatBody.parentElement;
        if(!element || !chatScreen) return;
        scrollWithinContainer(element, chatScreen, { block: 'start', behavior: 'instant' });
    }

    export const scrollToLatestMessage = () => {
        if(!chatBody) return;
        hasNewUnreadMessage = false;
        scrollLatestIntoChatScreen();
    }

    let previousLength = 0;
    let previousChatRoomId: string | null = null;

    $effect(() => {
        void $ReloadChatPointer; // Make $effect track ReloadChatPointer changes
        const currentChatRoomId = getCurrentChatRoomId();
        const isSameChat = currentChatRoomId === previousChatRoomId;
        const messageAdded = isSameChat && messages.length > previousLength;
        // Measure scroll position only when a new message is actually being appended,
        // avoiding a forced layout reflow on every streaming text chunk.
        const wasAtBottom = messageAdded && DBState.db.autoScrollToNewMessage && !DBState.db.alwaysScrollToNewMessage
            ? checkIfAtBottom()
            : true;
        updateChatBody()

        // Only auto-scroll if it's the same chat and new messages were added
        if(messageAdded){
            const lastMsg = messages[messages.length - 1];
            if(lastMsg && lastMsg.role === 'char' && DBState.db.autoScrollToNewMessage){
                if(wasAtBottom || DBState.db.alwaysScrollToNewMessage){
                    setTimeout(() => {
                        scrollLatestIntoChatScreen();
                    }, 700);
                } else {
                    hasNewUnreadMessage = true;
                }
            }
        }
        previousLength = messages.length;
        previousChatRoomId = currentChatRoomId;
    })

</script>

<div class="flex flex-col-reverse [contain:style]" bind:this={chatBody}></div>
{#if pageOnlyHasOoc}
    <p class="p-4 text-center text-textcolor2" data-ooc-page-hidden>이 페이지의 OOC 턴을 숨겼습니다. 바드위키의 OOC 메모장에서 확인하거나 숨김 옵션을 꺼 주세요.</p>
{/if}
