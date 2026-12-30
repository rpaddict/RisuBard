<script lang="ts">
    import { language } from "../../lang";
    import { tokenizeAccurate } from "../../ts/tokenizer";
    import { saveImage as saveAsset, type Chat, type character, getCurrentCharacter } from "../../ts/storage/database.svelte";
    import { convertCharacterToModule } from "src/ts/interchangeability";
    import { notifySuccess } from "src/ts/alert";
    import { DBState } from 'src/ts/stores.svelte';
    import { CharConfigSubMenu, MobileGUI, selectedCharID, hypaV3ModalOpen, characterEditorJumpRequest, type CharacterEditorJumpRequest } from "../../ts/stores.svelte";
    import { tick, untrack } from 'svelte';
    import { get } from 'svelte/store';
    import { PlusIcon, TrashIcon, DownloadIcon, HardDriveUploadIcon, ImageIcon, ImageOffIcon, RefreshCwIcon, ArrowUp, ArrowDown, TriangleAlertIcon, LayoutTemplateIcon, MergeIcon, SearchIcon, XIcon } from '@lucide/svelte'
    import Check from "../UI/GUI/CheckInput.svelte";
    import { addCharEmotion, addingEmotion, getCharImage, rmCharEmotion, selectCharImg, removeChar, changeCharImage, exportAllChats, importChat } from "../../ts/characters";
    import LoreBook from "./LoreBook/LoreBookSetting.svelte";
    import { getAuthorNoteDefaultText, selectMultipleFile, selectSingleFile } from "../../ts/util";
    import Help from "../Others/Help.svelte";
    import { exportChar } from "src/ts/characterCards";
    import { getElevenTTSVoices, getWebSpeechTTSVoices, getVOICEVOXVoices, oaiVoices, getNovelAIVoices } from "src/ts/process/tts";
    import { getFileSrc, assetFolderScan, scanCharacterAssetFolder } from "src/ts/globalApi.svelte";
    import { invalidateAssetsCache } from "src/ts/parser/parser.svelte";
    import { loadCharacterChatForMerge, mergeAndSaveCharacterChats } from "src/ts/risubard/chatListActions";
    import { doingChat, isAnyGenerating } from "src/ts/process/generationState";
    import { isWikiGenerating } from "src/ts/risubard/wikiGenerationState";
    import ChatMergeDialog from "./ChatMergeDialog.svelte";
    import { isNodeServer } from "src/ts/platform";
    import { tooltip } from "src/ts/gui/tooltip";
import { ASSET_VIEWER_IMAGE_EXTS, getAssetThumbnailSrc, openAssetViewer, hasImageAssets, resolveAssetExt } from "src/ts/assetViewer.svelte";
    import TextInput from "../UI/GUI/TextInput.svelte";
    import ShInput from "../UI/GUI/ShInput.svelte";
