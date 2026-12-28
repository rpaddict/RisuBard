<script lang="ts">
    import { DBState } from 'src/ts/stores.svelte'
    import { sleep } from "src/ts/util"
    import { alertError } from "../../ts/alert"
    import { addMetadataToElement, getActiveAssetIndex, getDistance, ParseMarkdown, postTranslationParse, resolveInlayPlaceholders, trimMarkdown, type CbsConditions, type simpleCharacterArgument } from "../../ts/parser/parser.svelte"
    import { getLLMCache, translateHTML } from "../../ts/translator/translator"
    import { getCurrentCharacter } from "src/ts/storage/database.svelte";
    import { getFileSrc, getFileSrcSync } from "src/ts/globalApi.svelte";
    import { clearGenericChatImageStyles, isFirstMessageStudioManagedImage } from './chatImageHandling'
    import { retainedChatHtml } from './retainedChatHtml'
    import { inlayImageControls } from './inlayImageControls'
    import { debugTiming } from 'src/ts/debugTiming'

    interface Props {
        character?: simpleCharacterArgument|string|null
        firstMessage?: boolean
        idx?: number
        msgDisplay?: string
        name?: string
        role: string|null
        translated: boolean
        translating: boolean
        retranslate: boolean
        bodyRoot?: HTMLElement|null
        reloadKey?: string
        modelShortName: string
        renderRawStreaming?: boolean
        rawStreamingText?: string
        onRemoveInlay?: (id: string, occurrence: number) => void
    }

    let {
        character = null,
        idx = 0,
        firstMessage = false,
        msgDisplay,
        role,
        translated = $bindable(false),
        translating = $bindable(false),
        retranslate = $bindable(false),
        bodyRoot,
        reloadKey = '',
        modelShortName = '',
        renderRawStreaming = false,
        rawStreamingText = '',
        onRemoveInlay,
    }: Props =  $props()

    // svelte-ignore non_reactive_update
    let lastParsed = ''
    let lastCharId: string | null = null
    let lastChatId = -10

    const INITIAL_PENDING_HTML = '<div data-chat-initial-loading style="display:flex;align-items:center;gap:0.5rem;padding:0.5rem 0;opacity:0.45;pointer-events:none;" aria-busy="true"><span style="display:inline-block;width:0.75rem;height:0.75rem;border-radius:9999px;border:2px solid currentColor;border-top-color:transparent;animation:spin 0.9s linear infinite;"></span><span style="display:inline-block;height:0.65rem;width:6rem;border-radius:9999px;background:currentColor;opacity:0.35;"></span></div>'

    const getCharArgId = (arg: string | simpleCharacterArgument | null | undefined): string => {
        if (!arg) return ''
        return typeof arg === 'string' ? arg : (arg.chaId ?? '')
    }

    function getCbsCondition(){
        try{
            const cbsConditions:CbsConditions = {
                firstmsg: firstMessage ?? false,
                chatRole: role,
            }
            return cbsConditions
        }
        catch(e){
            return {
                firstmsg: firstMessage ?? false,
                chatRole: null,
            }
        }
    }

    let shouldRenderRawStreaming = $derived(renderRawStreaming && !translated && !retranslate)

    const markParsing = async (data: string, charArg: string | simpleCharacterArgument, chatID: number, tries?:number) => {
        // track 'translated' and 'retranslate' state
        translated;
        retranslate;
        let lastParsedQueue = ''
        let mode = 'notrim' as const
        try {
            const nextCharId = getCharArgId(charArg)
            if(lastCharId === null || lastCharId !== nextCharId || chatID !== lastChatId){
                lastParsedQueue = ''
                lastCharId = nextCharId
                lastChatId = chatID
                let translateText = false
                try {
                    // The Auto Translation checkbox is hidden while Translator Language is
                    // Disabled (''), so a stale autoTranslate must not keep translating.
                    if(DBState.db.autoTranslate && DBState.db.translator){
                        if(DBState.db.autoTranslateCachedOnly && DBState.db.translatorType === 'llm'){
                            const cache = DBState.db.translateBeforeHTMLFormatting
                            ? await getLLMCache(data)
                            : !DBState.db.legacyTranslation
                            ? await getLLMCache(await ParseMarkdown(data, charArg, 'pretranslate', chatID, getCbsCondition()))
                            : await getLLMCache(await ParseMarkdown(data, charArg, mode, chatID, getCbsCondition()))
                  
                            translateText = cache !== null
                        }
                        else{
                            translateText = true
                        }
                    }

                    const lastTranslated = translated

                    setTimeout(() => {
                            translated = translateText
                    }, 10)

                    // State change of `translated` triggers markParsing again,
                    // causing redundant translation attempts. Return the raw
                    // message so the {#await} block never resolves undefined.
                    if (lastTranslated !== translateText) {
                        return trimMarkdown(data)
                    }
                } catch (error) {
                    console.error(error)
                }
            }
            if(retranslate || translated){
                if (DBState.db.showTranslationLoading) {
                    lastParsed = `<div style="display:flex;justify-content:center;align-items:center;height:48px;"><div style="animation: spin 1s linear infinite; border-radius: 50%; height: 32px; width: 32px; border: 2px solid var(--color-primary); border-top: 2px solid transparent;"></div></div><style>@keyframes spin { to { transform: rotate(360deg); } }</style>`
                }

                let transResult
                
                if(DBState.db.translatorType === 'llm' && DBState.db.translateBeforeHTMLFormatting){
                    await sleep(100)
                    translating = true
                    data = await translateHTML(data, false, charArg, chatID, retranslate)
                    translating = false
                    const marked = await ParseMarkdown(data, charArg, 'normal', chatID, getCbsCondition())
                    lastParsedQueue = marked
                    lastCharId = nextCharId
                    transResult = marked
                }
                else if(!DBState.db.legacyTranslation){
                    const marked = await ParseMarkdown(data, charArg, 'pretranslate', chatID, getCbsCondition())
                    translating = true
                    const translated = trimMarkdown(await postTranslationParse(await translateHTML(marked, false, charArg, chatID, retranslate)))
                    translating = false
                    lastParsedQueue = translated
                    lastCharId = nextCharId
                    transResult = translated
                }
                else{
                    const marked = await ParseMarkdown(data, charArg, mode, chatID, getCbsCondition())
                    translating = true
                    const translated = trimMarkdown(await translateHTML(marked, false, charArg, chatID, retranslate))
                    translating = false
                    lastParsedQueue = translated
                    lastCharId = nextCharId
                    transResult = translated
                }

                setTimeout(() => {
                    retranslate = false
                }, 10);

                return transResult
            }
            else{
                const timingStart = performance.now()
                // Use 'normal' so ParseMarkdown keeps style blocks in its ephemeral
                // styleTokens map instead of 2x hex encoding/decoding via 'notrim'.
                const marked = await ParseMarkdown(data, charArg, 'normal', chatID, getCbsCondition())
                debugTiming.render(idx, performance.now() - timingStart)
                lastParsedQueue = marked
                lastCharId = nextCharId
                return marked
            }   
        } catch (error) {
            //retry
            if(tries > 2){
                const err = error as Error
                const wrapped = new Error(`Error while parsing chat message: ${err?.message ?? error}`)
                if(error instanceof Error){
                    wrapped.stack = error.stack
                }
                alertError(wrapped)
                return trimMarkdown(data)
            }
            return await markParsing(data, charArg, chatID, (tries ?? 0) + 1)
        }
        finally{
            //since trimMarkdown is fast, we don't need to cache it
            lastParsed = lastParsedQueue
        }
    }

    const checkImg = () => {
        if(!DBState.db.newImageHandlingBeta || !bodyRoot){
            return
        }
        const imgs = bodyRoot.querySelectorAll('img:not([src^="data:"]):not([src^="http:"]):not([src^="https:"]):not([src^="blob:"]):not([src^="file:"]):not([src^="tauri:"]):not([src^="/"]):not([noimage])') as NodeListOf<HTMLImageElement>
        
        if (imgs.length > 0) {
            const currentCharacter = getCurrentCharacter()
            const styl = currentCharacter.prebuiltAssetStyle
            const assetIndex = getActiveAssetIndex(currentCharacter)

            imgs.forEach(async (img) => {
                const studioManagedImage = isFirstMessageStudioManagedImage(img)
                if (studioManagedImage) clearGenericChatImageStyles(img)
                const name = img.getAttribute('src')?.toLowerCase() || ''

                if(
                    name.length > 200 ||
                    name.includes(':')
                ){
                    img.setAttribute('noimage', 'true')
                    return
                }
                
                const foundAsset = assetIndex.getLastWinningPath(name)
                if(foundAsset){
                    if (!studioManagedImage) {
                        img.classList.add('root-loaded-image')
                        img.classList.add('root-loaded-image-' + styl)
                    }
                    const syncUrl = typeof getFileSrcSync === 'function' ? getFileSrcSync(foundAsset) : null
                    img.src = syncUrl ?? await getFileSrc(foundAsset)
                    return
                }

                if(name.length < 3){
                    img.setAttribute('noimage', 'true')
                    return
                }
                const prefixLoc = name.lastIndexOf('.')
                const prefix = prefixLoc > 0 ? name.substring(0, prefixLoc) : ''
                let currentDistance = 1000
                let currentFound = ''
                for(const asset of assetIndex.iterPrefixEntries(prefix)){
                    const distance = getDistance(name, asset.name)
                    if(distance < currentDistance){
                        currentDistance = distance
                        currentFound = asset.path
                    }
                }
                if(currentFound){
                    const syncUrl = typeof getFileSrcSync === 'function' ? getFileSrcSync(currentFound) : null
                    const got = syncUrl ?? await getFileSrc(currentFound)
                    const name2 = img.getAttribute('src')?.toLowerCase() || ''
                    if(name === name2){
                        img.setAttribute('src', got)
                    }

                    if(!studioManagedImage && img.classList.length === 0){
                        img.classList.add('root-loaded-image')
                        img.classList.add('root-loaded-image-' + styl)
                    }
                    img.removeAttribute('noimage')
                }
                else{
                    img.setAttribute('noimage', 'true')
                }
            })
        }
    }

    let markParsingResult = $derived.by(() => {
        reloadKey
        return markParsing(msgDisplay, character, idx)
    })

    function onHtmlRendered() {
        checkImg()
        if (bodyRoot) resolveInlayPlaceholders(bodyRoot)
    }
