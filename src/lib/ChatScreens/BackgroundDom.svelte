<script lang="ts">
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

    let renderedMd = $state('')
    let renderedCharId = ''
    let renderRevision = 0

    $effect(() => {
        void $ReloadGUIPointer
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
        if (renderedCharId && renderedCharId !== nextCharId) {
            renderedMd = ''
        }
        void ParseMarkdown(input, char, 'back').then((md) => {
            if (revision !== renderRevision) return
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