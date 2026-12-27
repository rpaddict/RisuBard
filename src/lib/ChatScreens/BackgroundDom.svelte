<script lang="ts">
    import { get } from 'svelte/store';
    import { ParseMarkdown, risuChatParser } from "src/ts/parser/parser.svelte";
    import { type character } from "src/ts/storage/database.svelte";
    import { DBState } from 'src/ts/stores.svelte';
    import { moduleBackgroundEmbedding, ReloadGUIPointer, selIdState } from "src/ts/stores.svelte";

    let backgroundHTML = $derived(DBState.db?.characters?.[selIdState.selId]?.backgroundHTML)
    let currentChar:character = $derived(DBState.db?.characters?.[selIdState.selId])
    let currentChat = $derived(currentChar?.chats?.[currentChar.chatPage])
    let chatReady = $derived(!currentChat || !currentChat._placeholder)
    let active = $derived(Boolean((backgroundHTML || $moduleBackgroundEmbedding) && selIdState.selId > -1 && chatReady))
    let parsedBackground = $derived.by(() => {
        void $ReloadGUIPointer
        if (!active) return ''
        return risuChatParser((backgroundHTML || '') + '\n' + ($moduleBackgroundEmbedding || ''), {chara:currentChar})
    })

    const BG_CACHE_MAX = 20
    const backgroundCache = new Map<string, string>()

    function cacheBackground(key: string, value: string) {
        if (backgroundCache.has(key)) {
            backgroundCache.delete(key)
        } else if (backgroundCache.size >= BG_CACHE_MAX) {
            const oldest = backgroundCache.keys().next().value
            if (oldest !== undefined) backgroundCache.delete(oldest)
        }
        backgroundCache.set(key, value)
    }

    let renderedMd = $state('')
    let renderedCharId = ''
    let renderRevision = 0
    let lastReloadPointer = get(ReloadGUIPointer)

    $effect(() => {
        const reloadPointer = $ReloadGUIPointer
        const reloadTriggered = reloadPointer !== lastReloadPointer
        lastReloadPointer = reloadPointer

        if (!active) {
            renderRevision += 1
            renderedMd = ''
            renderedCharId = ''
            return
        }
        const revision = ++renderRevision
        const input = parsedBackground
        const char = currentChar
        const nextCharId = char?.chaId ?? ''
        const activeChatId = currentChat?.id ?? ''
        const hideAllImages = Boolean(DBState.db?.hideAllImages)
        const returnCSSError = Boolean(DBState.db?.returnCSSError)
        const enabledModSig = Array.isArray(DBState.db?.enabledModules) ? DBState.db.enabledModules.join(',') : ''
        const charModSig = Array.isArray(char?.modules) ? char.modules.join(',') : ''
        const cacheKey = `${nextCharId}\0${activeChatId}\0${hideAllImages ? '1' : '0'}\0${returnCSSError ? '1' : '0'}\0${enabledModSig}\0${charModSig}\0${input}`

        if (reloadTriggered) {
            backgroundCache.delete(cacheKey)
        } else {
            const cached = backgroundCache.get(cacheKey)
            if (cached !== undefined) {
                renderedCharId = nextCharId
                if (cached !== renderedMd) {
                    renderedMd = cached
                }
                return
            }
        }

        if (renderedCharId && renderedCharId !== nextCharId) {
            renderedMd = ''
        }
        void ParseMarkdown(input, char, 'back').then((md) => {
            if (revision !== renderRevision) return
            cacheBackground(cacheKey, md)
            renderedCharId = nextCharId
            if (md !== renderedMd) {
                renderedMd = md
            }
        }).catch((error) => {
            console.error('Failed to render background HTML', error)
        })
    })

</script>


{#if active && renderedMd}
    <div class="absolute top-0 left-0 w-full h-full">
        {@html renderedMd}
    </div>
{/if}