</script>

{#if shouldRenderRawStreaming}
    <span class="whitespace-pre-wrap">{rawStreamingText}</span>
{:else}
    <span data-painter-body style="display: contents" use:inlayImageControls={onRemoveInlay} use:retainedChatHtml={{
        content: markParsingResult,
        format: (html) => addMetadataToElement(html, modelShortName),
        onRender: onHtmlRendered,
        pendingHtml: (translated || retranslate) && DBState.db.showTranslationLoading ? lastParsed : undefined,
        initialPendingHtml: INITIAL_PENDING_HTML,
        initialPendingDelayMs: 150,
    }}></span>
{/if}

<style>
    :global(.inlay-image-control) {
        position: relative;
        display: inline-block;
        max-width: 100%;
        vertical-align: middle;
    }
    :global(.inlay-image-control > img) { margin: 0; }
    :global([data-inline-editing]) {
        outline: 1px dashed color-mix(in srgb, var(--color-primary) 60%, transparent);
        outline-offset: 4px;
        border-radius: var(--risu-radius-sm);
        caret-color: var(--color-primary);
        cursor: text;
    }
    :global([data-inline-editing] [contenteditable="false"]) { cursor: default; user-select: none; }
    :global(.x-risu-risu-inlay-image > .inlay-image-control) { width: 100%; max-width: 20rem; }
    :global(.inlay-image-remove) {
        position: absolute;
        top: 0.5rem;
        right: 0.5rem;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 2.75rem;
        height: 2.75rem;
        border-radius: var(--risu-radius-lg);
        border: 1px solid var(--color-darkborderc);
        background: var(--color-darkbg);
        color: var(--color-textcolor);
        opacity: 0;
        pointer-events: none;
        cursor: pointer;
        transition: opacity 150ms;
    }
    :global(.inlay-image-control:hover > .inlay-image-remove),
    :global(.inlay-image-control:focus-within > .inlay-image-remove) {
        opacity: 1;
        pointer-events: auto;
    }
    :global(.inlay-image-remove:hover) { color: var(--color-danger); }
    :global(.inlay-image-remove:focus-visible) { outline: 2px solid var(--color-primary); outline-offset: 2px; }
    @media (hover: none) { :global(.inlay-image-remove) { opacity: 1; pointer-events: auto; } }
    @media (prefers-reduced-motion: reduce) { :global(.inlay-image-remove) { transition: none; } }
</style>