import ShButton from "../UI/GUI/ShButton.svelte";
    import { openBgmManager } from "../../ts/bgm/managerState.svelte";
    import ShAccordion from "../UI/GUI/ShAccordion.svelte";
    import NumberInput from "../UI/GUI/NumberInput.svelte";
    import TextAreaInput from "../UI/GUI/TextAreaInput.svelte";
    import Button from "../UI/GUI/Button.svelte";
    import SelectInput from "../UI/GUI/SelectInput.svelte";
    import OptionInput from "../UI/GUI/OptionInput.svelte";
    import RegexList from "./Scripts/RegexList.svelte";
    import TriggerList from "./Scripts/TriggerList.svelte";
    import OnboardingEditor from "./OnboardingEditor.svelte";
    import CheckInput from "../UI/GUI/CheckInput.svelte";
    import { updateInlayScreen } from "src/ts/process/inlayScreen";
    import { registerOnnxModel } from "src/ts/process/transformers";
    import MultiLangInput from "../UI/GUI/MultiLangInput.svelte";
    import { applyModule } from "src/ts/process/modules";
    import { exportCharacterPackage, importPackageToCharacter } from "src/ts/characterPackage";
    import { exportRegex, importRegex } from "src/ts/process/scripts";
    import SliderInput from "../UI/GUI/SliderInput.svelte";
    import FirstMessageStudioEditor from '../FirstMessageStudio/FirstMessageStudioEditor.svelte'
    import { createUniqueDisplayName } from 'src/ts/displayName'
    import { painterGalleryRequested } from 'src/ts/bardPainter/gallery'
    import BardPainterGallery from '../Others/BardPainterGallery.svelte'

    interface Props {
        subMenuOverride?: number
    }

    let { subMenuOverride }: Props = $props()
    let activeSubMenu = $derived(subMenuOverride ?? $CharConfigSubMenu)
    let currentCharacter = $derived(DBState.db.characters[$selectedCharID])
    let licensed = $derived(currentCharacter?.type === 'character' ? (currentCharacter as character).license : '')

    function commitCharacterName(): void {
        const character = DBState.db.characters[$selectedCharID]
        if (!character) return
        character.name = createUniqueDisplayName(character.name, DBState.db.characters, character.chaId)
    }

    let iconRemoveMode = $state(false)
    let pkgIncludeCharacter = $state(true)
    let pkgIncludeChats = $state(true)
    let pkgIncludeGallery = $state(false)
    let pkgIncludePersona = $state(true)
    let pkgIncludeInlays = $state(false)
    let mergeOpen = $state(false)

    function loadMergeChat(id: string): Promise<Chat> {
        return loadCharacterChatForMerge(DBState.db.characters[$selectedCharID] as character | undefined, id, (chat) => $state.snapshot(chat))
    }

    function mergeChats(ids: string[], name: string): Promise<void> {
        return mergeAndSaveCharacterChats(DBState.db.characters[$selectedCharID] as character | undefined, ids, name, {
            isBusy: () => $doingChat || $isAnyGenerating || $isWikiGenerating,
            snapshot: (chat) => $state.snapshot(chat),
        })
    }
    let viewSubMenu = $state(0)
    $effect(() => {
        if ($painterGalleryRequested && $painterGalleryRequested === currentCharacter?.chaId) {
            viewSubMenu = 3
            painterGalleryRequested.set(null)
        }
    })
    let firstMessageStudioOpen = $state(false)
    let emos:[string, string][] = $state([])
    let tokens = $state({
        desc: 0,
        firstMsg: 0,
        localNote: 0,
        charaNote: 0
    })

    // Per-field debounced token counts. Each field is its own effect so a change
    // to one can't disturb another, and the generation is bumped in the effect
    // (on input change) — not in the timer — so an in-flight tokenize is
    // invalidated the moment the input changes, not 400ms later when the timer
    // fires. Tokenizing is heavy (full CBS parse + encode), so it stays debounced
    // off the keystroke path.
    const cancelTokenizeField = (timerRef: { t: ReturnType<typeof setTimeout> | null, seq: number }) => {
        timerRef.seq += 1
        if (timerRef.t) {
            clearTimeout(timerRef.t)
            timerRef.t = null
        }
    }
    const tokenizeField = (
        getValue: () => string,
        apply: (n: number) => void,
        timerRef: { t: ReturnType<typeof setTimeout> | null, seq: number }
    ) => {
        const value = getValue()
        const seq = ++timerRef.seq
        if (timerRef.t) clearTimeout(timerRef.t)
        timerRef.t = setTimeout(() => {
            timerRef.t = null
            tokenizeAccurate(value).then(n => { if (seq === timerRef.seq) apply(n) })
        }, 400)
    }
    const descTok = { t: null as ReturnType<typeof setTimeout> | null, seq: 0 }
    const firstMsgTok = { t: null as ReturnType<typeof setTimeout> | null, seq: 0 }
    const localNoteTok = { t: null as ReturnType<typeof setTimeout> | null, seq: 0 }
    $effect.pre(() => {
        if (!currentCharacter) return
        if (activeSubMenu !== 0 || licensed === 'private') {
            cancelTokenizeField(descTok)
            return
        }
        tokenizeField(() => (currentCharacter as character).desc ?? '', n => tokens.desc = n, descTok)
        return () => cancelTokenizeField(descTok)
    });
    $effect.pre(() => {
        if (!currentCharacter) return
        if (activeSubMenu !== 0 || licensed === 'private') {
            cancelTokenizeField(firstMsgTok)
            return
        }
        tokenizeField(() => currentCharacter.firstMessage ?? '', n => tokens.firstMsg = n, firstMsgTok)
        return () => cancelTokenizeField(firstMsgTok)
    });
    $effect.pre(() => {
        if (!currentCharacter) return
        if (activeSubMenu !== 0) {
            cancelTokenizeField(localNoteTok)
            return
        }
        tokenizeField(() => currentCharacter.chats[currentCharacter.chatPage]?.note ?? '', n => tokens.localNote = n, localNoteTok)
        return () => cancelTokenizeField(localNoteTok)
    });


    const charAssetPageSize = 24
    let visibleAssetCount = $state(charAssetPageSize)
    let additionalAssetSearch = $state('')
    let lastAssetCharId = ''
    let assetFileExtensions:Record<string, string> = $state({})
    let assetFilePath:Record<string, string> = $state({})
    const loadingAssetPreviews = new Set<string>()
    let filteredAdditionalAssets = $derived.by(() => {
        if (currentCharacter?.type !== 'character') {
            return [] as { asset: [string, string, string]; index: number }[]
        }
        const additionalAssets = (currentCharacter as character).additionalAssets ?? []
        const query = additionalAssetSearch.trim().toLowerCase()
        const indexed = additionalAssets.map((asset, index) => ({ asset, index }))
        return query
            ? indexed.filter(({ asset }) => (asset?.[0] ?? '').toLowerCase().includes(query))
            : indexed
    })

    // Character Assistant links: reveal a field or an alternate greeting once
    // its tab has rendered, then take the request so the assistant knows.
    let alternateGreetingsOpen = $state(false)
    $effect(() => {
        const request = $characterEditorJumpRequest
        if (request && (request.kind === 'field' || request.kind === 'greeting')) untrack(() => void revealJumpTarget(request))
    })
    async function revealJumpTarget(request: CharacterEditorJumpRequest) {
        if (request.kind === 'greeting') alternateGreetingsOpen = true
        const selector = request.kind === 'greeting'
            ? `[data-alternate-greeting="${request.index}"]`
            : request.kind === 'field' ? `[data-char-field="${request.field === 'lua' ? 'trigger' : request.field}"]` : ''
        let target: HTMLElement | null = null
        for (let frame = 0; frame < 60 && !target; frame++) {
            await tick()
            target = document.querySelector<HTMLElement>(selector)
            if (!target) await new Promise((resolve) => requestAnimationFrame(resolve))
        }
        if (!target || get(characterEditorJumpRequest)?.nonce !== request.nonce) return
        characterEditorJumpRequest.set(null)
        target.scrollIntoView({ block: 'center' })
        let input: HTMLElement | null = target.querySelector('textarea, input')
        for (let sibling = target.nextElementSibling; !input && sibling && !sibling.matches('[data-char-field]'); sibling = sibling.nextElementSibling) {
            input = sibling.matches('textarea, input') ? sibling as HTMLElement : sibling.querySelector('textarea, input')
        }
        input?.focus({ preventScroll: true })
    }

    $effect.pre(() => {
        if (!currentCharacter) return
        emos = currentCharacter.emotionImages
    });


    $effect.pre(() => {
        if (!currentCharacter) return
        const nextChaId = currentCharacter.chaId ?? ''
        if (nextChaId !== lastAssetCharId) {
            lastAssetCharId = nextChaId
            visibleAssetCount = charAssetPageSize
            additionalAssetSearch = ''
            assetFilePath = {}
            assetFileExtensions = {}
            loadingAssetPreviews.clear()
        }
        if (activeSubMenu !== 1 || viewSubMenu !== 2 || !DBState.db.useAdditionalAssetsPreview) {
            return
        }
        if (currentCharacter.type !== 'character') {
            return
        }
        if (filteredAdditionalAssets.length === 0) {
            return
        }
        const visibleAssets = filteredAdditionalAssets.slice(0, visibleAssetCount)
        const pendingKeys: string[] = []
        const nextExts: Record<string, string> = {}
        let hasNewExts = false
        for (let i = 0; i < visibleAssets.length; i++) {
            const asset = visibleAssets[i].asset
            const assetKey = asset?.[1]
            if (!assetKey || assetFilePath[assetKey] || loadingAssetPreviews.has(assetKey)) {
                continue
            }
            const ext = resolveAssetExt(asset)
            if (assetFileExtensions[assetKey] !== ext) {
                nextExts[assetKey] = ext
                hasNewExts = true
            }
            loadingAssetPreviews.add(assetKey)
            pendingKeys.push(assetKey)
        }
        if (hasNewExts) {
            assetFileExtensions = { ...assetFileExtensions, ...nextExts }
        }
        if (pendingKeys.length > 0) {
            const targetCharId = nextChaId
            void Promise.all(
                pendingKeys.map(async (assetKey) => {
                    try {
                        const filePath = await getFileSrc(assetKey)
                        return [assetKey, filePath] as const
                    } finally {
                        loadingAssetPreviews.delete(assetKey)
                    }
                })
            ).then((entries) => {
                if (lastAssetCharId !== targetCharId) return
                const updates: Record<string, string> = {}
                for (const [assetKey, filePath] of entries) {
                    if (filePath) updates[assetKey] = filePath
                }
                if (Object.keys(updates).length > 0) {
                    assetFilePath = { ...assetFilePath, ...updates }
                }
            })
        }
    });

    $effect.pre(() => {
        if (!currentCharacter) return
        if (currentCharacter.ttsMode === 'novelai' && (currentCharacter as character).naittsConfig === undefined) {
            (currentCharacter as character).naittsConfig = {
                customvoice: false,
                voice: 'Aini',
                version: 'v2'
            };
        }
    });
    $effect.pre(() => {
        if (!currentCharacter) return
        if (currentCharacter.ttsMode === 'gptsovits' && (currentCharacter as character).gptSoVitsConfig === undefined) {
            (currentCharacter as character).gptSoVitsConfig = {
                url: '',
                use_auto_path: false,
                ref_audio_path: '',
                use_long_audio: false,
                ref_audio_data: {
                    fileName: '',
                    assetId: ''  
                },
                volume: 1.0,
                text_lang: 'auto',
                text: 'en',
                use_prompt: false,
                prompt_lang: 'en',
                top_p: 1,
                temperature: 0.7,
                speed: 1,
                top_k: 5,
                text_split_method: 'cut0',
            };
        }
    });

    let fishSpeechModels:{
        _id:string,
        title:string,
        description:string
    }[] = $state([])

    $effect.pre(() => {
        if (!currentCharacter) return
        if (currentCharacter.ttsMode === 'openai' && (currentCharacter as character).oaiTTSConfig === undefined) {
            (currentCharacter as character).oaiTTSConfig = {
                enabled: false,
                format: 'mp3',
            };
        }
    });

    $effect.pre(() => {
        if (!currentCharacter) return
        if (currentCharacter.ttsMode === 'fishspeech' && (currentCharacter as character).fishSpeechConfig === undefined) {
            (currentCharacter as character).fishSpeechConfig = {
                model: {
                    _id: '',
                    title: '',
                    description: ''
                },
                chunk_length: 200,
                normalize: false,
            };
        }
    });


    async function getFishSpeechModels() {
        try {
            const res = await fetch(`https://api.fish.audio/model?self=true`, {
                headers: {
                    'Authorization': `Bearer ${DBState.db.fishSpeechKey}`
                }
            });
            const data = await res.json();
            console.log(data.items);
            console.log(DBState.db.characters[$selectedCharID])
            
            if (Array.isArray(data.items)) {
                fishSpeechModels = data.items.map((item) => ({
                    _id: item._id || '',
                    title: item.title || '',
                    description: item.description || ''
                }));
            } else {
                console.error('Expected an array of items, but received:', data.items);
                fishSpeechModels = [];
            }
        } catch (error) {
            console.error('Error fetching fish speech models:', error);
            fishSpeechModels = [];
        }
    }

    function moveAlternateGreetingUp(index: number) {
        if(index === 0) return
        if(DBState.db.characters[$selectedCharID].type === 'character'){
            let alternateGreetings = DBState.db.characters[$selectedCharID].alternateGreetings
            let temp = alternateGreetings[index]
            alternateGreetings[index] = alternateGreetings[index - 1]
            alternateGreetings[index - 1] = temp
            DBState.db.characters[$selectedCharID].alternateGreetings = alternateGreetings
        }
    }

    function moveAlternateGreetingDown(index: number) {
        if(index === DBState.db.characters[$selectedCharID].alternateGreetings.length - 1) return
        if(DBState.db.characters[$selectedCharID].type === 'character'){
            let alternateGreetings = DBState.db.characters[$selectedCharID].alternateGreetings
            let temp = alternateGreetings[index]
            alternateGreetings[index] = alternateGreetings[index + 1]
            alternateGreetings[index + 1] = temp
            DBState.db.characters[$selectedCharID].alternateGreetings = alternateGreetings
        }
    }

</script>

