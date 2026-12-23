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

</script>


{#if active}
    {#key $ReloadGUIPointer}
        <div class="absolute top-0 left-0 w-full h-full">
            {#await ParseMarkdown(parsedBackground, currentChar, 'back') then md} 
                {@html md}
            {/await}
        </div>
    {/key}
{/if}