{#snippet assetViewerButton()}
    {@const showViewer = DBState.db.characters[$selectedCharID].type === 'character' && hasImageAssets((DBState.db.characters[$selectedCharID] as character).additionalAssets)}
    {@const showReload = isNodeServer && DBState.db.characters[$selectedCharID].type === 'character'}
    {#if showViewer || showReload}
        <div class="mb-3 flex w-full gap-2">
            {#if showViewer}
                <ShButton
                    className="min-w-0 flex-1"
                    onclick={() => openAssetViewer(DBState.db.characters[$selectedCharID].name, (DBState.db.characters[$selectedCharID] as character).additionalAssets)}
                >
                    <ImageIcon size={16} />
                    <span class="truncate">{language.viewInAssetViewer}</span>
                </ShButton>
            {/if}
            {#if showReload}
                <span class="flex shrink-0" class:flex-1={!showViewer} use:tooltip={language.assetFolderScanHelp}>
                    <ShButton className="w-full" disabled={assetFolderScan.busy}
                        onclick={() => scanCharacterAssetFolder(DBState.db.characters[$selectedCharID].chaId)}>
                        <RefreshCwIcon size={16} class={assetFolderScan.busy ? 'animate-spin' : ''} />
                        <span>{language.assetFolderScan}</span>
                    </ShButton>
                </span>
            {/if}
        </div>
    {/if}
{/snippet}

{#if currentCharacter}
{#if activeSubMenu === 0}
    {#if licensed !== 'private'}
        <h2 class="mb-2 text-2xl font-bold">{language.characterInfo}</h2>
        <span class="text-textcolor">{language.characterName}</span>
        <ShInput className="mt-2 mb-4" autocomplete="off" placeholder={language.characterName} bind:value={DBState.db.characters[$selectedCharID].name} onblur={commitCharacterName} />
        <span data-char-field="desc" class="text-textcolor">{language.description} <Help key="charDesc"/></span>
        <TextAreaInput highlight margin="both" autocomplete="off" bind:value={(DBState.db.characters[$selectedCharID] as character).desc}></TextAreaInput>
        <span class="text-textcolor2 mb-6 text-sm">{tokens.desc} {language.tokens}</span>
        <div class="flex items-center justify-between gap-2" data-char-field="firstMessage">
            <span class="text-textcolor">{language.firstMessage} <Help key="charFirstMessage"/></span>
            <ShButton className="shrink-0" onclick={() => firstMessageStudioOpen = true}>
                <LayoutTemplateIcon size={15}/>
                <span>{language.firstMessageStudio}</span>
            </ShButton>
        </div>
        <TextAreaInput highlight margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].firstMessage}></TextAreaInput>
        <span class="text-textcolor2 mb-6 text-sm">{tokens.firstMsg} {language.tokens}</span>

        <div data-alternate-greetings class="mb-6">
            <ShAccordion
                name={`${language.altGreet} (${DBState.db.characters[$selectedCharID].alternateGreetings.length})`}
                variant="card"
                bind:open={alternateGreetingsOpen}
            >
                <table class="contain w-full max-w-full tabler">
                    <tbody>
                    <tr>
                        <th class="font-medium">{language.value}</th>
                        <th class="font-medium cursor-pointer w-8">
                            <button class="hover:text-primary" onclick={() => {
                                if(DBState.db.characters[$selectedCharID].type === 'character'){
                                    let alternateGreetings = DBState.db.characters[$selectedCharID].alternateGreetings
                                    alternateGreetings.push('')
                                    DBState.db.characters[$selectedCharID].alternateGreetings = alternateGreetings
                                }
                            }}>
                                <PlusIcon />
                            </button>
                        </th>
                    </tr>
                    {#if DBState.db.characters[$selectedCharID].alternateGreetings.length === 0}
                        <tr>
                            <td colspan="2">{language.noData}</td>
                        </tr>
                    {/if}
                    {#each DBState.db.characters[$selectedCharID].alternateGreetings as bias, i}
                        <tr data-alternate-greeting={i}>
                            <td class="font-medium truncate">
                                <TextAreaInput highlight bind:value={DBState.db.characters[$selectedCharID].alternateGreetings[i]} placeholder="..." fullwidth />
                            </td>
                            <th class="font-medium cursor-pointer w-8">
                                <div class="flex flex-col items-center">
                                    <button class="hover:text-primary p-1" onclick={() => moveAlternateGreetingUp(i)} disabled={i === 0}>
                                        <ArrowUp size={16} />
                                    </button>
                                    <button class="hover:text-primary p-1" onclick={() => moveAlternateGreetingDown(i)} disabled={i === DBState.db.characters[$selectedCharID].alternateGreetings.length - 1}>
                                        <ArrowDown size={16} />
                                    </button>
                                    <button class="hover:text-draculared p-1" onclick={() => {
                                        if(DBState.db.characters[$selectedCharID].type === 'character'){
                                            DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].fmIndex = -1
                                            let alternateGreetings = DBState.db.characters[$selectedCharID].alternateGreetings
                                            alternateGreetings.splice(i, 1)
                                            DBState.db.characters[$selectedCharID].alternateGreetings = alternateGreetings
                                        }
                                    }}>
                                        <TrashIcon size={16} />
                                    </button>
                                </div>
                            </th>
                        </tr>
                    {/each}
                    </tbody>
                </table>
            </ShAccordion>
        </div>
    {/if}
    <span class="text-textcolor">{language.authorNote} <Help key="chatNote"/></span>
    <TextAreaInput
        margin="both"
        autocomplete="off"
        bind:value={DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].note}
        highlight
        placeholder={getAuthorNoteDefaultText()}
    />
    <span class="text-textcolor2 mb-6 text-sm">{tokens.localNote} {language.tokens}</span>

    <section data-wiki-guide-injection class="wiki-guide-injection">
        <div class="wiki-guide-heading">
            <strong>{language.risuBardWikiPrompt.injectionTitle}</strong>
            <p>{language.risuBardWikiPrompt.injectionDescription}</p>
        </div>
        <span class="text-textcolor">{language.risuBardWikiPrompt.characterGuide}</span>
        <TextAreaInput
            margin="both"
            autocomplete="off"
            bind:value={DBState.db.characters[$selectedCharID].risuBardWikiGuide}
            placeholder={language.risuBardWikiPrompt.characterGuidePlaceholder}
        />
        <span class="text-textcolor">{language.risuBardWikiPrompt.chatGuide}</span>
        <TextAreaInput
            margin="both"
            autocomplete="off"
            bind:value={DBState.db.characters[$selectedCharID].chats[DBState.db.characters[$selectedCharID].chatPage].risuBardWikiGuide}
            placeholder={language.risuBardWikiPrompt.chatGuidePlaceholder}
        />
    </section>

{:else if licensed === 'private'}
    <span>You are not allowed</span>
    {(() => {
        if (subMenuOverride === undefined) $CharConfigSubMenu = 0
    })()}
{:else if activeSubMenu === 1}
    {#if !$MobileGUI}
        <h2 class="mb-2 text-2xl font-bold">{language.characterDisplay}</h2>
    {/if}

    {@render assetViewerButton()}

    <div class="flex w-full flex-wrap rounded-md border border-selected mb-4">
        <button onclick={() => {
            viewSubMenu = 0
        }} class="p-2 flex-1" class:bg-selected={viewSubMenu === 0}>
            <span>{language.charIconAndScreen}</span>
        </button>
        <button onclick={() => {
            viewSubMenu = 2
        }} class="p-2 flex-1 border-r border-l border-selected" class:bg-selected={viewSubMenu === 2}>
            <span>{language.additionalAssets}</span>
        </button>
        <button onclick={() => { viewSubMenu = 3 }} class="p-2 flex-1" class:bg-selected={viewSubMenu === 3}>
            <span>그림 갤러리</span>
        </button>
    </div>

    {#if viewSubMenu === 3}
        {#key currentCharacter.chaId}<BardPainterGallery bot={currentCharacter as character}/>{/key}
    {:else if viewSubMenu === 0}
            <span class="block text-textcolor mb-2">{language.charIcon}</span>
            <div class="p-2 border-darkborderc border rounded-md flex flex-wrap gap-2">
                {#if DBState.db.characters[$selectedCharID].image !== '' && DBState.db.characters[$selectedCharID].image}
                    <button onclick={() => {
                        if(
                            DBState.db.characters[$selectedCharID].type === 'character' &&
                            DBState.db.characters[$selectedCharID].image !== '' &&
                            DBState.db.characters[$selectedCharID].image &&
                            iconRemoveMode
                        ){
                            DBState.db.characters[$selectedCharID].image = ''
                            if((DBState.db.characters[$selectedCharID] as character).ccAssets && (DBState.db.characters[$selectedCharID] as character).ccAssets.length > 0){
                                changeCharImage($selectedCharID, 0)
                            }
                            iconRemoveMode = false
                        }
                    }}>
                        {#await getCharImage(DBState.db.characters[$selectedCharID].image, (DBState.db.characters[$selectedCharID] as character).largePortrait ? 'lgcss' : 'css')}
                            <div
                                class="rounded-md h-24 w-24 shadow-lg bg-textcolor2 cursor-pointer ring-3 transition-shadow"
                                class:ring-draculared={iconRemoveMode}
    ></div>
                        {:then im}
                            <div
                                class="rounded-md h-24 w-24 shadow-lg bg-textcolor2 cursor-pointer ring-3 transition-shadow"
                                class:ring-draculared={iconRemoveMode}
                                style={im}
    ></div>     
                        {/await}
                    </button>
                {/if}
                {#if (DBState.db.characters[$selectedCharID] as character).ccAssets}
                    {#each (DBState.db.characters[$selectedCharID] as character).ccAssets as assets, i}
                        <button onclick={async () => {
                            if(!iconRemoveMode){
                                changeCharImage($selectedCharID, i)
                            }
                            else if(DBState.db.characters[$selectedCharID].type === 'character'){
                                (DBState.db.characters[$selectedCharID] as character).ccAssets.splice(i, 1)
                                iconRemoveMode = false
                            }
                        }}>
                            {#await getCharImage(assets.uri, (DBState.db.characters[$selectedCharID] as character).largePortrait ? 'lgcss' : 'css')}
                                <div
                                    class="rounded-md h-24 w-24 shadow-lg bg-textcolor2 cursor-pointer hover:ring-3 transition-shadow"
                                    class:ring-draculared={iconRemoveMode} class:ring-3={iconRemoveMode}
    ></div>
                            {:then im}
                                <div
                                    class="rounded-md h-24 w-24 shadow-lg bg-textcolor2 cursor-pointer hover:ring-3 transition-shadow"
                                    style={im} class:ring-draculared={iconRemoveMode} class:ring-3={iconRemoveMode}
    ></div>     
                            {/await}
                        </button>
                    {/each}
                {/if}
                <button onclick={async () => {await selectCharImg($selectedCharID);}}>
                    <div
                        class="rounded-md h-24 w-24 cursor-pointer border-darkborderc border border-dashed flex justify-center items-center hover:border-primary"
                        style={(DBState.db.characters[$selectedCharID] as character).largePortrait ? 'height: 10.66rem;' : ''}
                    >
                        <PlusIcon />
                    </div>
                </button>
            </div>
            <div class="flex w-full items-end justify-end mt-2">
                <button class={iconRemoveMode ? "text-draculared" : "text-textcolor2 hover:text-textcolor"} onclick={() => {
                    iconRemoveMode = !iconRemoveMode
                }}>
                    <TrashIcon size="18" />
                </button>
            </div>

        {#if DBState.db.characters[$selectedCharID].image !== ''}
            <div class="flex items-center mt-4">
                <Check bind:check={(DBState.db.characters[$selectedCharID] as character).largePortrait} name={language.largePortrait}/>
            </div>
        {/if}

            {#if DBState.db.characters[$selectedCharID].type === 'character'}
                {@const bgmCharacter = DBState.db.characters[$selectedCharID] as character}
                <span class="block text-textcolor mt-6 mb-2">{language.bgm.characterSet}</span>
                <div class="flex items-center gap-2 mb-1" data-bgm-character-set>
                    <SelectInput className="flex-1" ariaLabel={language.bgm.characterSet} bind:value={() => bgmCharacter.bgmSetId ?? '', (value) => { bgmCharacter.bgmSetId = value ? String(value) : undefined }}>
                        <OptionInput value="">{language.bgm.characterSetDefault.replace('{name}', DBState.db.bgmLibrary?.sets.find(set => set.id === DBState.db.bgmLibrary?.defaultSetId)?.name ?? '')}</OptionInput>
                        {#each DBState.db.bgmLibrary?.sets ?? [] as set (set.id)}
                            <OptionInput value={set.id}>{set.name}</OptionInput>
                        {/each}
                    </SelectInput>
                    <ShButton variant="outline" size="sm" onclick={() => openBgmManager(bgmCharacter.bgmSetId ?? '')}>{language.bgm.manage}</ShButton>
                </div>
                <span class="text-textcolor2 text-xs">{language.bgm.characterSetHelp}</span>
            {/if}

            <span class="block text-textcolor mt-6 mb-2">{language.viewScreen}</span>
            <SelectInput className="mb-2" bind:value={DBState.db.characters[$selectedCharID].viewScreen} onchange={() => {
                DBState.db.characters[$selectedCharID] = updateInlayScreen((DBState.db.characters[$selectedCharID] as character))
            }}>
                <OptionInput value="none">{language.none}</OptionInput>
                <OptionInput value="emotion">{language.emotionImage}</OptionInput>
                <OptionInput value="imggen">{language.imageGeneration}</OptionInput>
            </SelectInput>

        {#if DBState.db.characters[$selectedCharID].viewScreen === 'emotion'}
            <span class="text-textcolor mt-6">{language.emotionImage} <Help key="emotion"/></span>
            <span class="text-textcolor2 text-xs">{language.emotionWarn}</span>

            <div class="w-full max-w-full border border-selected p-2 rounded-md">

                <table class="w-full max-w-full tabler">
                    <tbody>
                    <tr>
                        <th class="font-medium w-1/3">{language.image}</th>
                        <th class="font-medium w-1/2">{language.emotion}</th>
                        <th class="font-medium"></th>
                    </tr>
                    {#if DBState.db.characters[$selectedCharID].emotionImages.length === 0}
                        <tr>
                            <td colspan="3">{language.noImages}</td>
                        </tr>
                    {:else}
                        {#each emos as emo, i}
                            <tr>
                                {#await getCharImage(emo[1], 'plain')}
                                    <td class="font-medium truncate w-1/3"></td>
                                {:then im}
                                    <td class="font-medium truncate w-1/3"><img src={im} alt="img" class="w-full"></td>                        
                                {/await}
                                <td class="font-medium truncate w-1/2">
                                    <TextInput marginBottom size='lg' bind:value={DBState.db.characters[$selectedCharID].emotionImages[i][0]} />
                                </td>
                                <td>
                                    <button class="font-medium cursor-pointer hover:text-draculared" onclick={() => {
                                        rmCharEmotion($selectedCharID,i)
                                    }}><TrashIcon /></button>
                                </td>

                            </tr>
                        {/each}
                    {/if}
                    </tbody>
                </table>

            </div>

            <div class="text-textcolor2 hover:text-textcolor mt-2 flex">
                {#if !$addingEmotion}
                    <button class="cursor-pointer hover:text-primary" onclick={() => {addCharEmotion($selectedCharID)}}>
                        <PlusIcon />
                    </button>
                {:else}
                    <span>Loading...</span>
                {/if}
            </div>

            {#if (DBState.db.characters[$selectedCharID] as character).inlayViewScreen}
                <span class="text-textcolor mt-2">{language.imgGenInstructions}</span>
                <TextAreaInput highlight bind:value={(DBState.db.characters[$selectedCharID] as character).newGenData.emotionInstructions} />
            {/if}

            <CheckInput bind:check={(DBState.db.characters[$selectedCharID] as character).inlayViewScreen} name={language.inlayViewScreen} onChange={() => {
                if(DBState.db.characters[$selectedCharID].type === 'character'){
                    if((DBState.db.characters[$selectedCharID] as character).inlayViewScreen && (DBState.db.characters[$selectedCharID] as character).additionalAssets === undefined){
                        (DBState.db.characters[$selectedCharID] as character).additionalAssets = []
                    }else if(!(DBState.db.characters[$selectedCharID] as character).inlayViewScreen && (DBState.db.characters[$selectedCharID] as character).additionalAssets.length === 0){
                        (DBState.db.characters[$selectedCharID] as character).additionalAssets = undefined
                    }
                    
                    DBState.db.characters[$selectedCharID] = updateInlayScreen((DBState.db.characters[$selectedCharID] as character))
                }
            }}/>
        {/if}
        {#if DBState.db.characters[$selectedCharID].viewScreen === 'imggen'}
            <span class="text-textcolor mt-6">{language.imageGeneration} <Help key="imggen"/></span>
            <span class="text-textcolor2 text-xs">{language.emotionWarn}</span>
            
            <span class="text-textcolor mt-2">{language.imgGenPrompt}</span>
            <TextAreaInput highlight bind:value={(DBState.db.characters[$selectedCharID] as character).newGenData.prompt} />
            <span class="text-textcolor mt-2">{language.imgGenNegatives}</span>
            <TextAreaInput highlight bind:value={(DBState.db.characters[$selectedCharID] as character).newGenData.negative} />
            <span class="text-textcolor mt-2">{language.imgGenInstructions}</span>
            <TextAreaInput highlight bind:value={(DBState.db.characters[$selectedCharID] as character).newGenData.instructions} />

            <CheckInput bind:check={(DBState.db.characters[$selectedCharID] as character).inlayViewScreen} name={language.inlayViewScreen} onChange={() => {
                if((DBState.db.characters[$selectedCharID] as character).type === 'character'){
                    (DBState.db.characters[$selectedCharID] as character) = updateInlayScreen((DBState.db.characters[$selectedCharID] as character))
                }
            }}/>
        {/if}
    {:else if viewSubMenu === 2}

            {#if DBState.db.newImageHandlingBeta}
            <CheckInput bind:check={DBState.db.characters[$selectedCharID].prebuiltAssetCommand} name={language.insertAssetPrompt}/>

            {#if DBState.db.characters[$selectedCharID].prebuiltAssetCommand}

            <span class="text-textcolor mt-2">{language.assetStyle}</span>
            <SelectInput className="mb-2" bind:value={DBState.db.characters[$selectedCharID].prebuiltAssetStyle}>
                <OptionInput value="">{language.static}</OptionInput>
                <OptionInput value="dynamic">{language.dynamic}</OptionInput>
            </SelectInput>
            {/if}
            {/if}
            <div class="w-full max-w-full border border-selected rounded-md p-2 mt-2">
                <div data-additional-assets-toolbar class="flex flex-wrap items-center gap-2 pb-2 border-b border-darkborderc">
                    <div class="relative min-w-0 flex-1">
                        <SearchIcon size={15} class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-textcolor2" />
                        <ShInput
                            data-additional-assets-search
                            className="pl-8 pr-8"
                            autocomplete="off"
                            aria-label={language.search}
                            placeholder={language.search}
                            bind:value={additionalAssetSearch}
                            oninput={() => { visibleAssetCount = charAssetPageSize }}
                        />
                        {#if additionalAssetSearch}
                            <button
                                type="button"
                                class="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-textcolor2 hover:text-textcolor"
                                aria-label={language.close}
                                onclick={() => {
                                    additionalAssetSearch = ''
                                    visibleAssetCount = charAssetPageSize
                                }}
                            >
                                <XIcon size={14} />
                            </button>
                        {/if}
                    </div>
                    {#if DBState.db.characters[$selectedCharID].type === 'character' && hasImageAssets((DBState.db.characters[$selectedCharID] as character).additionalAssets)}
                        <ShButton
                            variant="outline"
                            data-additional-assets-viewer
                            onclick={() => openAssetViewer(
                                DBState.db.characters[$selectedCharID].name,
                                (DBState.db.characters[$selectedCharID] as character).additionalAssets,
                                { initialSearch: additionalAssetSearch }
                            )}
                        >
                            <ImageIcon size={16} />
                            <span>{language.viewInAssetViewer}</span>
                        </ShButton>
                    {/if}
                </div>
                <table class="contain w-full max-w-full tabler mt-2">
                <tbody>
                    <tr>
                        <th class="font-medium">{language.value}</th>
                        <th class="font-medium cursor-pointer w-10">
                            <button class="hover:text-primary" onclick={async () => {
                                if(DBState.db.characters[$selectedCharID].type === 'character'){
                                    const da = await selectMultipleFile(['png', 'webp', 'mp4', 'mp3', 'gif', 'jpeg', 'jpg', 'ttf', 'otf', 'css', 'webm', 'woff', 'woff2', 'svg', 'avif'])
                                    DBState.db.characters[$selectedCharID].additionalAssets = DBState.db.characters[$selectedCharID].additionalAssets ?? []
                                    if(!da){
                                        return
                                    }
                                    for(const f of da){
                                        const img = f.data
                                        const name = f.name
                                        const extension = name.split('.').pop().toLowerCase()
                                        const imgp = await saveAsset(img,'', extension)
                                        DBState.db.characters[$selectedCharID].additionalAssets.push([name, imgp, extension])
                                    }
                                    const charRef = DBState.db.characters[$selectedCharID]
                                    charRef.additionalAssets = charRef.additionalAssets.slice()
                                    invalidateAssetsCache(charRef.additionalAssets, `char:${charRef.chaId}`)
                                }
                            }}>
                                <PlusIcon />
                            </button>
                        </th>
                    </tr>
                    {#if (!DBState.db.characters[$selectedCharID].additionalAssets) || DBState.db.characters[$selectedCharID].additionalAssets.length === 0}
                        <tr>
                            <td class="text-textcolor2"> No Assets</td>
                        </tr>
                    {:else if filteredAdditionalAssets.length === 0}
                        <tr>
                            <td class="text-textcolor2">{language.noData}</td>
                        </tr>
                    {:else}
                        {#each filteredAdditionalAssets.slice(0, visibleAssetCount) as { asset: assets, index: origIndex }}
                            <tr>
                                <td class="font-medium truncate">
                                    {#if assetFilePath[assets[1]] && DBState.db.useAdditionalAssetsPreview}
                                        {#if assetFileExtensions[assets[1]] === 'mp4'}
                                        <!-- svelte-ignore a11y_media_has_caption -->
                                            <video controls preload="metadata" class="mt-2 px-2 w-full m-1 rounded-md"><source src={assetFilePath[assets[1]]} type="video/mp4"></video>
                                        {:else if assetFileExtensions[assets[1]] === 'mp3'}
                                            <audio controls preload="metadata" class="mt-2 px-2 w-full h-16 m-1 rounded-md" loop><source src={assetFilePath[assets[1]]} type="audio/mpeg"></audio>
                                        {:else if ASSET_VIEWER_IMAGE_EXTS.includes(assetFileExtensions[assets[1]])}
                                            <button
                                                type="button"
                                                class="m-1 rounded-md overflow-hidden border border-transparent hover:border-borderc focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-borderc/50"
                                                title={language.viewInAssetViewer}
                                                onclick={() => openAssetViewer(
                                                    DBState.db.characters[$selectedCharID].name,
                                                    (DBState.db.characters[$selectedCharID] as character).additionalAssets,
                                                    { initialSearch: additionalAssetSearch, initialPath: assets[1] }
                                                )}
                                            >
                                                <img loading="lazy" decoding="async" src={getAssetThumbnailSrc(assetFilePath[assets[1]], assetFileExtensions[assets[1]])} class="w-16 h-16 object-cover block" alt={assets[0]}/>
                                            </button>
                                        {/if}
                                    {/if}
                                    <ShInput
                                        className="mb-4"
                                        autocomplete="off"
                                        bind:value={DBState.db.characters[$selectedCharID].additionalAssets[origIndex][0]}
                                        oninput={() => {
                                            const charRef = DBState.db.characters[$selectedCharID]
                                            if (charRef?.type === 'character') {
                                                invalidateAssetsCache(charRef.additionalAssets, `char:${charRef.chaId}`)
                                            }
                                        }}
                                        onchange={() => {
                                            const charRef = DBState.db.characters[$selectedCharID]
                                            if (charRef?.type === 'character' && Array.isArray(charRef.additionalAssets)) {
                                                charRef.additionalAssets = charRef.additionalAssets.slice()
                                                invalidateAssetsCache(charRef.additionalAssets, `char:${charRef.chaId}`)
                                            }
                                        }}
                                        placeholder="..."
                                    />
                                </td>
                                
                                <th class="font-medium cursor-pointer w-10">
                                    <button class="hover:text-draculared" onclick={() => {
                                        if(DBState.db.characters[$selectedCharID].type === 'character'){
                                            const charRef = DBState.db.characters[$selectedCharID]
                                            charRef.chats[charRef.chatPage].fmIndex = -1
                                            let additionalAssets = charRef.additionalAssets
                                            additionalAssets.splice(origIndex, 1)
                                            charRef.additionalAssets = additionalAssets.slice()
                                            invalidateAssetsCache(charRef.additionalAssets, `char:${charRef.chaId}`)
                                        }
                                    }}>
                                        <TrashIcon />
                                    </button>
                                    {#if DBState.db.useAdditionalAssetsPreview}
                                        <button class="hover:text-primary" class:text-textcolor2={DBState.db.characters[$selectedCharID].prebuiltAssetExclude?.includes?.(assets[1])} onclick={() => {
                                            DBState.db.characters[$selectedCharID].prebuiltAssetExclude ??= []
                                            if(DBState.db.characters[$selectedCharID].prebuiltAssetExclude.includes(assets[1])){
                                                DBState.db.characters[$selectedCharID].prebuiltAssetExclude = DBState.db.characters[$selectedCharID].prebuiltAssetExclude.filter((e) => e !== assets[1])
                                            }
                                            else {
                                                DBState.db.characters[$selectedCharID].prebuiltAssetExclude.push(assets[1])
                                            }
                                        }}>
                                            {#if DBState.db.characters[$selectedCharID]?.prebuiltAssetExclude?.includes?.(assets[1])}
                                                <ImageOffIcon />
                                            {:else}
                                                <ImageIcon />
                                            {/if}
                                        </button>
                                    {/if}
                                </th>
                            </tr>
                        {/each}
                    {/if}
                </tbody>
                </table>
                {#if visibleAssetCount < filteredAdditionalAssets.length}
                    <ShButton
                        variant="outline"
                        className="w-full mt-2"
                        onclick={() => { visibleAssetCount += charAssetPageSize }}
                    >
                        {language.loadMore} ({Math.min(visibleAssetCount, filteredAdditionalAssets.length)} / {filteredAdditionalAssets.length})
                    </ShButton>
                {/if}
            </div>
    {/if}
{:else if activeSubMenu === 3}
    {#if !$MobileGUI}
        <section data-lorebook-sidebar-header class="border-b border-darkborderc pb-2">
            <div class="flex min-h-10 items-center gap-1 px-1.5 py-2 text-textcolor">
                <strong class="truncate text-base font-semibold">{language.loreBook}</strong>
                <Help key="lorebook"/>
            </div>
        </section>
    {/if}
    <LoreBook />
{:else if activeSubMenu === 4}
    {#if DBState.db.characters[$selectedCharID].type === 'character'}
        {#if !$MobileGUI}
            <h2 class="mb-2 text-2xl font-bold">{language.scripts}</h2>
        {/if}

        <span data-char-field="backgroundHTML" class="text-textcolor mt-2">{language.backgroundHTML} <Help key="backgroundHTML" /></span>
        <TextAreaInput highlight margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].backgroundHTML}></TextAreaInput>

        <span class="text-textcolor mt-4">{language.regexScript} <Help key="regexScript"/></span>
        <RegexList jumpTarget bind:value={DBState.db.characters[$selectedCharID].customscript} />
        <div class="text-textcolor2 mt-2 flex gap-2">
            <button class="font-medium cursor-pointer hover:text-primary" onclick={() => {
                if(DBState.db.characters[$selectedCharID].type === 'character'){
                    let script = DBState.db.characters[$selectedCharID].customscript
                    script.push({
                    comment: "",
                    in: "",
                    out: "",
                    type: "editinput"
                    })
                    DBState.db.characters[$selectedCharID].customscript = script
                }
            }}><PlusIcon /></button>
            <button class="font-medium cursor-pointer hover:text-primary" onclick={() => {
                exportRegex(DBState.db.characters[$selectedCharID].customscript)
            }}><DownloadIcon /></button>
            <button class="font-medium cursor-pointer hover:text-primary" onclick={async () => {
                DBState.db.characters[$selectedCharID].customscript = await importRegex(DBState.db.characters[$selectedCharID].customscript)
            }}><HardDriveUploadIcon /></button>
        </div>

        <span data-char-field="trigger" class="text-textcolor mt-4">{language.triggerScript} <Help key="triggerScript"/></span>
        <TriggerList bind:value={(DBState.db.characters[$selectedCharID] as character).triggerscript} lowLevelAble={DBState.db.characters[$selectedCharID].lowLevelAccess} />

        <OnboardingEditor />


        {#if DBState.db.characters[$selectedCharID].virtualscript || DBState.db.showUnrecommended}
            <span data-char-field="virtualscript" class="text-textcolor mt-4">{language.charjs} <Help key="charjs" unrecommended/></span>
            <TextAreaInput margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].virtualscript}></TextAreaInput>
        {/if}
    {/if}
{:else if activeSubMenu === 6}
    {#if !$MobileGUI}
        <h2 class="mb-2 text-2xl font-bold">{language.share}</h2>
    {/if}
    {@const licenseRestricted =
        DBState.db.characters[$selectedCharID].license === 'CC BY-NC-SA 4.0'
        || DBState.db.characters[$selectedCharID].license === 'CC BY-SA 4.0'
        || DBState.db.characters[$selectedCharID].license === 'CC BY-ND 4.0'
        || DBState.db.characters[$selectedCharID].license === 'CC BY-NC-ND 4.0'
    }

    {#if licenseRestricted}
        <div class="flex items-center gap-2 text-draculared text-sm mt-2 mb-2">
            <TriangleAlertIcon size={16} class="shrink-0" />
            <span>{language.characterPackageLicenseWarning} ({DBState.db.characters[$selectedCharID].license})</span>
        </div>
    {/if}

    {#if !licenseRestricted}
        <Button size="md" onclick={async () => {
            const res = await exportChar($selectedCharID)
        }} className="mt-2">{language.exportCharacter}</Button>
    {/if}

    <Button size="md" className="mt-2" onclick={async () => {
        const char = getCurrentCharacter()
        const m = convertCharacterToModule(char)
        DBState.db.modules.push(m)
        notifySuccess(language.successfullyConverted)
    }}>{language.convertToModule}</Button>

    <Button onclick={async () => {
        removeChar($selectedCharID, DBState.db.characters[$selectedCharID].name)
    }} className="mt-2" size="md">{language.removeCharacter}</Button>

    {#if DBState.db.characters[$selectedCharID].type === 'character'}
        {@const char = DBState.db.characters[$selectedCharID] as character}
        <div class="mt-6 border-t border-darkborderc pt-4">
            <h3 class="text-lg font-bold mb-3">{language.characterPackage}</h3>
            {#key $selectedCharID}
                <div class="flex items-center justify-between py-1">
                    <CheckInput check={licenseRestricted ? false : pkgIncludeCharacter} name={language.characterPackageCharacter + ' (charx)'} margin={false}
                        onChange={(v) => { pkgIncludeCharacter = v }}
                        className={licenseRestricted ? "opacity-50 pointer-events-none" : ""} />
                    <span class="text-textcolor2 text-sm ml-2 truncate shrink-0">{char.name}</span>
                </div>
                <div class="flex items-center justify-between py-1">
                    <CheckInput bind:check={pkgIncludeChats} name={language.characterPackageChats + ' (json)'} margin={false} />
                    <span class="text-textcolor2 text-sm ml-2 shrink-0">{char.chats?.length ?? 0}{language.characterPackageChatCount}</span>
                </div>
                <div class="flex items-center justify-between py-1">
                    <CheckInput bind:check={pkgIncludeGallery} name={language.characterPackageGallery} margin={false} />
                    <span class="text-textcolor2 text-sm ml-2 shrink-0">{char.risuBardGallery?.slots?.length ?? 0}{language.characterPackageGalleryCount}</span>
                </div>
                <div class="flex items-center py-1">
                    <CheckInput bind:check={pkgIncludePersona} name={language.characterPackagePersona} margin={false} />
                </div>
                <div class="flex items-center py-1">
                    <CheckInput bind:check={pkgIncludeInlays} name={language.characterPackageInlays} margin={false} />
                </div>
            {/key}
            <Button size="md" className="mt-2 w-full" onclick={async () => {
                await exportCharacterPackage($selectedCharID, {
                    includeCharacter: licenseRestricted ? false : pkgIncludeCharacter,
                    includeChats: pkgIncludeChats,
                    includeGallery: pkgIncludeGallery,
                    includePersona: pkgIncludePersona,
                    includeInlays: pkgIncludeInlays
                })
            }}>{language.characterPackageExport}</Button>
            <Button size="md" className="mt-2 w-full" onclick={async () => {
                await importPackageToCharacter($selectedCharID)
            }}>{language.characterPackageImportToChar}</Button>
        </div>

        <div data-share-chat-tools class="mt-6 border-t border-darkborderc pt-4">
            <h3 class="text-lg font-bold mb-3">챗 관리</h3>
            <div class="flex flex-col gap-2">
                <ShButton data-share-export-all-chats className="w-full" onclick={exportAllChats}>
                    <DownloadIcon size={16} />
                    <span>모든 챗 내보내기</span>
                </ShButton>
                <ShButton data-share-import-chat className="w-full" onclick={importChat}>
                    <HardDriveUploadIcon size={16} />
                    <span>챗 가져오기</span>
                </ShButton>
                <ShButton
                    data-share-merge-chats
                    className="w-full"
                    disabled={(char.chats?.length ?? 0) < 2 || $doingChat || $isAnyGenerating || $isWikiGenerating}
                    onclick={() => { mergeOpen = true }}
                >
                    <MergeIcon size={16} />
                    <span>챗 이어 붙이기</span>
                </ShButton>
            </div>
        </div>
        {#if mergeOpen}
            <ChatMergeDialog open={mergeOpen} chats={char.chats} loadChat={loadMergeChat}
                onMerge={mergeChats} onOpenChange={(open) => { mergeOpen = open }} />
        {/if}
    {/if}

{:else if activeSubMenu === 2}
    {#if !$MobileGUI}
        <h2 class="mb-2 text-2xl font-bold">{language.advancedSettings}</h2>
    {/if}
    {#if DBState.db.characters[$selectedCharID].type === 'character'}
        <section data-character-tts-settings class="mb-4 rounded-md border border-selected p-2">
        <h3 class="mb-2 text-lg font-semibold text-textcolor">TTS</h3>
        <span class="text-textcolor">{language.provider}</span>
        <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].ttsMode} onchange={(e) => {
            if(DBState.db.characters[$selectedCharID].type === 'character'){
                (DBState.db.characters[$selectedCharID] as character).ttsSpeech = ''
            }
        }}>
            <OptionInput value="">{language.disabled}</OptionInput>
            <OptionInput value="elevenlab">ElevenLabs</OptionInput>
            <OptionInput value="webspeech">Web Speech</OptionInput>
            <OptionInput value="VOICEVOX">VOICEVOX</OptionInput>
            <OptionInput value="openai">OpenAI</OptionInput>
            <OptionInput value="novelai">NovelAI</OptionInput>
            <OptionInput value="huggingface">Huggingface</OptionInput>
            <OptionInput value="vits">VITS</OptionInput>
            <OptionInput value="gptsovits">GPT-SoVITS</OptionInput>
            <OptionInput value="fishspeech">fish-speech</OptionInput>
        </SelectInput>
        

        {#if DBState.db.characters[$selectedCharID].ttsMode === 'webspeech'}
            {#if !speechSynthesis}
                <span class="text-textcolor">Web Speech isn't supported in your browser or OS</span>
            {:else}
                <span class="text-textcolor">{language.Speech}</span>
                <SelectInput className="mb-4 mt-2" bind:value={(DBState.db.characters[$selectedCharID] as character).ttsSpeech}>
                    <OptionInput value="">Auto</OptionInput>
                    {#each getWebSpeechTTSVoices() as voice}
                        <OptionInput value={voice}>{voice}</OptionInput>
                    {/each}
                </SelectInput>
                {#if (DBState.db.characters[$selectedCharID] as character).ttsSpeech !== ''}
                    <span class="text-draculared text-sm">If you do not set it to Auto, it may not work properly when importing from another OS or browser.</span>
                {/if}
            {/if}
        {:else if DBState.db.characters[$selectedCharID].ttsMode === 'elevenlab'}
            <span class="text-sm mb-2 text-textcolor2">Please set the ElevenLabs API key in "global Settings → Bot Settings → Others → ElevenLabs API key"</span>
            {#await getElevenTTSVoices() then voices}
                <span class="text-textcolor">{language.Speech}</span>
                <SelectInput className="mb-4 mt-2" bind:value={(DBState.db.characters[$selectedCharID] as character).ttsSpeech}>
                    <OptionInput value="">Unset</OptionInput>
                        {#each voices as voice}
                            <OptionInput value={voice.voice_id}>{voice.name}</OptionInput>
                        {/each}
                </SelectInput>
            {/await}
         {:else if DBState.db.characters[$selectedCharID].ttsMode === 'VOICEVOX'}
                <span class="text-textcolor">Speaker</span>
                <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].voicevoxConfig.speaker}>
                    {#await getVOICEVOXVoices() then voices}
                        {#each voices as voice}
                            <OptionInput value={voice.list}  selected={DBState.db.characters[$selectedCharID].voicevoxConfig.speaker === voice.list}>{voice.name}</OptionInput>
                        {/each}
                    {/await}
                </SelectInput>
                {#if DBState.db.characters[$selectedCharID].voicevoxConfig.speaker}
                <span class="text=neutral-200">Style</span>
                <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].ttsSpeech}>
                {#each JSON.parse(DBState.db.characters[$selectedCharID].voicevoxConfig.speaker) as styles}
                        <OptionInput value={styles.id} selected={DBState.db.characters[$selectedCharID].ttsSpeech === styles.id}>{styles.name}</OptionInput>
                {/each}
                </SelectInput>
                {/if}
                <span class="text-textcolor">Speed scale</span>
                <NumberInput marginBottom bind:value={DBState.db.characters[$selectedCharID].voicevoxConfig.SPEED_SCALE}/>

                <span class="text-textcolor">Pitch scale</span>
                <NumberInput marginBottom bind:value={DBState.db.characters[$selectedCharID].voicevoxConfig.PITCH_SCALE}/>

                <span class="text-textcolor">Volume scale</span>
                <NumberInput marginBottom bind:value={DBState.db.characters[$selectedCharID].voicevoxConfig.VOLUME_SCALE}/>

                <span class="text-textcolor">Intonation scale</span>
                <NumberInput marginBottom bind:value={DBState.db.characters[$selectedCharID].voicevoxConfig.INTONATION_SCALE}/>
                <span class="text-sm mb-2 text-textcolor2">To use VOICEVOX, you need to run a colab and put the localtunnel URL in "Settings → Other Bots". https://colab.research.google.com/drive/1tyeXJSklNfjW-aZJAib1JfgOMFarAwze</span>
        {:else if DBState.db.characters[$selectedCharID].ttsMode === 'novelai'}
            <span class="text-textcolor">Custom Voice Seed</span>
            <Check bind:check={DBState.db.characters[$selectedCharID].naittsConfig.customvoice}/>
            {#if !DBState.db.characters[$selectedCharID].naittsConfig.customvoice}
                <span class="text-textcolor">Voice</span>
                <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].naittsConfig.voice}>
                    {#await getNovelAIVoices() then voices}
                        {#each voices as voiceGroup}
                            <optgroup label={voiceGroup.gender} class="bg-darkbg appearance-none">
                                {#each voiceGroup.voices as voice}
                                    <OptionInput value={voice} selected={DBState.db.characters[$selectedCharID].naittsConfig.voice === voice}>{voice}</OptionInput>
                                {/each}
                            </optgroup>
                        {/each}
                    {/await}
                </SelectInput>
            {:else}
                <span class="text-textcolor">Voice</span>
                <ShInput autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].naittsConfig.voice}/>
            {/if}
            <span class="text-textcolor">Version</span>
            <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].naittsConfig.version}>
                <OptionInput value="v1">v1</OptionInput>
                <OptionInput value="v2">v2</OptionInput>
            </SelectInput>
        {:else if DBState.db.characters[$selectedCharID].ttsMode === 'openai'}
            <span class="text-textcolor">Voice</span>
            {#if !DBState.db.characters[$selectedCharID].oaiTTSConfig?.enabled}
                <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].oaiVoice}>
                    <OptionInput value="">Unset</OptionInput>
                    {#each oaiVoices as voice}
                        <OptionInput value={voice}>{voice}</OptionInput>
                    {/each}
                </SelectInput>
            {:else}
                <TextInput className="mb-4 mt-2"
                    bind:value={DBState.db.characters[$selectedCharID].oaiTTSConfig.voice}
                    placeholder={DBState.db.characters[$selectedCharID].oaiVoice || 'alloy'} />
            {/if}

            <span class="text-textcolor">Advanced (OpenAI-compatible endpoint)</span>
            <Check bind:check={DBState.db.characters[$selectedCharID].oaiTTSConfig.enabled} />

            {#if DBState.db.characters[$selectedCharID].oaiTTSConfig?.enabled}
                <span class="text-textcolor">Base URL</span>
                <TextInput className="mb-4 mt-2"
                    bind:value={DBState.db.characters[$selectedCharID].oaiTTSConfig.baseURL}
                    placeholder="https://api.openai.com/v1" />

                <span class="text-textcolor">API Key (overrides global)</span>
                <TextInput className="mb-4 mt-2" hideText={DBState.db.hideApiKey}
                    bind:value={DBState.db.characters[$selectedCharID].oaiTTSConfig.apiKey}
                    placeholder="Leave empty to use global OpenAI API key" />

                <span class="text-textcolor">Model</span>
                <TextInput className="mb-4 mt-2"
                    bind:value={DBState.db.characters[$selectedCharID].oaiTTSConfig.model}
                    placeholder="tts-1" />

                <span class="text-textcolor">Response Format</span>
                <SelectInput className="mb-4 mt-2"
                    bind:value={DBState.db.characters[$selectedCharID].oaiTTSConfig.format}>
                    <OptionInput value="mp3">mp3</OptionInput>
                    <OptionInput value="opus">opus</OptionInput>
                    <OptionInput value="aac">aac</OptionInput>
                    <OptionInput value="flac">flac</OptionInput>
                    <OptionInput value="wav">wav</OptionInput>
                    <OptionInput value="pcm">pcm</OptionInput>
                </SelectInput>
            {/if}
        {:else if DBState.db.characters[$selectedCharID].ttsMode === 'huggingface'}
            <span class="text-textcolor">Model</span>
            <ShInput className="mb-4 mt-2" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].hfTTS.model} />

            <span class="text-textcolor">Language</span>
            <ShInput className="mb-4 mt-2" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].hfTTS.language} placeholder="en" />
        {:else if DBState.db.characters[$selectedCharID].ttsMode === 'vits'}
            {#if DBState.db.characters[$selectedCharID].vits}
                <span class="text-textcolor">{DBState.db.characters[$selectedCharID].vits.name ?? 'Unnamed VitsModel'}</span>
            {:else}
                <span class="text-textcolor">No Model</span>
            {/if}
            <Button onclick={async () => {
                const model = await registerOnnxModel()
                if(model && DBState.db.characters[$selectedCharID].type === 'character'){
                    DBState.db.characters[$selectedCharID].vits = model
                }
            }}>{language.selectModel}</Button>
        {:else if DBState.db.characters[$selectedCharID].ttsMode === 'gptsovits'}
            <span class="text-textcolor">Volume</span>
            <SliderInput min={0.0} max={1.0} step={0.01} fixed={2} bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.volume}/>
            <span class="text-textcolor">URL</span>
            <ShInput className="mb-4 mt-2" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.url}/>

            <span class="text-textcolor">Use Auto Path</span>
            <Check bind:check={DBState.db.characters[$selectedCharID].gptSoVitsConfig.use_auto_path}/>

            {#if !DBState.db.characters[$selectedCharID].gptSoVitsConfig.use_auto_path}
                <span class="text-textcolor">Reference Audio Path (e.g. C:/Users/user/Downloads/GPT-SoVITS-v2-240821)</span>
                <ShInput className="mb-4 mt-2" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.ref_audio_path}/>
            {/if}

            <span class="text-textcolor">Use Long Audio</span>
            <Check bind:check={DBState.db.characters[$selectedCharID].gptSoVitsConfig.use_long_audio}/>

            <span class="text-textcolor">Reference Audio Data (3~10s audio file)</span>
            <Button onclick={async () => {
                const audio = await selectSingleFile([
                    'wav',
                    'ogg',
                    'aac',
                    'mp3'
                ])
                if(!audio){
                    return null
                }
                const saveId = await saveAsset(audio.data)
                DBState.db.characters[$selectedCharID].gptSoVitsConfig.ref_audio_data = {
                    fileName: audio.name,
                    assetId: saveId
                }

            }}
            className="h-10">
                
                {#if DBState.db.characters[$selectedCharID].gptSoVitsConfig.ref_audio_data.assetId === '' || DBState.db.characters[$selectedCharID].gptSoVitsConfig.ref_audio_data.assetId === undefined}
                    {language.selectFile}
                {:else}
                    {DBState.db.characters[$selectedCharID].gptSoVitsConfig.ref_audio_data.fileName}
                {/if}
            </Button>
            <span class="text-textcolor">Text Language</span>
            <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.text_lang}>
                <OptionInput value="auto">Multi-language Mixed</OptionInput>
                <OptionInput value="auto_yue">Multi-language Mixed (Cantonese)</OptionInput>
                <OptionInput value="en">English</OptionInput>
                <OptionInput value="zh">Chinese-English Mixed</OptionInput>
                <OptionInput value="ja">Japanese-English Mixed</OptionInput>
                <OptionInput value="yue">Cantonese-English Mixed</OptionInput>
                <OptionInput value="ko">Korean-English Mixed</OptionInput>
                <OptionInput value="all_zh">Chinese</OptionInput>
                <OptionInput value="all_ja">Japanese</OptionInput>
                <OptionInput value="all_yue">Cantonese</OptionInput>
                <OptionInput value="all_ko">Korean</OptionInput>
            </SelectInput>

            {#if !DBState.db.characters[$selectedCharID].gptSoVitsConfig.use_long_audio}
                <span class="text-textcolor">Use Reference Audio Script</span>
                <Check bind:check={DBState.db.characters[$selectedCharID].gptSoVitsConfig.use_prompt}/>
            {/if}

            {#if DBState.db.characters[$selectedCharID].gptSoVitsConfig.use_prompt && !DBState.db.characters[$selectedCharID].gptSoVitsConfig.use_long_audio}
                <span class="text-textcolor">Reference Audio Script</span>
                <TextAreaInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.prompt}/>
            {/if}

            <span class="text-textcolor">Reference Audio Language</span>
            <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.prompt_lang}>
                <OptionInput value="auto">Multi-language Mixed</OptionInput>
                <OptionInput value="auto_yue">Multi-language Mixed (Cantonese)</OptionInput>
                <OptionInput value="en">English</OptionInput>
                <OptionInput value="zh">Chinese-English Mixed</OptionInput>
                <OptionInput value="ja">Japanese-English Mixed</OptionInput>
                <OptionInput value="yue">Cantonese-English Mixed</OptionInput>
                <OptionInput value="ko">Korean-English Mixed</OptionInput>
                <OptionInput value="all_zh">Chinese</OptionInput>
                <OptionInput value="all_ja">Japanese</OptionInput>
                <OptionInput value="all_yue">Cantonese</OptionInput>
                <OptionInput value="all_ko">Korean</OptionInput>
            </SelectInput>
            <span class="text-textcolor">Top P</span>
            <SliderInput min={0.0} max={1.0} step={0.05} fixed={2} bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.top_p}/>

            <span class="text-textcolor">Temperature</span>
            <SliderInput min={0.0} max={1.0} step={0.05} fixed={2} bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.temperature}/>

            <span class="text-textcolor">Speed</span>
            <SliderInput min={0.6} max={1.65} step={0.05} fixed={2} bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.speed}/>

            <span class="text-textcolor">Top K</span>
            <SliderInput min={1} max={100} step={1} bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.top_k}/>

            <span class="text-textcolor">Text Split Method</span>
            <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].gptSoVitsConfig.text_split_method}>
                <OptionInput value="cut0">Cut 0 (No splitting)</OptionInput>
                <OptionInput value="cut1">Cut 1 (Split every 4 sentences)</OptionInput>
                <OptionInput value="cut2">Cut 2 (Split every 50 characters)</OptionInput>
                <OptionInput value="cut3">Cut 3 (Split by Chinese periods)</OptionInput>
                <OptionInput value="cut4">Cut 4 (Split by English periods)</OptionInput>
                <OptionInput value="cut5">Cut 5 (Split by various punctuation marks)</OptionInput>
            </SelectInput>        
        {:else if DBState.db.characters[$selectedCharID].ttsMode === 'fishspeech'}
            {#await getFishSpeechModels()}
                <span class="text-textcolor">Loading...</span>
            {:then}
                <span class="text-textcolor">Model</span>
                <SelectInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].fishSpeechConfig.model._id}>
                    <OptionInput value="">Not selected</OptionInput>
                    {#each fishSpeechModels as model}
                        <OptionInput value={model._id}>
                            <div class="flex items-center">
                                <span>{model.title}</span>
                                <span class="text-sm text-textcolor2">{model.description}</span>
                            </div>
                        </OptionInput>
                    {/each}
                </SelectInput>
            {:catch}
                <span class="text-textcolor">An error occurred while fetching the models.</span>
            {/await}

            <span class="text-textcolor">Chunk Length</span>
            <NumberInput className="mb-4 mt-2" bind:value={DBState.db.characters[$selectedCharID].fishSpeechConfig.chunk_length}/>

            <span class="mt-2 text-textcolor">Normalize</span>
            <Check className="mb-4 mt-2" bind:check={DBState.db.characters[$selectedCharID].fishSpeechConfig.normalize}/>
        {/if}
        {#if DBState.db.characters[$selectedCharID].ttsMode}
            <div class="flex items-center mt-2">
                <Check bind:check={DBState.db.characters[$selectedCharID].ttsReadOnlyQuoted} name={language.ttsReadOnlyQuoted}/>
            </div>
        {/if}
        </section>
    {/if}
        <span class="text-textcolor mt-2">Bias <Help key="bias"/></span>
        <div class="w-full max-w-full border border-selected rounded-md p-2 mb-2">

        <table class="w-full max-w-full tabler mt-2">
            <tbody>
            <tr>
                <th class="font-medium w-1/2">Bias</th>
                <th class="font-medium w-1/3">{language.value}</th>
                <th>
                    <button class="font-medium cursor-pointer hover:text-primary" onclick={() => {
                        if(DBState.db.characters[$selectedCharID].type === 'character'){
                            (DBState.db.characters[$selectedCharID] as character).bias.push(['', 0])
                        }
                    }}><PlusIcon /></button>
                </th>
            </tr>
            {#if (DBState.db.characters[$selectedCharID] as character).bias.length === 0}
                <tr>
                    <td colspan="3">{language.noBias}</td>

                </tr>
            {/if}
            {#each (DBState.db.characters[$selectedCharID] as character).bias as bias, i}
                <tr class="align-middle text-center">
                    <td class="font-medium truncate w-1/2">
                        <TextInput fullh fullwidth bind:value={(DBState.db.characters[$selectedCharID] as character).bias[i][0]} placeholder="string" />
                    </td> 
                    <td class="font-medium truncate w-1/3">
                        <NumberInput fullh fullwidth bind:value={(DBState.db.characters[$selectedCharID] as character).bias[i][1]} max={100} min={-100} />
                    </td>
                    <td>
                        <button class="font-medium flex justify-center items-center w-full h-full cursor-pointer hover:text-draculared" onclick={() => {
                            if(DBState.db.characters[$selectedCharID].type === 'character'){
                                (DBState.db.characters[$selectedCharID] as character).bias.splice(i, 1)
                            }
                        }}><TrashIcon /></button>
                    </td>
                </tr>
            {/each}
            </tbody>
            
        </table>
        </div>

        <span data-char-field="exampleMessage" class="text-textcolor">{language.exampleMessage} <Help key="exampleMessage"/></span>
        <TextAreaInput highlight margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].exampleMessage}></TextAreaInput>

        <span data-char-field="creatorNotes" class="text-textcolor">{language.creatorNotes} <Help key="creatorQuotes"/></span>
        <MultiLangInput bind:value={DBState.db.characters[$selectedCharID].creatorNotes} className="my-2" onInput={() => {
            DBState.db.characters[$selectedCharID].removedQuotes = false
        }}></MultiLangInput>

        <span data-char-field="systemPrompt" class="text-textcolor">{language.systemPrompt} <Help key="systemPrompt"/></span>
        <TextAreaInput highlight margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].systemPrompt}></TextAreaInput>

        <span data-char-field="replaceGlobalNote" class="text-textcolor">{language.replaceGlobalNote} <Help key="replaceGlobalNote"/></span>
        <TextAreaInput highlight margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].replaceGlobalNote}></TextAreaInput>

        <span data-char-field="additionalText" class="text-textcolor mt-2">{language.additionalText} <Help key="additionalText" /></span>
        <TextAreaInput highlight margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].additionalText}></TextAreaInput>

        {#if DBState.db.showUnrecommended || DBState.db.characters[$selectedCharID].personality.length > 3}
            <span data-char-field="personality" class="text-textcolor">{language.personality} <Help key="personality" unrecommended/></span>
            <TextAreaInput highlight margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].personality}></TextAreaInput>
        {/if}
        {#if DBState.db.showUnrecommended || DBState.db.characters[$selectedCharID].scenario.length > 3}
            <span data-char-field="scenario" class="text-textcolor">{language.scenario} <Help key="scenario" unrecommended/></span>
            <TextAreaInput highlight margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].scenario}></TextAreaInput>
        {/if}

        <span data-char-field="defaultVariables" class="text-textcolor mt-2">{language.defaultVariables} <Help key="defaultVariables" /></span>
        <TextAreaInput margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].defaultVariables}></TextAreaInput>

        <span data-char-field="translatorNote" class="text-textcolor mt-2">{language.translatorNote} <Help key="translatorNote" /></span>
        <TextAreaInput margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].translatorNote}></TextAreaInput>

        <span data-char-field="customModuleToggle" class="text-textcolor mt-2">{language.customPromptTemplateToggle} <Help key="customPromptTemplateToggle" /></span>
        <TextAreaInput margin="both" autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].customModuleToggle}></TextAreaInput>

        <span class="text-textcolor">{language.creator}</span>
        <ShInput autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].additionalData.creator} />

        <span class="text-textcolor">{language.CharVersion}</span>
        <ShInput autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].additionalData.character_version}/>

        <span class="text-textcolor">{language.nickname} <Help key="nickname" /></span>
        <ShInput autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].nickname}/>

        <span data-char-field="depthPrompt" class="text-textcolor">{language.depthPrompt}</span>
        <div class="flex justify-center items-center">
            <NumberInput bind:value={DBState.db.characters[$selectedCharID].depth_prompt.depth} className="w-12"/>
            <ShInput autocomplete="off" bind:value={DBState.db.characters[$selectedCharID].depth_prompt.prompt} className="flex-1"/>
        </div>

        <div class="flex items-center mt-4">
            <Check bind:check={DBState.db.characters[$selectedCharID].lowLevelAccess} name={language.lowLevelAccess}/>
            <span> <Help key="lowLevelAccess" name={language.lowLevelAccess}/></span>
        </div>

        <div class="flex items-center mt-4">
            <Check bind:check={DBState.db.characters[$selectedCharID].hideChatIcon} name={language.hideChatIcon}/>
        </div>

        <div class="flex items-center mt-4">
            <Check bind:check={DBState.db.characters[$selectedCharID].utilityBot} name={language.utilityBot}/>
            <span> <Help key="utilityBot" name={language.utilityBot}/></span>
        </div>

        <div class="flex items-center mt-4">
            <Check bind:check={(DBState.db.characters[$selectedCharID] as import('src/ts/storage/database.svelte').character).escapeOutput} name={language.escapeOutput}/>
        </div>

        {#if DBState.db.showMenuHypaMemoryModal && DBState.db.hypaV3}
            <Button
                onclick={() => {
                    $hypaV3ModalOpen = true
                }}
                className="mt-4"
            >
                {language.hypaMemoryV3Modal}
            </Button>
        {/if}

        <Button
            onclick={applyModule}
            className="mt-4"
        >
            {language.applyModule}
        </Button>

{/if}

{#if firstMessageStudioOpen && currentCharacter?.type === 'character'}
    <FirstMessageStudioEditor character={currentCharacter as character} onClose={() => firstMessageStudioOpen = false}/>
{/if}
{/if}


<style>

    .wiki-guide-injection {
        margin: .25rem 0 1.25rem;
        padding: .9rem;
        border: 1px solid var(--risu-theme-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.4);
        background: color-mix(in srgb, var(--risu-theme-darkbg) 78%, transparent);
    }

    .wiki-guide-heading {
        margin-bottom: .8rem;
    }

    .wiki-guide-heading strong {
        font-size: .84rem;
        font-weight: 620;
    }

    .wiki-guide-heading p {
        margin: .3rem 0 0;
        color: var(--risu-theme-textcolor2);
        font-size: .74rem;
        line-height: 1.45;
    }

    .tabler {
    table-layout: fixed;
    }

    .tabler td {
        overflow: hidden;
        text-overflow: ellipsis;
    }

</style>
