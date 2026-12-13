<script lang="ts">
    import { onDestroy, untrack } from 'svelte'
    import { startPointerDrag } from 'src/ts/risubard/pointerDrag'
    import {
        BanIcon,
        BookOpenIcon,
        ChartColumnIcon,
        ChevronDownIcon,
        ChevronLeftIcon,
        ChevronRightIcon,
        CheckIcon,
        CopyIcon,
        FilePlusIcon,
        FileCodeIcon,
        FileTextIcon,
        GitBranchIcon,
        HashIcon,
        LibraryIcon,
        LinkIcon,
        LoaderCircleIcon,
        MessagesSquareIcon,
        NewspaperIcon,
        PanelRightCloseIcon,
        PanelRightOpenIcon,
        PencilIcon,
        PlusIcon,
        ReplyIcon,
        RefreshCwIcon,
        RotateCcwIcon,
        SearchIcon,
        Undo2Icon,
        SendHorizontalIcon,
        Settings2Icon,
        SparklesIcon,
        SquareIcon,
        TrashIcon,
        UnlinkIcon,
        UploadIcon,
        UserPlusIcon,
        UsersIcon,
        VoteIcon,
        XIcon,
    } from '@lucide/svelte'
    import ShButton from 'src/lib/UI/GUI/ShButton.svelte'
    import { DBState, selectedCharID } from 'src/ts/stores.svelte'
    import { alertConfirm, alertConfirmMulti, alertInput } from 'src/ts/alert'
    import { downloadFile } from 'src/ts/globalApi.svelte'
    import { selectSingleFile } from 'src/ts/util'
    import {
        addAuthorPost,
        addComment,
        addTab,
        analyzeChat,
        closePoll,
        DELETABLE_KINDS,
        pollTally,
        postSection,
        POLL_OPTION_LIMIT,
        READER_BOARD_TOPICS,
        TOPIC_LABELS,
        chatSeries,
        endSeries,
        findSeries,
        MAIN_TAB_ID,
        MAIN_TAB_NAME,
        postTabId,
        seriesLabel,
        setChatTarget,
        startSeries,
        tabName,
        banReader,
        canDeleteEpisode,
        canRetractEpisode,
        deleteEpisode,
        emptyReaderBoardIndex,
        episodeLabel,
        formatTurnList,
        chatKeyOf,
        clampInt,
        currentWork,
        deletePost,
        episodeTitle,
        findComment,
        findMatchingBoards,
        orderComments,
        READER_BOARD_STYLES,
        HARSHNESS_LABELS,
        LEVEL_LABELS,
        parseReaderBoardImport,
        previousWork,
        readerBoardExportFileName,
        renderReaderBoardHtml,
        renderReaderBoardMarkdown,
        retractEpisode,
        syncEditedEpisodes,
        workLabel,
        workScore,
        type ReaderBoard,
        type ReaderBoardAppearance,
        type ReaderBoardConceptPreset,
        type ReaderBoardEpisode,
        type ReaderBoardIndex,
        type ReaderBoardOpenRequest,
        type ReaderBoardPost,
        type ReaderBoardSection,
        type ReaderBoardTopic,
        type ReaderBoardReader,
        type ReaderBoardSummary,
        type ReaderBoardWorkKind,
        totalSubscribers,
        UNDO_DEPTH_MAX,
    } from 'src/ts/risubard/readerBoard'
    import {
        adoptImportedBoard,
        chatMessageViews,
        loadRunUndo,
        popRunUndo,
        trimRunUndo,
        copyBoard,
        deleteReaderBoard,
        forkBoardForChat,
        linkChat,
        loadReaderBoard,
        loadReaderBoardIndex,
        newReaderBoard,
        runReaderBoard,
        runRoster,
        saveReaderBoard,
        saveReaderBoardModel,
        saveReaderBoardOptions,
        saveReaderBoardSystemPrompt,
        saveRunUndo,
        startWorkOnChat,
        unlinkChat,
        type ReaderBoardRunRecord,
        type ReaderBoardStage,
    } from 'src/ts/risubard/readerBoardStore'
    import { measureNovel, VOLUME_BASIS, type NovelVolume } from 'src/ts/risubard/novelVolume'

    interface Props {
        open: boolean
    }

    let { open = $bindable() }: Props = $props()

    type View = 'board' | 'readers' | 'metrics' | 'volume' | 'settings' | 'manage'

    const RATIO_KEY = 'risubard-reader-board-dock-ratio'
    const COLLAPSED_KEY = 'risubard-reader-board-collapsed'
    const CONCEPT_PRESETS: [string, string][] = [
        ['추리 게시판', '셜로키언들이 모인 비밀 게시판. 추리의 공정성, 단서 배치, 서술 트릭에 깐깐하다. 범인과 트릭을 먼저 맞히려고 경쟁한다.'],
        ['성인 소설', '성인용 소설 게시판. 야한 장면에 거부감이 없고 수위와 묘사의 밀도, 관계의 긴장감을 솔직하게 평가한다.'],
        ['무협', '무협 소설 게시판. 무공 체계, 문파 간 세력 구도, 강호의 의리와 복수 서사에 밝은 고인물이 많다.'],
        ['로맨스 판타지', '로맨스 판타지 게시판. 남녀 주인공의 관계 진전, 설렘 포인트, 답답한 전개에 민감하다. 커플링 논쟁이 잦다.'],
    ]

    let index = $state<ReaderBoardIndex>(emptyReaderBoardIndex())
    let board = $state<ReaderBoard | null>(null)
    let loading = $state(true)
    let loadError = $state('')
    let notice = $state('')
    let view = $state<View>('board')
    let running = $state(false)
    let stage = $state<ReaderBoardStage | null>(null)
    let controller: AbortController | null = null
    let dockElement = $state<HTMLElement>()
    let ratio = $state(readRatio())
    let collapsed = $state(readCollapsed())

    // Start screen (no board linked to this chat).
    let createName = $state('')
    let createConcept = $state('')
    let createLevel = $state(1)
    let createHarshness = $state(2)
    // Posts folded down to their title, per board.
    let folded = $state<Set<number>>(new Set())

    // Episode range in turns, as the chat numbers them.
    let rangeStart = $state(1)
    let rangeEnd = $state(1)
    let page = $state(1)
    // The last run, while the board is still as that run left it.
    let undoRecord = $state<ReaderBoardRunRecord | null>(null)
    // Runs that can be undone in a row while the latest is still current.
    let undoCount = $state(0)
    let systemPromptDraft = $state('')

    // Author composer.
    let composeTitle = $state('')
    let composeBody = $state('')
    let editNote = $state('')
    let replyTarget = $state<{ postNo: number; ref?: string } | null>(null)
    let composeOpen = $state(false)

    // New-work form: the board that will move to this chat with a new work.
    let newWorkTarget = $state<ReaderBoardSummary | null>(null)
    let newWorkTitle = $state('')
    let newWorkKind = $state<ReaderBoardWorkKind>('new')
    let newWorkNoticeTitle = $state('')
    let newWorkNoticeBody = $state('')
    let newWorkWelcomeBack = $state(true)
    // Progress of a split run: episodes done out of total.
    let progress = $state<{ done: number; total: number } | null>(null)

    // Feed tab: everything, the main story, or one side-story tab.
    let feedTab = $state<string>('all')
    // Serial (episodes, author posts, notices) or forum (reader posts, polls).
    let section = $state<ReaderBoardSection>('serial')
    let forumFilter = $state<'all' | ReaderBoardTopic | 'poll'>('all')
    // Post search, like a web forum's: in the section and tab on screen.
    type SearchField = 'titleBody' | 'title' | 'body' | 'author'
    const SEARCH_FIELDS: { id: SearchField; label: string }[] = [
        { id: 'titleBody', label: '제목+내용' },
        { id: 'title', label: '제목' },
        { id: 'body', label: '내용' },
        { id: 'author', label: '글쓴이' },
    ]
    let searchField = $state<SearchField>('titleBody')
    let searchQuery = $state('')
    // Forum: the author opening a topic or a poll.
    let openForm = $state<'topic' | 'poll' | null>(null)
    let topicKind = $state<ReaderBoardTopic>('character')
    let topicSubject = $state('')
    let topicAuthor = $state('')
    let topicFrom = $state(1)
    let topicTo = $state(1)
    let pollTitle = $state('인기 캐릭터 투표')
    let pollOptionsText = $state('')
    const TOPIC_PLACEHOLDERS: Record<ReaderBoardTopic, string> = {
        episode: '무엇을 이야기할까요 (선택, 예: 반전이 납득되나)',
        character: '인물 이름 (예: 쿠루미)',
        setting: '설정 이름 (예: 자경단)',
        theory: '떡밥 (선택, 예: 아오야마의 정체)',
        free: '주제 (선택)',
    }
    // Where this chat publishes: the main story, one of its side stories, or a new one.
    const NEW_TAB = '__new-tab'
    let targetOpen = $state(false)
    let targetChoice = $state<string>('main')
    let newSeriesTabId = $state<string>(NEW_TAB)
    let newTabName = $state('IF 스토리')
    let newSeriesTitle = $state('')

    let manageScope = $state<'character' | 'all'>('character')
    let editingReader = $state<string | null>(null)

    const currentCharacter = $derived($selectedCharID >= 0 ? DBState.db.characters[$selectedCharID] : undefined)
    const currentChat = $derived(currentCharacter?.chats[currentCharacter.chatPage])
    const chatKey = $derived(currentCharacter?.chaId && currentChat?.id ? chatKeyOf(currentCharacter.chaId, currentChat.id) : '')
    // A chat still loading has no messages yet and would look fully rewound.
    const chatReady = $derived(!!currentChat?.message && !currentChat._placeholder)
    const views = $derived(open && currentCharacter && currentChat && chatReady ? chatMessageViews(currentCharacter, currentChat) : [])
    const linked = $derived(!!board && !!chatKey && chatReady && board.chatKeys.includes(chatKey))
    const analysis = $derived(board && linked ? analyzeChat(board, chatKey, views) : null)
    const matches = $derived(!board && chatKey ? findMatchingBoards(index, views) : [])
    const pendingAuthorCount = $derived(board?.pendingAuthor.length ?? 0)
    // A turn is a character message, numbered like the chat's "턴 N". Only
    // these become the novel; user messages are skipped.
    const turnIndexes = $derived(views.flatMap((view, i) => view.role === 'char' ? [i] : []))
    const turnByKey = $derived(new Map(turnIndexes.map((i, n) => [views[i].key, n + 1])))
    const turnByViewIndex = $derived(new Map(turnIndexes.map((i, n) => [i, n + 1])))
    const editedLabels = $derived(board && analysis
        ? analysis.edited.map((episode) => {
            const turnsLabel = formatTurnList(analysis.editDetails[episode.id]?.changedTurns ?? [])
            return turnsLabel ? `${episodeLabel(episode, board)} (${turnsLabel})` : episodeLabel(episode, board)
        })
        : [])
    const retractableEdited = $derived(board && analysis
        ? [...analysis.edited].reverse().find((episode) => canRetractEpisode(board, episode.id))
        : undefined)
    const totalTurns = $derived(turnIndexes.length)
    const firstTurn = $derived(analysis ? turnIndexes.filter((i) => i < analysis.nextStart).length + 1 : 1)
    const rangeStory = $derived(analysis && totalTurns >= firstTurn ? Math.max(0, Math.min(rangeEnd, totalTurns) - rangeStart + 1) : 0)
    const target = $derived(board && linked ? chatSeries(board, chatKey) : undefined)
    const targetEnded = $derived(target?.status === 'ended')
    const canPublish = $derived(rangeStory > 0 && target?.status !== 'ended')
    // Side stories this chat wrote in the current work.
    const ownSeries = $derived(board ? board.series.filter((item) => item.chatKey === chatKey && item.workId === board!.currentWorkId) : [])
    // Main-story episodes this chat holds: where a new side story would branch off.
    const branchPreview = $derived.by(() => {
        if (!board) return 0
        const keys = new Set(views.map((view) => view.key))
        const held = board.episodes.filter((episode) => !episode.seriesId && episode.status === 'published' && episode.workId === board!.currentWorkId
            && episode.messageKeys.length > 0 && episode.messageKeys.every((key) => keys.has(key)))
        return held.length > 0 ? Math.max(...held.map((episode) => episode.no)) : 0
    })
    const feedTabs = $derived(board && board.tabs.length > 0
        ? [{ id: 'all', name: '전체' }, { id: MAIN_TAB_ID, name: MAIN_TAB_NAME }, ...board.tabs.map((tab) => ({ id: tab.id, name: tab.name }))]
        : [])
    const tabEpisodeCount = $derived.by(() => {
        const counts = new Map<string, number>()
        if (!board) return counts
        for (const episode of board.episodes) {
            if (episode.status !== 'published') continue
            const tab = findSeries(board, episode.seriesId)?.tabId ?? MAIN_TAB_ID
            counts.set(tab, (counts.get(tab) ?? 0) + 1)
            counts.set('all', (counts.get('all') ?? 0) + 1)
        }
        return counts
    })
    const splitSize = $derived(board?.settings.splitSize ?? 0)
    const plannedRanges = $derived(canPublish ? turnRanges(rangeStart, rangeEnd, splitSize) : [])
    const canUndo = $derived(!!undoRecord && !!board && undoRecord.after === board.updatedAt && undoRecord.chatKey === chatKey)
    const work = $derived(board ? currentWork(board) : null)
    const pastWork = $derived(board ? previousWork(board) : undefined)
    const workById = $derived(new Map((board?.works ?? []).map((item) => [item.id, item])))
    // Earlier boards of this character that could move here with a new work.
    const otherBoards = $derived(!board && currentCharacter
        ? index.boards.filter((item) => item.characterId === currentCharacter.chaId && !matches.some((match) => match.id === item.id)).slice(0, 4)
        : [])
    const canRun = $derived(linked && !running && (canPublish || pendingAuthorCount > 0 || (analysis?.removed.length ?? 0) > 0 || (analysis?.edited.length ?? 0) > 0))
    const tabPosts = $derived(board
        ? [...board.posts].reverse().filter((post) => feedTab === 'all' || !board!.tabs.length || postTabId(board!, post) === (board!.tabs.some((tab) => tab.id === feedTab) ? feedTab : MAIN_TAB_ID))
        : [])
    const sectionCounts = $derived({
        serial: tabPosts.filter((post) => postSection(post) === 'serial').length,
        forum: tabPosts.filter((post) => postSection(post) === 'forum').length,
    })
    const searchTerm = $derived(searchQuery.trim().toLowerCase())
    const posts = $derived(tabPosts.filter((post) => postSection(post) === section && (section === 'serial' || forumFilter === 'all'
        || (forumFilter === 'poll' ? post.kind === 'poll' : post.kind === 'thread' && (post.topic ?? 'free') === forumFilter))
        && (!searchTerm || matchesSearch(post))))
    // Main-story episode numbers a topic can point at.
    const lastEpisodeNo = $derived(board
        ? Math.max(0, ...board.episodes.filter((item) => item.workId === board!.currentWorkId && !item.seriesId && item.status === 'published').map((item) => item.no))
        : 0)
    const pollOptions = $derived(pollOptionsText.split('\n').map((item) => item.trim()).filter(Boolean))
    const topicNeedsSubject = $derived(topicKind === 'character' || topicKind === 'setting')
    const canOpenTopic = $derived(linked && !running && (!topicNeedsSubject || !!topicSubject.trim()) && (topicKind !== 'episode' || lastEpisodeNo > 0 || !!topicSubject.trim()))
    const canOpenPoll = $derived(linked && !running && !!pollTitle.trim() && pollOptions.length !== 1 && pollOptions.length <= POLL_OPTION_LIMIT)
    // How long the story is as a novel: the whole chat, and what the board published from it.
    const volumes = $derived.by(() => {
        if (view !== 'volume') return []
        const result: { id: string; label: string; volume: NovelVolume; episodes?: number }[] = [
            { id: 'chat', label: '이 챗 전체', volume: measureNovel(views) },
        ]
        if (board && linked) {
            const published = board.episodes.filter((episode) => episode.workId === board!.currentWorkId && episode.status === 'published')
            const keys = new Set(published.flatMap((episode) => episode.messageKeys))
            const held = published.filter((episode) => episode.messageKeys.some((key) => views.some((view) => view.key === key)))
            const volume = measureNovel(views.filter((view) => keys.has(view.key)))
            if (volume.turns > 0) result.push({ id: 'published', label: '게시판에 연재한 분량', volume, episodes: held.length })
        }
        return result
    })
    const PAGE_SIZE = 10
    const pageCount = $derived(Math.max(1, Math.ceil(posts.length / PAGE_SIZE)))
    const pagePosts = $derived(posts.slice((Math.min(page, pageCount) - 1) * PAGE_SIZE, Math.min(page, pageCount) * PAGE_SIZE))
    const pageNumbers = $derived(pageWindow(Math.min(page, pageCount), pageCount))
    const episodeById = $derived(new Map((board?.episodes ?? []).map((episode) => [episode.id, episode])))
    const subscribers = $derived(board?.readers.filter((reader) => reader.subscribed).length ?? 0)
    const defaultBoardName = $derived(currentCharacter ? [currentCharacter.name, currentChat?.name].filter(Boolean).join(' ') : '')
    const allFolded = $derived(pagePosts.length > 0 && pagePosts.every((post) => folded.has(post.no)))
    const managed = $derived(manageScope === 'all' || !currentCharacter
        ? index.boards
        : index.boards.filter((item) => item.characterId === currentCharacter.chaId))

    function matchesSearch(post: ReaderBoardPost): boolean {
        const episode = post.episodeId ? episodeById.get(post.episodeId) : undefined
        const title = [post.title, episode?.title ?? ''].join('\n')
        const body = [post.body, ...(post.poll?.options ?? [])].join('\n')
        const fields = searchField === 'author' ? [post.author]
            : searchField === 'title' ? [title]
                : searchField === 'body' ? [body]
                    : [title, body]
        return fields.some((value) => value.toLowerCase().includes(searchTerm))
    }

    /** Message index ranges for turns [from, to], `size` turns per episode (0: one episode). */
    function turnRanges(from: number, to: number, size: number): { start: number; end: number }[] {
        const last = Math.min(to, totalTurns)
        const step = size > 0 ? size : last - from + 1
        const ranges: { start: number; end: number }[] = []
        for (let turn = from; turn <= last; turn += step) {
            const end = Math.min(last, turn + step - 1)
            // A range opens right after the previous turn, so the user message
            // that led to this turn goes with it.
            const start = Math.max(analysis?.nextStart ?? 0, turn <= 1 ? 0 : turnIndexes[turn - 2] + 1)
            ranges.push({ start, end: turnIndexes[end - 1] })
        }
        return ranges
    }

    /** Turn numbers an episode covers in this chat, or how many when they are gone. */
    function episodeTurns(episode: { id: string; messageKeys: string[] }): string {
        const resolved = analysis?.resolvedViewIndexes[episode.id]
        const turns = resolved && resolved.length > 0
            ? resolved.map((vi) => turnByViewIndex.get(vi)).filter((turn): turn is number => turn !== undefined)
            : episode.messageKeys.map((key) => turnByKey.get(key)).filter((turn): turn is number => turn !== undefined)
        if (turns.length === 0) return ''
        const min = Math.min(...turns)
        const max = Math.max(...turns)
        return min === max ? `턴 ${min}` : `턴 ${min}~${max}`
    }

    const FOLD_KEY = (id: string) => `risubard-reader-board-folded:${id}`

    function loadFolded() {
        if (!board) { folded = new Set(); return }
        try {
            const value = JSON.parse(localStorage.getItem(FOLD_KEY(board.id)) ?? '[]')
            folded = new Set(Array.isArray(value) ? value.filter((no) => typeof no === 'number') : [])
        }
        catch { folded = new Set() }
    }

    function saveFolded(next: Set<number>) {
        folded = next
        if (!board) return
        try { localStorage.setItem(FOLD_KEY(board.id), JSON.stringify([...next])) } catch {}
    }

    function toggleFold(postNo: number) {
        const next = new Set(folded)
        if (next.has(postNo)) next.delete(postNo)
        else next.add(postNo)
        saveFolded(next)
    }

    function foldPage(fold: boolean) {
        const next = new Set(folded)
        for (const post of pagePosts) {
            if (fold) next.add(post.no)
            else next.delete(post.no)
        }
        saveFolded(next)
    }

    function applyPreset(preset: Pick<ReaderBoardConceptPreset, 'concept' | 'level' | 'harshness'>, target: 'board' | 'create') {
        if (target === 'create') {
            createConcept = preset.concept
            createLevel = preset.level
            createHarshness = preset.harshness
            return
        }
        if (!board) return
        board.settings.concept = preset.concept
        board.settings.level = preset.level
        board.settings.harshness = preset.harshness
        void persist()
    }

    async function savePreset() {
        if (!board) return
        const name = (await alertInput('프리셋 이름', [], ''))?.trim()
        if (!name) return
        const preset: ReaderBoardConceptPreset = {
            id: `preset-${Date.now().toString(36)}`,
            name: name.slice(0, 40),
            concept: board.settings.concept,
            level: board.settings.level,
            harshness: board.settings.harshness,
        }
        // Same name replaces the old one.
        const presets = [...index.conceptPresets.filter((item) => item.name !== preset.name), preset]
        index = await saveReaderBoardOptions({ conceptPresets: presets }, index)
        notice = `'${preset.name}' 프리셋을 저장했습니다. 새 게시판을 만들 때도 고를 수 있습니다.`
    }

    async function removePreset(preset: ReaderBoardConceptPreset) {
        if (!(await alertConfirm(`'${preset.name}' 프리셋을 지울까요?`))) return
        index = await saveReaderBoardOptions({ conceptPresets: index.conceptPresets.filter((item) => item.id !== preset.id) }, index)
    }

    async function setAppearance(patch: Partial<ReaderBoardAppearance>) {
        // Show it at once; a later click must not be undone by an earlier save.
        const appearance = { ...index.appearance, ...patch }
        index = { ...index, appearance }
        index = await saveReaderBoardOptions({ appearance }, index)
    }

    function pageWindow(current: number, count: number): number[] {
        const start = Math.max(1, Math.min(current - 2, count - 4))
        return Array.from({ length: Math.min(5, count) }, (_, i) => start + i)
    }

    function readRatio(): number {
        try {
            const value = Number(localStorage.getItem(RATIO_KEY))
            return Number.isFinite(value) && value >= 0.15 && value <= 0.75 ? value : 0.34
        }
        catch { return 0.34 }
    }

    function readCollapsed(): boolean {
        try { return localStorage.getItem(COLLAPSED_KEY) === '1' }
        catch { return false }
    }

    function setCollapsed(value: boolean) {
        collapsed = value
        try { localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0') } catch {}
    }

    function setRatio(value: number) {
        ratio = Math.min(0.75, Math.max(0.15, value))
        try { localStorage.setItem(RATIO_KEY, String(ratio)) } catch {}
    }

    let stopActiveDrag: (() => void) | null = null

    function resize(event: PointerEvent) {
        event.preventDefault()
        const container = dockElement?.parentElement
        if (!container) return
        stopActiveDrag?.()
        stopActiveDrag = startPointerDrag((move: PointerEvent) => {
            const bounds = container.getBoundingClientRect()
            if (bounds.width > 0) setRatio((bounds.right - move.clientX) / bounds.width)
        }, () => { stopActiveDrag = null })
    }

    function resizeByKeyboard(event: KeyboardEvent) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        setRatio(ratio + (event.key === 'ArrowLeft' ? 0.05 : -0.05))
    }

    function errorText(cause: unknown): string {
        return cause instanceof Error ? cause.message : String(cause)
    }

    function formatTime(time: number): string {
        if (!time) return ''
        const date = new Date(time)
        const pad = (value: number) => String(value).padStart(2, '0')
        return `${date.getMonth() + 1}.${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    function storyName(): string {
        return currentCharacter?.name ?? ''
    }

    /** Names of linked chats, or null when none of them still exists. */
    function chatLabels(summary: Pick<ReaderBoardSummary, 'chatKeys'>): string[] {
        const labels: string[] = []
        for (const key of summary.chatKeys) {
            const split = key.indexOf(':')
            const chaId = key.slice(0, split)
            const chatId = key.slice(split + 1)
            const owner = DBState.db.characters.find((item) => item?.chaId === chaId)
            const chat = owner?.chats?.find((item) => item?.id === chatId)
            if (chat) labels.push(`${owner!.name} / ${chat.name || '이름 없는 챗'}`)
        }
        return labels
    }

    async function load() {
        loading = true
        loadError = ''
        try {
            index = await loadReaderBoardIndex()
            await openLinkedBoard()
        }
        catch (cause) {
            loadError = errorText(cause)
        }
        finally {
            loading = false
        }
    }

    async function openLinkedBoard() {
        const id = chatKey ? index.links[chatKey] : undefined
        notice = ''
        newWorkTarget = null
        board = id ? await loadReaderBoard(id) : null
        if (view === 'manage' && board) view = 'board'
        targetOpen = false
        if (!board?.tabs.some((tab) => tab.id === feedTab)) feedTab = 'all'
        await loadUndo()
        resetRange()
    }

    async function loadUndo() {
        loadFolded()
        const saved = board ? await loadRunUndo(board.id) : null
        undoRecord = saved?.run ?? null
        undoCount = saved?.depth ?? 0
    }

    function resetRange() {
        replyTarget = null
        composeOpen = false
        page = 1
        if (!board || !chatKey) return
        const current = analyzeChat(board, chatKey, views)
        rangeStart = views.slice(0, current.nextStart).filter((view) => view.role === 'char').length + 1
        rangeEnd = views.filter((view) => view.role === 'char').length
    }

    async function persist(next: ReaderBoard | null = board) {
        if (!next) return
        try {
            index = await saveReaderBoard($state.snapshot(next) as ReaderBoard, index)
        }
        catch (cause) {
            notice = `저장하지 못했습니다. ${errorText(cause)}`
        }
    }

    async function showBoard(target: ReaderBoard) {
        board = target
        view = 'board'
        await loadUndo()
        resetRange()
    }

    async function createBoard() {
        if (!currentCharacter || !chatKey) return
        const created = newReaderBoard({
            name: createName.trim() || defaultBoardName || `${currentCharacter.name} 독자 게시판`,
            characterId: currentCharacter.chaId,
            chatKey,
            concept: createConcept.trim(),
            level: createLevel,
            harshness: createHarshness,
        })
        await persist(created)
        createName = ''
        createConcept = ''
        createLevel = 1
        createHarshness = 2
        await showBoard(created)
        notice = '게시판을 만들었습니다. 첫 생성 때 독자 명단이 함께 만들어집니다.'
    }

    async function adoptMatch(summary: ReaderBoardSummary, mode: 'fork' | 'share' | 'side') {
        if (!chatKey) return
        const source = await loadReaderBoard(summary.id)
        if (!source) {
            notice = '게시판을 불러오지 못했습니다.'
            return
        }
        if (mode === 'fork') {
            const fork = forkBoardForChat(source, chatKey)
            await persist(fork)
            await showBoard(fork)
            notice = `'${source.name}'을(를) 이 챗용으로 분기했습니다. 독자는 지금까지의 기억을 이어 갑니다.`
        }
        else {
            const result = await linkChat(source, chatKey, index)
            index = result.index
            await showBoard(result.board)
            if (mode === 'side') {
                view = 'board'
                openTarget('new')
                notice = `'${source.name}'에 외전으로 연재합니다. 탭과 외전 제목을 정한 뒤 적용을 누르세요.`
            }
            else notice = `'${source.name}'을(를) 이 챗과 함께 씁니다.`
        }
    }

    async function connectBoard(summary: ReaderBoardSummary) {
        if (!chatKey) return
        const target = await loadReaderBoard(summary.id)
        if (!target) return
        if (target.chatKeys.length > 0) {
            const confirmed = await alertConfirm(`'${target.name}'은(는) 다른 챗에도 연결되어 있습니다. 같은 게시판을 함께 쓸까요? 따로 이어 가려면 취소하고 복제를 쓰세요.`)
            if (!confirmed) return
        }
        const result = await linkChat(target, chatKey, index)
        index = result.index
        await showBoard(result.board)
    }

    function openNewWork(summary: ReaderBoardSummary) {
        newWorkTarget = summary
        newWorkTitle = ''
        newWorkKind = 'new'
        newWorkNoticeTitle = ''
        newWorkNoticeBody = ''
        newWorkWelcomeBack = true
    }

    async function submitNewWork() {
        if (!newWorkTarget || !chatKey) return
        const target = await loadReaderBoard(newWorkTarget.id)
        if (!target) {
            notice = '게시판을 불러오지 못했습니다.'
            return
        }
        const others = target.chatKeys.filter((key) => key !== chatKey).length
        if (others > 0 && !(await alertConfirm(`'${target.name}'은(는) 다른 챗 ${others}개에 연결되어 있습니다. 새 작품을 시작하면 게시판이 이 챗으로 옮겨 오고 그 챗들과의 연결은 끊깁니다. 계속할까요?`))) return
        const result = await startWorkOnChat(target, {
            chatKey,
            title: newWorkTitle,
            kind: newWorkKind,
            notice: { title: newWorkNoticeTitle, body: newWorkNoticeBody },
            welcomeBack: newWorkWelcomeBack,
        }, index)
        index = result.index
        newWorkTarget = null
        await showBoard(result.board)
        notice = `새 작품을 시작했습니다. 독자는 성격과 취향을 그대로 가지고, 이전 작품과 비교하며 읽습니다.${newWorkNoticeBody.trim() ? ' 공지에 대한 반응은 다음 생성 때 받습니다.' : ''}`
    }

    async function previewBoard(summary: ReaderBoardSummary) {
        const target = await loadReaderBoard(summary.id)
        if (target) await showBoard(target)
    }

    async function disconnect(summary: ReaderBoardSummary) {
        if (!chatKey) return
        const target = summary.id === board?.id ? board : await loadReaderBoard(summary.id)
        if (!target) return
        index = await unlinkChat(target, chatKey, index)
        if (board?.id === target.id) board = { ...target }
    }

    async function renameBoard(summary: ReaderBoardSummary) {
        const name = (await alertInput('게시판 이름', [], summary.name))?.trim()
        if (!name || name === summary.name) return
        const target = summary.id === board?.id ? board : await loadReaderBoard(summary.id)
        if (!target) return
        target.name = name.slice(0, 120)
        await persist(target)
    }

    async function duplicate(summary: ReaderBoardSummary) {
        const source = await loadReaderBoard(summary.id)
        if (!source) return
        await persist(copyBoard(source))
        notice = `'${source.name}'의 사본을 만들었습니다. 어느 챗에도 연결되지 않은 상태입니다.`
    }

    async function removeBoard(summary: ReaderBoardSummary) {
        const confirmed = await alertConfirm(`'${summary.name}'을(를) 삭제할까요? 게시글 ${summary.postCount}개와 독자 ${summary.readerCount}명의 기억이 사라지며 되돌릴 수 없습니다. 보관하려면 먼저 HTML로 저장하세요.`)
        if (!confirmed) return
        index = await deleteReaderBoard(summary.id, index)
        if (board?.id === summary.id) {
            board = null
            view = 'manage'
        }
    }

    async function exportBoard(summary: Pick<ReaderBoardSummary, 'id'>, format: 'html' | 'md') {
        const target = summary.id === board?.id ? $state.snapshot(board) as ReaderBoard : await loadReaderBoard(summary.id)
        if (!target) return
        try {
            await downloadFile(
                readerBoardExportFileName(target.name, format, new Date()),
                format === 'html' ? renderReaderBoardHtml(target) : renderReaderBoardMarkdown(target),
            )
        }
        catch (cause) {
            notice = `저장하지 못했습니다. ${errorText(cause)}`
        }
    }

    async function importBoard() {
        const file = await selectSingleFile(['html', 'htm', 'json'])
        if (!file) return
        try {
            const imported = adoptImportedBoard(parseReaderBoardImport(new TextDecoder().decode(file.data)))
            await persist(imported)
            notice = `'${imported.name}'을(를) 가져왔습니다. 관리 목록에서 이 챗에 연결할 수 있습니다.`
            view = 'manage'
        }
        catch (cause) {
            notice = errorText(cause)
        }
    }

    function openTarget(choice?: string) {
        if (!board) return
        targetChoice = choice ?? target?.id ?? 'main'
        newSeriesTabId = board.tabs.at(-1)?.id ?? NEW_TAB
        newTabName = 'IF 스토리'
        newSeriesTitle = ''
        targetOpen = true
    }

    async function applyTarget() {
        if (!board || !chatKey) return
        if (targetChoice === 'new') {
            const tabId = board.tabs.some((tab) => tab.id === newSeriesTabId)
                ? newSeriesTabId
                : addTab(board, { id: `tab-${Date.now().toString(36)}`, name: newTabName }).id
            const series = startSeries(board, { id: `series-${Date.now().toString(36)}`, chatKey, views, tabId, title: newSeriesTitle })
            feedTab = 'all'
            notice = `이 챗은 이제 '${seriesLabel(board, series)}'에 연재합니다. 외전은 1화부터 따로 번호를 매기고, 첫 화를 올릴 때 연재 시작 알림이 함께 올라갑니다.`
        }
        else {
            const next = targetChoice === 'main' ? undefined : findSeries(board, targetChoice)
            if (!setChatTarget(board, chatKey, next?.id)) return
            notice = next ? `이 챗은 이제 '${seriesLabel(board, next)}'에 연재합니다.` : '이 챗은 이제 본편에 연재합니다.'
        }
        targetOpen = false
        await persist()
        resetRange()
    }

    async function finishSeries() {
        if (!board || !target || target.status === 'ended') return
        const count = board.episodes.filter((episode) => episode.seriesId === target!.id && episode.status === 'published').length
        if (!(await alertConfirm(`외전 『${target.title}』을(를) ${count}화로 완결할까요? 완결 알림이 올라가고, 이 외전에는 더 연재할 수 없습니다. 이후 이 챗을 되감아도 외전 화는 내려가지 않습니다.`))) return
        endSeries(board, target.id)
        await persist()
        notice = `외전 『${target.title}』을(를) 완결했습니다. 이 챗에서 계속 쓰려면 연재 위치를 바꾸세요.`
    }

    function generate() {
        if (!board) return
        const ranges: ({ start: number; end: number } | undefined)[] = plannedRanges.length > 0 ? [...plannedRanges] : [undefined]
        void runBatch(ranges, undefined, ranges.length > 1
            ? `턴 ${rangeStart}~${Math.min(rangeEnd, totalTurns)}을 ${ranges.length}화로 나눠 차례로 올립니다.`
            : '')
    }

    function generatePost(post: ReaderBoardPost) {
        void runBatch([undefined], post.no, '')
    }

    /**
     * Runs one press of a generate button: one request per range (more after
     * a split), saving after each. The board from before is kept so the run
     * can be undone or rolled again.
     */
    async function runBatch(ranges: ({ start: number; end: number } | undefined)[], onlyPostNo: number | undefined, splitMessage: string, before?: ReaderBoard, open?: ReaderBoardOpenRequest) {
        if (!board || !linked || running) return
        const start = before ?? $state.snapshot(board) as ReaderBoard
        if (ranges.length > 1) {
            const requests = ranges.length + (start.readers.length === 0 ? 1 : 0)
            const confirmed = await alertConfirm(`${splitMessage || `${ranges.length}화를 차례로 올립니다.`} 모델 요청을 ${requests}번 보냅니다. 중간에 멈춰도 그때까지 올린 화는 남습니다.`)
            if (!confirmed) return
        }
        running = true
        notice = ''
        controller = new AbortController()
        const totals = { comments: 0, threads: 0, votes: 0, roster: 0, newReaders: [] as string[], dropped: [] as string[], returned: [] as string[] }
        let done = 0
        let working = start
        try {
            for (const range of ranges) {
                if (ranges.length > 1) progress = { done, total: ranges.length }
                const result = await runReaderBoard({
                    board: working,
                    chatKey,
                    views,
                    range,
                    editNote: done === 0 && !onlyPostNo && !open ? editNote.trim() || undefined : undefined,
                    onlyPostNo,
                    open,
                    wiki: currentCharacter && currentChat?.id
                        ? { characterId: currentCharacter.chaId, chatId: currentChat.id, messages: currentChat.message.map((message) => ({ chatId: message.chatId, role: message.role })) }
                        : undefined,
                    model: index.model,
                    systemPrompt: index.systemPromptEnabled ? index.systemPrompt : undefined,
                    storyName: storyName(),
                    currentCharacter,
                    signal: controller.signal,
                    onStage: (value) => { stage = value },
                })
                working = result.board
                board = result.board
                await persist(result.board)
                done++
                totals.comments += result.applied.comments
                totals.threads += result.applied.threads
                totals.votes += result.applied.votes
                totals.roster += result.rosterAdded
                totals.newReaders.push(...result.applied.newReaders)
                totals.dropped.push(...result.applied.dropped)
                totals.returned.push(...result.applied.returned)
            }
        }
        catch (cause) {
            const kept = done > 0 ? `${ranges.length}화 중 ${done}화까지 올렸습니다.` : '게시판은 그대로입니다.'
            notice = controller?.signal.aborted ? `생성을 멈췄습니다. ${kept}` : `생성하지 못했습니다. ${kept} ${errorText(cause)}`
        }
        finally {
            running = false
            stage = null
            progress = null
            controller = null
        }
        if (done > 0 && board) {
            if (!onlyPostNo && !open) editNote = ''
            const record: ReaderBoardRunRecord = { chatKey, ranges, onlyPostNo, ...(open ? { open } : {}), after: board.updatedAt, savedAt: Date.now() }
            try {
                undoCount = await saveRunUndo(start, record, board.settings.undoDepth)
                undoRecord = record
            }
            catch { undoRecord = null; undoCount = 0 }
        }
        resetRange()
        if (done === 0 || notice) return
        const parts = [`댓글 ${totals.comments}개`]
        if (ranges.length > 1) parts.unshift(`${done}화 연재`)
        if (totals.roster) parts.unshift(`독자 ${totals.roster}명 입장`)
        if (totals.votes) parts.push(`투표 ${totals.votes}표`)
        if (totals.threads && open) parts.unshift('토론란에 독자 글이 올라왔습니다')
        else if (totals.threads) parts.push(`토론란 새 글 ${totals.threads}개`)
        if (totals.newReaders.length) parts.push(`새 독자 ${totals.newReaders.join(', ')}`)
        if (totals.dropped.length) parts.push(`구독 취소 ${totals.dropped.join(', ')}`)
        if (totals.returned.length) parts.push(`복귀 ${totals.returned.join(', ')}`)
        notice = parts.join(', ')
    }

    function showOpenForm(kind: 'topic' | 'poll') {
        openForm = kind
        if (kind === 'topic' && lastEpisodeNo > 0) {
            topicFrom = lastEpisodeNo
            topicTo = lastEpisodeNo
        }
    }

    function showForum() {
        section = 'forum'
        forumFilter = 'all'
        page = 1
    }

    /** The readers write one post about the topic and argue over it. */
    function openTopic() {
        if (!canOpenTopic) return
        const episodes = topicKind === 'episode' && lastEpisodeNo > 0
            ? { from: clampInt(topicFrom, 1, lastEpisodeNo, lastEpisodeNo), to: clampInt(topicTo, 1, lastEpisodeNo, lastEpisodeNo) }
            : undefined
        const author = topicAuthor.trim()
        const request: ReaderBoardOpenRequest = { kind: 'topic', topic: topicKind, subject: topicSubject.trim(), ...(episodes ? { episodes } : {}), ...(author ? { author } : {}) }
        openForm = null
        topicSubject = ''
        showForum()
        void runBatch([undefined], undefined, '', undefined, request)
    }

    /** Opens a poll; the readers vote and say why. */
    function openPoll() {
        if (!canOpenPoll) return
        const request: ReaderBoardOpenRequest = { kind: 'poll', title: pollTitle.trim(), options: pollOptions }
        openForm = null
        pollOptionsText = ''
        showForum()
        void runBatch([undefined], undefined, '', undefined, request)
    }

    /** Closes a poll, posts the result to the serial section and lets the readers react. */
    async function finishPoll(post: ReaderBoardPost) {
        if (!board || running) return
        if (!(await alertConfirm(`'${post.title}' 투표를 마감할까요? 연재란에 결과 발표 글이 올라가고, 독자들이 결과에 반응합니다.`))) return
        const result = closePoll(board, post.no)
        if (!result) return
        await persist()
        await runBatch([undefined], result.no, '')
        if (!notice.startsWith('생성')) notice = `결과 발표 글 #${result.no}을(를) 연재란에 올렸습니다. ${notice}`
    }

    /** Puts the board back to just before the last run. */
    async function undoLastRun() {
        if (!board || !canUndo) return
        if (!(await alertConfirm('마지막 생성을 되돌릴까요? 그때 올라간 화, 댓글, 독자의 생각 변화가 모두 사라집니다.'))) return
        const saved = await loadRunUndo(board.id)
        if (!saved) return
        board = saved.board
        await persist(saved.board)
        await popRunUndo(saved.board.id)
        await loadUndo()
        resetRange()
        notice = canUndo ? `마지막 생성을 되돌렸습니다. ${undoCount}번 더 되돌릴 수 있습니다.` : '마지막 생성을 되돌렸습니다.'
    }

    async function setUndoDepth(depth: number) {
        if (!board) return
        board.settings.undoDepth = depth
        await persist()
        const count = await trimRunUndo(board.id, depth)
        if (undoRecord) undoCount = count
    }

    /** Undoes the last run and runs it again with the same range. */
    async function rerollLastRun() {
        if (!board || !canUndo || running) return
        const saved = await loadRunUndo(board.id)
        if (!saved) return
        await runBatch(saved.run.ranges, saved.run.onlyPostNo, '같은 범위를 다시 생성합니다.', saved.board, saved.run.open)
    }

    async function syncEditsSilently() {
        if (!board || !linked || running) return
        const synced = syncEditedEpisodes(board, chatKey, views)
        if (synced.length === 0) return
        editNote = ''
        await persist()
        resetRange()
        notice = `${synced.map((episode) => episodeLabel(episode, board!)).join(', ')}의 바뀐 본문을 알림 없이 반영했습니다.`
    }

    async function retractLastEpisode(episode: ReaderBoardEpisode) {
        if (!board || running || !canRetractEpisode(board, episode.id)) return
        if (!(await alertConfirm(`${episodeTitle(episode, board)}을(를) 내릴까요? 게시판에 내려간 화로 남고 독자들은 이전 내용을 기억합니다. 다음 연재 때 개정판으로 다시 올릴 수 있습니다.`))) return
        const post = retractEpisode(board, episode.id)
        if (!post) return
        editNote = ''
        await persist()
        resetRange()
        notice = `${episodeLabel(episode, board)}를 내렸습니다. 다음 연재 때 개정판으로 다시 올릴 수 있습니다.`
    }

    async function removeEpisode(post: ReaderBoardPost) {
        if (!board || !post.episodeId) return
        const episode = episodeById.get(post.episodeId)
        if (!episode) return
        if (!(await alertConfirm(`${episodeTitle(episode, board)}을(를) 댓글과 지표째 지울까요? 이 화의 메시지는 다시 연재할 수 있습니다. 이 화를 읽고 바뀐 독자의 생각은 남으니, 방금 올린 화라면 '되돌리기'가 더 깔끔합니다.`))) return
        deleteEpisode(board, post.episodeId)
        await persist()
        resetRange()
    }

    async function banHandle(handle: string) {
        if (!board) return
        const reader = board.readers.find((item) => item.handle === handle)
        if (!reader) return
        const choice = await alertConfirmMulti(`'${handle}'을(를) 차단할까요? 차단한 독자는 다시 댓글을 달지 않습니다.`, [
            '차단만',
            { label: '차단하고 댓글도 지우기', variant: 'destructive' },
        ])
        if (choice !== 0 && choice !== 1) return
        banReader(board, reader.id, choice === 1)
        await persist()
        notice = `'${handle}'을(를) 차단했습니다.${choice === 1 ? ' 쓴 댓글과 글도 지웠습니다.' : ''}`
    }

    async function unbanReader(reader: ReaderBoardReader) {
        reader.banned = false
        await persist()
    }

    async function saveSystemPrompt(enabled = index.systemPromptEnabled) {
        index = await saveReaderBoardSystemPrompt({ systemPrompt: systemPromptDraft, systemPromptEnabled: enabled }, index)
    }

    async function moreReaders() {
        if (!board || running) return
        running = true
        stage = 'roster'
        controller = new AbortController()
        try {
            const result = await runRoster({
                board: $state.snapshot(board) as ReaderBoard,
                model: index.model,
                systemPrompt: index.systemPromptEnabled ? index.systemPrompt : undefined,
                storyName: storyName(),
                currentCharacter,
                signal: controller.signal,
            })
            board = result.board
            await persist(result.board)
            notice = `독자 ${result.added}명이 들어왔습니다.`
        }
        catch (cause) {
            notice = controller?.signal.aborted ? '멈췄습니다.' : `독자를 만들지 못했습니다. ${errorText(cause)}`
        }
        finally {
            running = false
            stage = null
            controller = null
        }
    }

    function startReply(post: ReaderBoardPost, ref?: string) {
        replyTarget = { postNo: post.no, ref }
        composeOpen = true
        composeTitle = ''
    }

    async function submitCompose() {
        if (!board || !composeBody.trim()) return
        if (replyTarget) {
            addComment(board, replyTarget.postNo, { author: board.settings.authorName, text: composeBody, replyTo: replyTarget.ref, byAuthor: true })
        }
        else {
            addAuthorPost(board, { title: composeTitle, body: composeBody })
            page = 1
        }
        composeBody = ''
        composeTitle = ''
        replyTarget = null
        composeOpen = false
        await persist()
    }

    async function removeAuthorPost(post: ReaderBoardPost) {
        if (!board) return
        const label = post.kind === 'poll' ? '투표' : post.kind === 'thread' ? `${post.author}의 글` : '작가 글'
        if (!(await alertConfirm(`${label} #${post.no}을(를) 지울까요? 달린 댓글${post.kind === 'poll' ? '과 표' : ''}도 함께 사라집니다. 이 글을 읽고 바뀐 독자의 생각은 남습니다.`))) return
        deletePost(board, post.no)
        await persist()
    }

    async function setModel(model: ReaderBoardIndex['model']) {
        index = await saveReaderBoardModel(model, index)
    }

    async function removeReader(reader: ReaderBoardReader) {
        if (!board) return
        if (!(await alertConfirm(`'${reader.handle}'을(를) 명단에서 뺄까요? 이미 쓴 댓글은 남습니다.`))) return
        board.readers = board.readers.filter((item) => item.id !== reader.id)
        await persist()
    }

    function addBlankReader() {
        if (!board) return
        const id = `manual-${Date.now().toString(36)}`
        board.readers.push({
            id,
            handle: `독자${board.readers.length + 1}`,
            persona: '',
            taste: '',
            dealbreakers: '',
            level: board.settings.level,
            activity: 0.6,
            opinion: '',
            pastOpinions: [],
            theories: [],
            subscribed: true,
            joinedPostNo: board.nextPostNo - 1,
            lastActivePostNo: 0,
        })
        editingReader = id
    }

    /** "약 12화", "약 0.6권", or "0.1권 미만" for a sliver. */
    function amount(value: number, unit: string): string {
        if (value >= 10) return `약 ${Math.round(value).toLocaleString()}${unit}`
        if (value >= 0.1) return `약 ${(Math.round(value * 10) / 10).toLocaleString()}${unit}`
        return value > 0 ? `0.1${unit} 미만` : `0${unit}`
    }

    function duration(minutes: number): string {
        if (minutes < 60) return `${Math.max(1, minutes)}분`
        const hours = Math.floor(minutes / 60)
        return minutes % 60 ? `${hours}시간 ${minutes % 60}분` : `${hours}시간`
    }

    function bar(value: number): string {
        return `${Math.max(0, Math.min(10, value)) * 10}%`
    }

    let started = false
    $effect(() => {
        if (!open || started) return
        started = true
        void load()
    })

    // Follow the chat the user is looking at.
    let lastChatKey = ''
    $effect(() => {
        const key = chatKey
        if (!started || loading || key === lastChatKey) return
        lastChatKey = key
        untrack(() => { void openLinkedBoard() })
    })

    // A new start (after publishing or a rewind) resets the range; new
    // messages move its end along.
    let lastFirstTurn = -1
    let lastTotal = -1
    $effect(() => {
        const total = totalTurns
        const first = analysis ? firstTurn : undefined
        untrack(() => {
            if (first === undefined) return
            const followEnd = rangeEnd === lastTotal
            if (first !== lastFirstTurn) {
                rangeStart = first
                rangeEnd = total
            }
            else if (followEnd || rangeEnd > total || rangeEnd < rangeStart) {
                rangeEnd = total
            }
            lastFirstTurn = first
            lastTotal = total
        })
    })

    // The start form names the board after the character and chat.
    $effect(() => {
        const name = defaultBoardName
        const show = !board
        untrack(() => { if (show) createName = name })
    })

    // The draft follows the saved prompt (loaded with the index).
    $effect(() => {
        const saved = index.systemPrompt
        untrack(() => { systemPromptDraft = saved })
    })

    $effect(() => {
        if (open) untrack(() => { if (collapsed) setCollapsed(false) })
    })

    onDestroy(() => {
        stopActiveDrag?.()
        controller?.abort()
    })
</script>

{#snippet composer()}
    {#if board}
        <form class="compose-form" onsubmit={(event) => { event.preventDefault(); void submitCompose() }}>
            {#if replyTarget}
                {@const target = replyTarget.ref ? findComment(board, replyTarget.ref) : undefined}
                <p class="compose-target"><ReplyIcon size={13} /> {target ? `${target.author}의 댓글에 답글` : '이 글에 댓글'}</p>
            {:else}
                <input class="field" bind:value={composeTitle} maxlength="300" placeholder="제목 (예: 공지, 설정을 고쳤습니다)" aria-label="글 제목" />
            {/if}
            <textarea class="field area" bind:value={composeBody} rows="3" maxlength="6000" placeholder={replyTarget ? '답글 내용' : '독자에게 할 말'} aria-label="내용" data-reader-board-compose-body></textarea>
            <div class="form-actions">
                <ShButton variant="outline" size="sm" type="button" onclick={() => { composeOpen = false; replyTarget = null }}><XIcon size={14} /> 취소</ShButton>
                <ShButton variant="primary" size="sm" type="submit" disabled={!composeBody.trim()} data-reader-board-compose-submit><SendHorizontalIcon size={14} /> 올리기</ShButton>
            </div>
            <p class="hint">{replyTarget ? "올린 뒤 글 아래의 '이 글에 독자 반응 받기'로 이 글만 반응을 받을 수 있습니다." : '올린 글은 바로 저장됩니다. 독자 반응은 생성 버튼이나 글 아래 버튼으로 받습니다.'}</p>
        </form>
    {/if}
{/snippet}

<aside
    bind:this={dockElement}
    class="reader-board-dock look-{index.appearance.style}"
    style:--rb-scale={index.appearance.scale}
    class:closed={!open}
    class:collapsed
    style:flex-basis={collapsed ? null : `${ratio * 100}%`}
    aria-label="독자 게시판"
    aria-hidden={!open}
    inert={!open}
    data-reader-board
>
    <button type="button" class="rail" aria-label="독자 게시판 펼치기" title="펼치기" onclick={() => setCollapsed(false)}>
        <PanelRightOpenIcon size={18} />
        <span class="rail-title">독자 게시판</span>
        {#if running}<LoaderCircleIcon class="animate-spin" size={15} aria-label="생성 중" />{/if}
    </button>
    <button type="button" class="dock-resizer" aria-label="독자 게시판 폭 조절" onpointerdown={resize} onkeydown={resizeByKeyboard}></button>

    <header class="dock-header">
        <div class="dock-titlebar">
            <span class="dock-mark"><NewspaperIcon size={17} /></span>
            <div class="title-stack">
                <strong>{board?.name ?? '독자 게시판'}</strong>
                {#if board}
                    <small>
                        {#if work && board.works.length > 1}<span class="work-tag">{workLabel(work)}{work.kind === 'reboot' ? ' (다시 쓰기)' : ''}</span>{/if}
                        구독자 {totalSubscribers(board).toLocaleString()}명, 댓글 독자 {subscribers}명, 게시글 {board.posts.length}개
                        {#if board.forkedFrom}<span class="fork-tag"><GitBranchIcon size={11} /> {board.forkedFrom.boardName}에서 분기</span>{/if}
                    </small>
                {/if}
            </div>
            <span class="titlebar-spacer"></span>
            <button class="icon-button" class:active={view === 'manage'} type="button" aria-label="게시판 관리" title="게시판 관리" onclick={() => view = view === 'manage' ? 'board' : 'manage'} data-reader-board-manage>
                <LibraryIcon size={17} />
            </button>
            <button class="icon-button" type="button" aria-label="독자 게시판 접기" title="접기" onclick={() => setCollapsed(true)}><PanelRightCloseIcon size={18} /></button>
            <button class="icon-button" type="button" aria-label="독자 게시판 닫기" title="닫기" onclick={() => open = false}><XIcon size={18} /></button>
        </div>

        {#if board && view !== 'manage'}
            <div class="tabs" role="tablist" aria-label="게시판 보기">
                <button type="button" role="tab" aria-selected={view === 'board'} class:active={view === 'board'} onclick={() => view = 'board'}><NewspaperIcon size={14} /> 게시판</button>
                <button type="button" role="tab" aria-selected={view === 'readers'} class:active={view === 'readers'} onclick={() => view = 'readers'}><UsersIcon size={14} /> 독자</button>
                <button type="button" role="tab" aria-selected={view === 'metrics'} class:active={view === 'metrics'} onclick={() => view = 'metrics'}><ChartColumnIcon size={14} /> 지표</button>
                <button type="button" role="tab" aria-selected={view === 'volume'} class:active={view === 'volume'} onclick={() => view = 'volume'} data-reader-board-volume-tab><BookOpenIcon size={14} /> 분량</button>
                <button type="button" role="tab" aria-selected={view === 'settings'} class:active={view === 'settings'} onclick={() => view = 'settings'}><Settings2Icon size={14} /> 설정</button>
            </div>
        {/if}

        {#if board && view === 'board'}
            {#if !linked}
                <div class="banner">
                    <span>이 게시판은 지금 챗에 연결되어 있지 않아 읽기만 할 수 있습니다.</span>
                    {#if chatKey}
                        <ShButton variant="outline" size="xs" onclick={() => { const summary = index.boards.find((item) => item.id === board?.id); if (summary) void connectBoard(summary) }}><LinkIcon size={13} /> 이 챗에 연결</ShButton>
                    {/if}
                </div>
            {:else if analysis}
                {#if analysis.removed.length > 0}
                    <div class="banner warn" data-reader-board-rewind>
                        <RotateCcwIcon size={14} />
                        <span>{analysis.removed.map((episode) => episodeLabel(episode, board!)).join(', ')}의 메시지가 챗에서 사라졌습니다. 다음 생성 때 내려간 화로 처리되고, 독자들이 알아챕니다.</span>
                    </div>
                {/if}
                {#if analysis.edited.length > 0}
                    <div class="banner edit-banner" data-reader-board-edited>
                        <div class="banner-head">
                            <PencilIcon size={14} />
                            <span>{editedLabels.join(', ')} 본문이 바뀌었습니다. 다음 생성 때 수정 알림이 올라갑니다.</span>
                        </div>
                        <div class="banner-edit-controls">
                            <input class="field banner-note" bind:value={editNote} maxlength="300" placeholder="수정 공지 메모 (선택, 예: 후반 대사와 전개를 고쳤습니다)" disabled={running} aria-label="수정 공지 메모" data-reader-board-edit-note />
                            <div class="banner-actions">
                                <button type="button" class="link-button" disabled={running} onclick={() => void syncEditsSilently()} data-reader-board-sync-edits><CheckIcon size={12} /> 알림 없이 반영</button>
                                {#if retractableEdited}
                                    <button type="button" class="link-button danger" disabled={running} onclick={() => void retractLastEpisode(retractableEdited)} data-reader-board-retract-latest><RotateCcwIcon size={12} /> {episodeLabel(retractableEdited, board!)} 내리기</button>
                                {/if}
                            </div>
                        </div>
                    </div>
                {/if}
                <div class="publish-bar">
                    <div class="target-row" data-reader-board-target>
                        <span class="target-label">연재 위치</span>
                        <b class="target-name">{target ? seriesLabel(board, target) : MAIN_TAB_NAME}</b>
                        {#if target}
                            <span class="tag" class:subtle={targetEnded}>{targetEnded ? '완결' : target.branchNo ? `본편 ${target.branchNo}화에서 갈라짐` : '외전'}</span>
                        {/if}
                        <span class="titlebar-spacer"></span>
                        {#if target && !targetEnded}
                            <button type="button" class="link-button" disabled={running} onclick={() => void finishSeries()} data-reader-board-series-end><CheckIcon size={12} /> 완결</button>
                        {/if}
                        <button type="button" class="link-button accent" disabled={running} onclick={() => targetOpen ? targetOpen = false : openTarget()} aria-expanded={targetOpen} data-reader-board-target-open><GitBranchIcon size={12} /> {targetOpen ? '닫기' : '바꾸기'}</button>
                    </div>
                    {#if targetOpen}
                        <form class="target-form" onsubmit={(event) => { event.preventDefault(); void applyTarget() }} data-reader-board-target-form>
                            <div class="target-options" role="radiogroup" aria-label="이 챗의 연재 위치">
                                <label class="setting check"><input type="radio" name="rb-target" value="main" bind:group={targetChoice} /> <span>{MAIN_TAB_NAME}</span></label>
                                {#each ownSeries as item (item.id)}
                                    {@const count = board.episodes.filter((episode) => episode.seriesId === item.id && episode.status === 'published').length}
                                    <label class="setting check" class:disabled={item.status === 'ended'}>
                                        <input type="radio" name="rb-target" value={item.id} bind:group={targetChoice} disabled={item.status === 'ended' && item.id !== target?.id} />
                                        <span>{seriesLabel(board, item)} <small class="muted tabular">{count}화{item.status === 'ended' ? ', 완결' : ''}</small></span>
                                    </label>
                                {/each}
                                <label class="setting check"><input type="radio" name="rb-target" value="new" bind:group={targetChoice} data-reader-board-target-new /> <span>새 외전 시작</span></label>
                            </div>
                            {#if targetChoice === 'new'}
                                <div class="setting-row">
                                    <label class="setting">
                                        <span>탭</span>
                                        <select class="field" bind:value={newSeriesTabId} data-reader-board-series-tab>
                                            {#each board.tabs as tab (tab.id)}<option value={tab.id}>{tab.name}</option>{/each}
                                            <option value={NEW_TAB}>새 탭 만들기</option>
                                        </select>
                                    </label>
                                    {#if newSeriesTabId === NEW_TAB}
                                        <label class="setting"><span>새 탭 이름</span><input class="field" bind:value={newTabName} maxlength="40" placeholder="IF 스토리" data-reader-board-tab-name /></label>
                                    {/if}
                                </div>
                                <label class="setting"><span>외전 제목</span><input class="field" bind:value={newSeriesTitle} maxlength="80" placeholder="예: 캐릭터 1 로맨스 외전" data-reader-board-series-title /></label>
                                <p class="hint flush">{branchPreview > 0 ? `이 챗에 본편 ${branchPreview}화까지 들어 있어서, 본편 ${branchPreview}화 뒤에서 갈라진 이야기로 소개됩니다.` : '본편과 따로 진행되는 이야기로 소개됩니다.'} 외전은 1화부터 따로 번호를 매기고, 본편의 화 번호와 점수에 섞이지 않습니다.</p>
                            {:else if targetChoice === 'main' && ownSeries.length > 0}
                                <p class="hint flush">외전 화는 그대로 남습니다. 이 챗을 갈림길까지 되감고 본편으로 이어 써도 외전은 내려가지 않습니다.</p>
                            {/if}
                            <div class="form-actions">
                                <ShButton variant="outline" size="sm" type="button" onclick={() => targetOpen = false}><XIcon size={14} /> 취소</ShButton>
                                <ShButton variant="primary" size="sm" type="submit" disabled={targetChoice === (target?.id ?? 'main')} data-reader-board-target-apply><CheckIcon size={14} /> 적용</ShButton>
                            </div>
                        </form>
                    {/if}
                    {#if targetEnded}
                        <p class="muted small">외전 『{target?.title}』은(는) 완결되었습니다. 이 챗에서 더 연재하려면 연재 위치를 바꾸세요.{pendingAuthorCount > 0 ? ` 작가 글 ${pendingAuthorCount}건에 대한 반응은 받을 수 있습니다.` : ''}</p>
                    {:else if totalTurns >= firstTurn}
                        <div class="range" aria-label="연재 범위">
                            <span>연재할 턴</span>
                            <input class="field num" type="number" min={firstTurn} max={rangeEnd} value={rangeStart} disabled={running}
                                onchange={(event) => { rangeStart = clampInt(event.currentTarget.value, firstTurn, rangeEnd, firstTurn); event.currentTarget.value = String(rangeStart) }}
                                aria-label="시작 턴" data-reader-board-range-start />
                            <span>~</span>
                            <input class="field num" type="number" min={rangeStart} max={totalTurns} value={rangeEnd} disabled={running}
                                onchange={(event) => { rangeEnd = clampInt(event.currentTarget.value, rangeStart, totalTurns, totalTurns); event.currentTarget.value = String(rangeEnd) }}
                                aria-label="끝 턴" data-reader-board-range-end />
                            <span class="muted tabular">{rangeStory}턴{firstTurn > 1 ? `, 턴 ${firstTurn - 1}까지 연재함` : ''}</span>
                        </div>
                        <div class="range" aria-label="나눠 연재">
                            <span>나눠 올리기</span>
                            <input class="field num" type="number" min="0" max="500" value={splitSize} disabled={running}
                                onchange={(event) => { if (!board) return; board.settings.splitSize = clampInt(event.currentTarget.value, 0, 500, 0); event.currentTarget.value = String(board.settings.splitSize); void persist() }}
                                aria-label="한 화에 넣을 턴 수" data-reader-board-split />
                            <span class="muted tabular">{splitSize > 0 ? `턴씩, ${plannedRanges.length}화` : '0이면 한 화로'}</span>
                        </div>
                    {:else}
                        <p class="muted small">{firstTurn > 1 ? `턴 ${firstTurn - 1}까지 모두 연재했습니다.` : '아직 연재할 턴이 없습니다.'}{pendingAuthorCount > 0 ? ` 작가 글 ${pendingAuthorCount}건에 대한 반응은 받을 수 있습니다.` : ''}</p>
                    {/if}
                    <div class="publish-actions">
                        {#if running}
                            <span class="stage"><LoaderCircleIcon class="animate-spin" size={14} /> {stage === 'roster' ? '독자 명단을 만드는 중' : '독자들이 읽는 중'}{progress ? ` (${progress.done + 1}/${progress.total}화)` : ''}</span>
                            <ShButton variant="outline" size="sm" onclick={() => controller?.abort()}><SquareIcon size={13} /> 멈추기</ShButton>
                        {:else}
                            {#if canUndo}
                                <ShButton variant="ghost" size="sm" onclick={() => void undoLastRun()} data-reader-board-undo><Undo2Icon size={14} /> 되돌리기{undoCount > 1 ? ` (${undoCount})` : ''}</ShButton>
                                <ShButton variant="outline" size="sm" onclick={() => void rerollLastRun()} data-reader-board-reroll><RefreshCwIcon size={14} /> 다시 생성</ShButton>
                            {/if}
                            <ShButton variant="primary" size="sm" disabled={!canRun} onclick={() => generate()} data-reader-board-generate>
                                <SparklesIcon size={14} /> {canPublish ? (plannedRanges.length > 1 ? `${plannedRanges.length}화 연재하고 반응 받기` : '연재하고 반응 받기') : '독자 반응 받기'}
                            </ShButton>
                        {/if}
                    </div>
                </div>
            {/if}
        {/if}
        {#if notice}
            <p class="notice" aria-live="polite">{notice} <button type="button" class="link-button" onclick={() => notice = ''}>닫기</button></p>
        {/if}
    </header>

    <div class="body">
        {#if loading}
            <div class="state"><LoaderCircleIcon class="animate-spin" size={18} /> 게시판을 불러오는 중입니다.</div>
        {:else if loadError}
            <div class="state failure">
                <p>게시판 목록을 불러오지 못했습니다. {loadError}</p>
                <ShButton variant="outline" size="sm" onclick={() => void load()}><RotateCcwIcon size={14} /> 다시 시도</ShButton>
            </div>
        {:else if newWorkTarget}
            <form class="new-work" onsubmit={(event) => { event.preventDefault(); void submitNewWork() }} data-reader-board-new-work>
                <h3>'{newWorkTarget.name}'에서 새 작품 시작</h3>
                <p class="muted small">게시판이 이 챗으로 옮겨 오고, 지금까지의 작품은 연재 종료로 닫힙니다. 독자는 닉네임, 성격, 취향을 그대로 가지고, 이전 작품에 대한 생각은 한 줄 총평으로만 남습니다.</p>
                <label class="setting">
                    <span>새 작품 제목 (선택)</span>
                    <input class="field" bind:value={newWorkTitle} maxlength="120" placeholder="비워 두면 제목 없이 시작" />
                </label>
                <div class="setting">
                    <span>어떤 연재인가요</span>
                    <div class="segmented wide" role="radiogroup" aria-label="새 작품 종류">
                        <button type="button" role="radio" aria-checked={newWorkKind === 'new'} class:active={newWorkKind === 'new'} onclick={() => newWorkKind = 'new'}>완전히 새 이야기</button>
                        <button type="button" role="radio" aria-checked={newWorkKind === 'reboot'} class:active={newWorkKind === 'reboot'} onclick={() => newWorkKind = 'reboot'}>같은 이야기 다시 쓰기</button>
                    </div>
                    <p class="hint">{newWorkKind === 'reboot' ? '독자는 이전 판의 화별 내용을 기억하고, 같은 장면이 나아졌는지 비교합니다.' : '독자는 이전 작품의 설정이나 떡밥을 찾지 않고, 재미와 완성도만 비교합니다.'}</p>
                </div>
                <label class="setting">
                    <span>공지 제목 (선택)</span>
                    <input class="field" bind:value={newWorkNoticeTitle} maxlength="300" placeholder="예: 신작 연재를 시작합니다" />
                </label>
                <label class="setting">
                    <span>공지 내용 (선택)</span>
                    <textarea class="field area" bind:value={newWorkNoticeBody} rows="3" maxlength="6000" placeholder="예: 이전 작품을 즐겨 주셔서 감사합니다. 이번에는 다른 이야기를 해 보려고 합니다." data-reader-board-new-work-notice></textarea>
                </label>
                <label class="setting check">
                    <input type="checkbox" bind:checked={newWorkWelcomeBack} />
                    <span>구독을 끊었던 독자도 새 작품을 한 번 보러 옴</span>
                </label>
                <p class="hint">독자는 작가가 새로 시작하는 것을 평범한 일로 받아들이고, 몇 번째인지 따지지 않습니다. 지표는 작품별로 나뉘어 이전 작품의 같은 화수와 비교됩니다.</p>
                <div class="form-actions">
                    <ShButton variant="outline" size="sm" type="button" onclick={() => newWorkTarget = null}><XIcon size={14} /> 취소</ShButton>
                    <ShButton variant="primary" size="sm" type="submit" data-reader-board-new-work-submit><FilePlusIcon size={14} /> 새 작품 시작</ShButton>
                </div>
            </form>
        {:else if view === 'manage'}
            <section class="manage" data-reader-board-manage-view>
                <div class="manage-head">
                    <div class="segmented" role="radiogroup" aria-label="보기 범위">
                        <button type="button" role="radio" aria-checked={manageScope === 'character'} class:active={manageScope === 'character'} onclick={() => manageScope = 'character'}>현재 캐릭터</button>
                        <button type="button" role="radio" aria-checked={manageScope === 'all'} class:active={manageScope === 'all'} onclick={() => manageScope = 'all'}>전체</button>
                    </div>
                    <span class="titlebar-spacer"></span>
                    <ShButton variant="outline" size="sm" onclick={() => void importBoard()} data-reader-board-import><UploadIcon size={14} /> 가져오기</ShButton>
                    {#if chatKey && !index.links[chatKey]}
                        <ShButton variant="outline" size="sm" onclick={() => { board = null; view = 'board' }}><PlusIcon size={14} /> 새 게시판</ShButton>
                    {/if}
                </div>
                {#if managed.length === 0}
                    <p class="empty">{manageScope === 'character' ? '이 캐릭터의 게시판이 없습니다.' : '저장된 게시판이 없습니다.'} 내보낸 HTML 파일이 있으면 가져오기로 되살릴 수 있습니다.</p>
                {/if}
                <ul class="board-list">
                    {#each managed as item (item.id)}
                        {@const labels = chatLabels(item)}
                        {@const here = !!chatKey && item.chatKeys.includes(chatKey)}
                        <li class:current={board?.id === item.id}>
                            <div class="board-row">
                                <button type="button" class="board-name" onclick={() => void previewBoard(item)} title="게시판 열기">{item.name}</button>
                                {#if here}<span class="tag">이 챗</span>{/if}
                                {#if item.forkedFrom}<span class="tag subtle"><GitBranchIcon size={11} /> {item.forkedFrom.boardName}</span>{/if}
                            </div>
                            <p class="board-meta tabular">{#if (item.workCount ?? 1) > 1}작품 {item.workCount}개, 지금 작품 {/if}연재 {item.episodeCount}화, 게시글 {item.postCount}, 구독자 {item.subscriberCount.toLocaleString()}, 댓글 독자 {item.readerCount}, {formatTime(item.updatedAt)}</p>
                            <p class="board-meta">
                                {#if labels.length > 0}
                                    연결: {labels.join(', ')}
                                {:else if item.chatKeys.length > 0}
                                    <span class="orphan">연결 끊김: 연결된 챗이 삭제되었습니다</span>
                                {:else}
                                    연결된 챗 없음
                                {/if}
                            </p>
                            <div class="board-actions">
                                {#if chatKey && !here}
                                    <ShButton variant="outline" size="xs" onclick={() => void connectBoard(item)}><LinkIcon size={12} /> 이 챗에 연결</ShButton>
                                    <ShButton variant="outline" size="xs" onclick={() => openNewWork(item)} data-reader-board-new-work-open><FilePlusIcon size={12} /> 이 챗에서 새 작품</ShButton>
                                {/if}
                                {#if here}
                                    <ShButton variant="ghost" size="xs" onclick={() => void disconnect(item)}><UnlinkIcon size={12} /> 연결 해제</ShButton>
                                {/if}
                                <ShButton variant="ghost" size="xs" onclick={() => void renameBoard(item)}><PencilIcon size={12} /> 이름</ShButton>
                                <ShButton variant="ghost" size="xs" onclick={() => void duplicate(item)}><CopyIcon size={12} /> 복제</ShButton>
                                <ShButton variant="ghost" size="xs" onclick={() => void exportBoard(item, 'html')} data-reader-board-export-html><FileCodeIcon size={12} /> HTML</ShButton>
                                <ShButton variant="ghost" size="xs" onclick={() => void exportBoard(item, 'md')}><FileTextIcon size={12} /> MD</ShButton>
                                <ShButton variant="ghost" size="xs" className="text-danger" onclick={() => void removeBoard(item)} data-reader-board-delete><TrashIcon size={12} /> 삭제</ShButton>
                            </div>
                        </li>
                    {/each}
                </ul>
                <p class="hint">HTML 파일은 브라우저로 바로 열어 볼 수 있고, 같은 파일을 다시 가져올 수도 있습니다. 챗을 지워도 게시판은 남으며, 지우는 것은 여기서만 합니다.</p>
            </section>
        {:else if !board}
            <section class="start" data-reader-board-start>
                {#if !currentCharacter || !chatKey}
                    <p class="empty">캐릭터 챗을 열면 그 챗에 독자 게시판을 붙일 수 있습니다.</p>
                {:else}
                    {#if matches.length > 0}
                        <div class="match">
                            <h3>이 챗과 이어지는 게시판이 있습니다</h3>
                            <p class="muted small">복제하거나 세이브에서 불러온 챗으로 보입니다. 연재했던 메시지가 이 챗에도 들어 있습니다.</p>
                            {#each matches.slice(0, 3) as item (item.id)}
                                <div class="match-row">
                                    <strong>{item.name}</strong>
                                    <span class="muted small tabular">게시글 {item.postCount}, 구독자 {item.subscriberCount.toLocaleString()}, 댓글 독자 {item.readerCount}</span>
                                    <div class="board-actions">
                                        <ShButton variant="primary" size="xs" onclick={() => void adoptMatch(item, 'fork')} data-reader-board-fork><GitBranchIcon size={12} /> 분기해서 이어받기</ShButton>
                                        <ShButton variant="outline" size="xs" onclick={() => void adoptMatch(item, 'share')}><LinkIcon size={12} /> 같은 게시판 함께 쓰기</ShButton>
                                        <ShButton variant="outline" size="xs" onclick={() => void adoptMatch(item, 'side')} data-reader-board-side><FilePlusIcon size={12} /> 외전으로 연재</ShButton>
                                    </div>
                                </div>
                            {/each}
                            <p class="hint">분기는 지금까지의 독자 기억을 복사해 따로 이어 갑니다. 이 챗에서 사라진 화는 다음 생성 때 내려간 화로 처리됩니다. 함께 쓰기는 두 챗이 한 게시판에 연재합니다. 외전으로 연재하면 같은 독자에게 본편과 따로 번호를 매긴 외전을 탭으로 나눠 보여 줍니다.</p>
                        </div>
                    {/if}
                    <form class="create" onsubmit={(event) => { event.preventDefault(); void createBoard() }}>
                        <h3>{matches.length > 0 ? '새 게시판으로 시작' : '이 챗에 독자 게시판 만들기'}</h3>
                        <p class="muted small">연재분을 올리면 가상의 독자들이 읽고 댓글을 답니다. 게시판은 채팅 프롬프트에 들어가지 않습니다.</p>
                        <label class="setting">
                            <span>이름</span>
                            <input class="field" bind:value={createName} maxlength="120" placeholder={defaultBoardName || `${currentCharacter.name} 독자 게시판`} data-reader-board-create-name />
                        </label>
                        <label class="setting">
                            <span>게시판 성격과 분위기</span>
                            <textarea class="field area" bind:value={createConcept} rows="3" maxlength="4000" placeholder="예: 셜로키언들의 비밀 게시판. 추리와 서술 트릭에 깐깐함."></textarea>
                        </label>
                        <div class="chips">
                            {#each CONCEPT_PRESETS as [label, concept] (label)}
                                <button type="button" class="chip" onclick={() => applyPreset({ concept, level: createLevel, harshness: createHarshness }, 'create')}>{label}</button>
                            {/each}
                            {#each index.conceptPresets as preset (preset.id)}
                                <button type="button" class="chip mine" title="{LEVEL_LABELS[preset.level]}, {HARSHNESS_LABELS[preset.harshness]}" onclick={() => applyPreset(preset, 'create')}>{preset.name}</button>
                            {/each}
                        </div>
                        <div class="form-actions">
                            <ShButton variant="primary" size="sm" type="submit" data-reader-board-create><CheckIcon size={14} /> 만들기</ShButton>
                        </div>
                    </form>
                    {#if otherBoards.length > 0}
                        <div class="match" data-reader-board-other-boards>
                            <h3>이전 게시판에서 새 작품 시작</h3>
                            <p class="muted small">같은 독자들에게 새 작품이나 다시 쓴 판을 보여 줍니다. 독자는 이전 작품과 비교하며 읽습니다.</p>
                            {#each otherBoards as item (item.id)}
                                <div class="match-row">
                                    <strong>{item.name}</strong>
                                    <span class="muted small tabular">연재 {item.episodeCount}화, 구독자 {item.subscriberCount.toLocaleString()}, 댓글 독자 {item.readerCount}, {formatTime(item.updatedAt)}</span>
                                    <div class="board-actions">
                                        <ShButton variant="outline" size="xs" onclick={() => openNewWork(item)}><FilePlusIcon size={12} /> 이 챗에서 새 작품 시작</ShButton>
                                    </div>
                                </div>
                            {/each}
                        </div>
                    {/if}
                    {#if index.boards.length > 0}
                        <p class="hint">다른 캐릭터의 게시판은 오른쪽 위 관리에서 연결하거나 새 작품을 시작할 수 있습니다.</p>
                    {/if}
                {/if}
            </section>
        {:else if view === 'board'}
            <section class="feed" data-reader-board-feed>
                <div class="feed-top" data-reader-board-feed-top>
                <div class="section-tabs segmented wide" role="tablist" aria-label="게시판 구역" data-reader-board-sections>
                    <button type="button" role="tab" aria-selected={section === 'serial'} class:active={section === 'serial'} onclick={() => { section = 'serial'; page = 1 }} data-reader-board-section="serial">
                        <NewspaperIcon size={13} /> 연재 <span class="count tabular">{sectionCounts.serial}</span>
                    </button>
                    <button type="button" role="tab" aria-selected={section === 'forum'} class:active={section === 'forum'} onclick={() => { section = 'forum'; page = 1 }} data-reader-board-section="forum">
                        <MessagesSquareIcon size={13} /> 토론 <span class="count tabular">{sectionCounts.forum}</span>
                    </button>
                </div>
                {#if linked && section === 'forum'}
                    <div class="compose forum-tools">
                        {#if openForm === 'topic'}
                            <form class="compose-form" onsubmit={(event) => { event.preventDefault(); openTopic() }} data-reader-board-topic-form>
                                <p class="compose-target"><HashIcon size={13} /> 독자들에게 이야기 거리 던지기</p>
                                <div class="segmented wide" role="radiogroup" aria-label="말머리">
                                    {#each READER_BOARD_TOPICS as item (item)}
                                        <button type="button" role="radio" aria-checked={topicKind === item} class:active={topicKind === item} onclick={() => topicKind = item}>{TOPIC_LABELS[item]}</button>
                                    {/each}
                                </div>
                                {#if topicKind === 'episode'}
                                    {#if lastEpisodeNo > 0}
                                        <div class="range" aria-label="토론할 화">
                                            <span>토론할 화</span>
                                            <input class="field num" type="number" min="1" max={lastEpisodeNo} bind:value={topicFrom} aria-label="시작 화" />
                                            <span>~</span>
                                            <input class="field num" type="number" min="1" max={lastEpisodeNo} bind:value={topicTo} aria-label="끝 화" />
                                            <span class="muted tabular">본편 {lastEpisodeNo}화까지 연재됨</span>
                                        </div>
                                    {:else}
                                        <p class="hint">아직 연재된 본편 화가 없어 화를 고를 수 없습니다. 주제를 적으면 그 주제로 이야기합니다.</p>
                                    {/if}
                                {/if}
                                <input class="field" bind:value={topicSubject} maxlength="120" placeholder={TOPIC_PLACEHOLDERS[topicKind]} aria-label="주제" data-reader-board-topic-subject />
                                <input class="field" bind:value={topicAuthor} maxlength="40" list="reader-board-handles" placeholder="글쓴이 (비우면 어울리는 독자가 씁니다)" aria-label="글쓴이" data-reader-board-topic-author />
                                <datalist id="reader-board-handles">
                                    {#each board.readers.filter((reader) => !reader.banned) as reader (reader.id)}<option value={reader.handle}></option>{/each}
                                </datalist>
                                <div class="form-actions">
                                    <ShButton variant="outline" size="sm" type="button" onclick={() => openForm = null}><XIcon size={14} /> 취소</ShButton>
                                    <ShButton variant="primary" size="sm" type="submit" disabled={!canOpenTopic} data-reader-board-topic-submit><SparklesIcon size={14} /> 독자 글 받기</ShButton>
                                </div>
                                <p class="hint">독자 한 명이 이 주제로 글을 쓰고 다른 독자들이 댓글로 토론합니다. 글쓴이는 명단에서 고르거나 새 이름을 적을 수 있고, 명단에 없는 이름은 지나가던 독자로 그대로 씁니다. 독자는 연재된 내용만 압니다. 모델 요청을 한 번 보냅니다.</p>
                            </form>
                        {:else if openForm === 'poll'}
                            <form class="compose-form" onsubmit={(event) => { event.preventDefault(); openPoll() }} data-reader-board-poll-form>
                                <p class="compose-target"><VoteIcon size={13} /> 인기투표 열기</p>
                                <input class="field" bind:value={pollTitle} maxlength="300" placeholder="투표 제목" aria-label="투표 제목" data-reader-board-poll-title />
                                <textarea class="field area" bind:value={pollOptionsText} rows="4" placeholder="후보를 한 줄에 하나씩 적습니다. 비워 두면 독자들이 연재된 인물 중에서 후보를 고릅니다." aria-label="후보" data-reader-board-poll-options></textarea>
                                {#if pollOptions.length === 1}<p class="hint">후보는 두 개 이상이어야 합니다.</p>{/if}
                                {#if pollOptions.length > POLL_OPTION_LIMIT}<p class="hint">후보는 {POLL_OPTION_LIMIT}개까지입니다.</p>{/if}
                                <div class="form-actions">
                                    <ShButton variant="outline" size="sm" type="button" onclick={() => openForm = null}><XIcon size={14} /> 취소</ShButton>
                                    <ShButton variant="primary" size="sm" type="submit" disabled={!canOpenPoll} data-reader-board-poll-submit><VoteIcon size={14} /> 투표 열기</ShButton>
                                </div>
                                <p class="hint">독자들이 표를 던지고 이유를 댓글로 남깁니다. 눈팅 독자의 표는 구독자 수에 맞춰 더해집니다. '투표와 댓글 더 받기'로 더 많은 독자가 투표하고, '투표 마감'을 누르면 연재란에 결과 발표 글이 올라갑니다.</p>
                            </form>
                        {:else}
                            <div class="forum-open">
                                <button type="button" class="compose-open" disabled={running} onclick={() => showOpenForm('topic')} data-reader-board-topic-open><HashIcon size={14} /> 주제 열기</button>
                                <button type="button" class="compose-open" disabled={running} onclick={() => showOpenForm('poll')} data-reader-board-poll-open><VoteIcon size={14} /> 인기투표 열기</button>
                            </div>
                        {/if}
                    </div>
                {/if}
                {#if section === 'forum'}
                    <div class="chips topic-filter" role="radiogroup" aria-label="말머리 거르기" data-reader-board-topic-filter>
                        {#each [['all', '전체'], ...READER_BOARD_TOPICS.map((item) => [item, TOPIC_LABELS[item]]), ['poll', '투표']] as [id, label] (id)}
                            <button type="button" role="radio" class="chip" class:active={forumFilter === id} aria-checked={forumFilter === id} onclick={() => { forumFilter = id as typeof forumFilter; page = 1 }}>{label}</button>
                        {/each}
                    </div>
                {/if}
                {#if linked && section === 'serial'}
                    <div class="compose" class:open={composeOpen && !replyTarget}>
                        {#if !composeOpen || replyTarget}
                            <button type="button" class="compose-open" onclick={() => { composeOpen = true; replyTarget = null }} data-reader-board-compose>
                                <PencilIcon size={14} /> {board.settings.authorName}(으)로 글쓰기
                            </button>
                        {:else}
                            {@render composer()}
                        {/if}
                    </div>
                {/if}
                {#if feedTabs.length > 0}
                    <div class="line-tabs" role="tablist" aria-label="연재 탭" data-reader-board-line-tabs>
                        {#each feedTabs as tab (tab.id)}
                            <button type="button" role="tab" aria-selected={feedTab === tab.id} class:active={feedTab === tab.id} onclick={() => { feedTab = tab.id; page = 1 }}>
                                {tab.name} <span class="count tabular">{tabEpisodeCount.get(tab.id) ?? 0}</span>
                            </button>
                        {/each}
                    </div>
                {/if}
                <form class="search" role="search" aria-label="게시물 검색" onsubmit={(event) => event.preventDefault()} data-reader-board-search>
                    <select class="field search-field" bind:value={searchField} onchange={() => page = 1} aria-label="검색 범위">
                        {#each SEARCH_FIELDS as item (item.id)}<option value={item.id}>{item.label}</option>{/each}
                    </select>
                    <span class="search-box">
                        <SearchIcon size={13} />
                        <input class="field" type="text" bind:value={searchQuery} oninput={() => page = 1} maxlength="100" placeholder={section === 'forum' ? '토론 글 검색' : '연재 글 검색'} aria-label="검색어" data-reader-board-search-input />
                        {#if searchQuery}<button type="button" class="search-clear" aria-label="검색어 지우기" title="검색어 지우기" onclick={() => { searchQuery = ''; page = 1 }}><XIcon size={13} /></button>{/if}
                    </span>
                </form>
                {#if posts.length > 0}
                    <div class="feed-head">
                        <p class="muted small">{searchTerm ? `검색 결과 ${posts.length}개` : '최신 글이 위에 있습니다.'}</p>
                        <button type="button" class="link-button" onclick={() => foldPage(!allFolded)} data-reader-board-fold-all>
                            <ChevronDownIcon size={12} class={allFolded ? 'turned' : ''} /> {allFolded ? '이 쪽 모두 펴기' : '이 쪽 모두 접기'}
                        </button>
                    </div>
                {/if}
                </div>
                {#if posts.length === 0 && searchTerm}
                    <p class="empty">'{searchQuery.trim()}'에 맞는 글이 없습니다. 검색 범위나 {section === 'forum' ? '말머리, ' : ''}{feedTabs.length > 0 ? '탭, ' : ''}구역을 바꿔 보세요.</p>
                {:else if posts.length === 0 && section === 'forum'}
                    <p class="empty">{forumFilter === 'all' ? "아직 토론 글이 없습니다. '주제 열기'로 독자들에게 이야기 거리를 던지거나 인기투표를 열어 보세요. 연재할 때 독자들이 직접 글을 쓰기도 합니다." : '이 말머리의 글이 아직 없습니다.'}</p>
                {:else if posts.length === 0 && feedTab !== 'all'}
                    <p class="empty">이 탭에는 아직 연재된 화가 없습니다. 챗의 연재 위치를 이 탭의 외전으로 바꾸고 연재하면 여기에 올라갑니다.</p>
                {:else if posts.length === 0}
                    <p class="empty">아직 글이 없습니다. 챗을 진행한 뒤 '연재하고 반응 받기'를 누르면 첫 화가 올라갑니다.</p>
                {/if}
                {#each pagePosts as post (post.no)}
                    {@const episode = post.episodeId ? episodeById.get(post.episodeId) : undefined}
                    {@const retracted = episode?.status === 'retracted'}
                    {@const pending = board.pendingAuthor.some((item) => item.postNo === post.no)}
                    {@const turns = episode ? episodeTurns(episode) : ''}
                    {@const isFolded = folded.has(post.no)}
                    <article class="post kind-{post.kind}" class:retracted class:folded={isFolded} data-reader-board-post={post.no}>
                        <header>
                            <button type="button" class="fold" aria-expanded={!isFolded} aria-label={isFolded ? '펴기' : '접기'} title={isFolded ? '펴기' : '접기'} onclick={() => toggleFold(post.no)} data-reader-board-fold>
                                <ChevronDownIcon size={14} />
                            </button>
                            {#if episode}<span class="ep-no tabular">{episodeLabel(episode, board)}</span>{/if}
                            {#if post.topic}<span class="tag topic">{TOPIC_LABELS[post.topic]}</span>{/if}
                            {#if post.kind === 'poll'}<span class="tag topic">투표</span>{/if}
                            <h3>{episode ? (episode.title || '부제 없음') : post.title}</h3>
                            {#if episode && board.works.length > 1 && episode.workId !== board.currentWorkId}<span class="tag subtle">{workLabel(workById.get(episode.workId) ?? { no: 0, title: '이전 작품' })}</span>{/if}
                            {#if feedTab === 'all' && board.tabs.length > 0 && postTabId(board, post) !== MAIN_TAB_ID}<span class="tag subtle">{tabName(board, postTabId(board, post))}</span>{/if}
                            {#if retracted}<span class="tag warn">내려감</span>{/if}
                            {#if episode?.editedAt}<span class="tag subtle">수정됨</span>{/if}
                            {#if pending}<span class="tag subtle">반응 대기</span>{/if}
                            {#if post.poll?.status === 'closed'}<span class="tag subtle">마감</span>{/if}
                        </header>
                        <p class="meta post-meta"><b class:author-name={post.kind === 'author' || post.kind === 'episode'}>{post.author}</b> <span class="tabular">{formatTime(post.createdAt)}</span>{#if turns} <span class="tabular">{turns}</span>{/if} <span class="tabular post-no">#{post.no}</span>{#if isFolded && post.comments.length > 0} <span class="tabular">댓글 {post.comments.length}</span>{/if}</p>
                        {#if !isFolded}
                        {#if post.body}<p class="post-body">{post.body}</p>{/if}
                        {#if post.poll}
                            {@const poll = post.poll}
                            {@const tally = pollTally(poll)}
                            {@const top = Math.max(0, ...tally.total)}
                            {#if poll.options.length === 0}
                                <p class="muted small">후보가 아직 없습니다. 독자 반응을 받으면 독자들이 후보를 고릅니다.</p>
                            {:else}
                                <ol class="poll" data-reader-board-poll>
                                    {#each poll.options as label, i (i)}
                                        {@const share = tally.voters ? tally.total[i] / tally.voters : 0}
                                        <li class:leading={top > 0 && tally.total[i] === top}>
                                            <span class="poll-label">{label}</span>
                                            <span class="poll-count tabular">{tally.total[i].toLocaleString()}표{tally.voters ? ` ${Math.round(share * 1000) / 10}%` : ''}</span>
                                            <span class="poll-bar" aria-hidden="true"><span style:width={`${share * 100}%`}></span></span>
                                        </li>
                                    {/each}
                                </ol>
                                <p class="muted small tabular">{poll.status === 'open' ? '진행 중' : '마감'}, {tally.voters.toLocaleString()}명 참여 (댓글 독자 {tally.named.reduce((sum, value) => sum + value, 0)}명)</p>
                            {/if}
                        {/if}
                        {#if post.comments.length > 0}
                            <p class="comments-head tabular">댓글 {post.comments.length}</p>
                            <ul class="comments">
                                {#each orderComments(post) as { comment, reply } (comment.no)}
                                    {@const ref = `${post.no}-${comment.no}`}
                                    {@const parent = comment.replyTo ? findComment(board, comment.replyTo) : undefined}
                                    {@const writer = comment.byAuthor ? undefined : board.readers.find((reader) => reader.handle === comment.author)}
                                    <li class:reply class:by-author={comment.byAuthor} class:banned={writer?.banned}>
                                        <p class="meta">
                                            <b>{comment.author}</b>
                                            {#if writer?.banned}<span class="tag warn">차단됨</span>{/if}
                                            {#if parent}<span class="reply-to"><ReplyIcon size={11} /> {parent.author}</span>{/if}
                                        </p>
                                        <p class="comment-text">{comment.text}</p>
                                        {#if linked && !comment.byAuthor}
                                            <div class="comment-actions">
                                                <button type="button" class="link-button" onclick={() => startReply(post, ref)}><ReplyIcon size={11} /> 답글</button>
                                                {#if writer && !writer.banned}
                                                    <button type="button" class="link-button danger" onclick={() => void banHandle(writer.handle)}><BanIcon size={11} /> 차단</button>
                                                {/if}
                                            </div>
                                        {/if}
                                        {#if composeOpen && replyTarget?.postNo === post.no && replyTarget.ref === ref}
                                            <div class="inline-compose">{@render composer()}</div>
                                        {/if}
                                    </li>
                                {/each}
                            </ul>
                        {/if}
                        {#if composeOpen && replyTarget?.postNo === post.no && !replyTarget.ref}
                            <div class="inline-compose">{@render composer()}</div>
                        {/if}
                        {#if linked}
                            <div class="post-actions">
                                <button type="button" class="link-button" onclick={() => startReply(post)}><ReplyIcon size={12} /> 댓글</button>
                                {#if pending}
                                    <button type="button" class="link-button accent" disabled={running} onclick={() => generatePost(post)} data-reader-board-post-run><SparklesIcon size={12} /> 이 글에 독자 반응 받기</button>
                                {:else}
                                    <button type="button" class="link-button" disabled={running} onclick={() => generatePost(post)} data-reader-board-post-more><SparklesIcon size={12} /> {post.poll?.status === 'open' ? '투표와 댓글 더 받기' : '댓글 더 받기'}</button>
                                {/if}
                                {#if post.poll?.status === 'open' && post.poll.options.length > 0}
                                    <button type="button" class="link-button accent" disabled={running} onclick={() => void finishPoll(post)} data-reader-board-poll-close><CheckIcon size={12} /> 투표 마감</button>
                                {/if}
                                {#if DELETABLE_KINDS.includes(post.kind)}
                                    <button type="button" class="link-button danger" disabled={running} onclick={() => void removeAuthorPost(post)} data-reader-board-delete-post><TrashIcon size={12} /> 지우기</button>
                                {/if}
                                {#if episode && canRetractEpisode(board, episode.id)}
                                    <button type="button" class="link-button" disabled={running} onclick={() => void retractLastEpisode(episode)} data-reader-board-retract-episode><RotateCcwIcon size={12} /> 이 화 내리기</button>
                                {/if}
                                {#if episode && canDeleteEpisode(board, episode.id)}
                                    <button type="button" class="link-button danger" disabled={running} onclick={() => void removeEpisode(post)} data-reader-board-delete-episode><TrashIcon size={12} /> 이 화 지우기</button>
                                {/if}
                            </div>
                        {/if}
                        {/if}
                    </article>
                {/each}
                {#if pageCount > 1}
                    <nav class="pager" aria-label="게시판 페이지">
                        <button type="button" class="icon-button small" aria-label="이전 페이지" disabled={page <= 1} onclick={() => page = Math.max(1, page - 1)}><ChevronLeftIcon size={14} /></button>
                        {#each pageNumbers as number (number)}
                            <button type="button" class="page-number tabular" class:active={number === Math.min(page, pageCount)} aria-current={number === Math.min(page, pageCount) ? 'page' : undefined} onclick={() => page = number}>{number}</button>
                        {/each}
                        <button type="button" class="icon-button small" aria-label="다음 페이지" disabled={page >= pageCount} onclick={() => page = Math.min(pageCount, page + 1)}><ChevronRightIcon size={14} /></button>
                        <span class="muted small tabular">{Math.min(page, pageCount)}/{pageCount}쪽</span>
                    </nav>
                {/if}
            </section>
        {:else if view === 'readers'}
            <section class="readers" data-reader-board-readers>
                <div class="manage-head">
                    <p class="muted small tabular">독자 {board.readers.length}명, 구독 {subscribers}명</p>
                    <span class="titlebar-spacer"></span>
                    <ShButton variant="ghost" size="sm" disabled={running} onclick={addBlankReader}><PlusIcon size={14} /> 직접 추가</ShButton>
                    <ShButton variant="outline" size="sm" disabled={running} onclick={() => void moreReaders()}>
                        {#if running && stage === 'roster'}<LoaderCircleIcon class="animate-spin" size={14} />{:else}<UserPlusIcon size={14} />{/if}
                        {board.readers.length === 0 ? '명단 만들기' : `${board.settings.rosterSize}명 더 부르기`}
                    </ShButton>
                </div>
                {#if board.readers.length === 0}
                    <p class="empty">독자가 아직 없습니다. 첫 생성 때 설정의 인원만큼 자동으로 만들어지고, 여기서 먼저 만들어 고쳐 둘 수도 있습니다.</p>
                {/if}
                {#each board.readers as reader (reader.id)}
                    <article class="reader" class:left={!reader.subscribed || reader.banned}>
                        {#if editingReader === reader.id}
                            <form class="reader-form" onsubmit={(event) => { event.preventDefault(); editingReader = null; void persist() }}>
                                <label class="setting"><span>닉네임</span><input class="field" bind:value={reader.handle} maxlength="40" /></label>
                                <label class="setting"><span>성격과 말투</span><textarea class="field area" rows="2" bind:value={reader.persona} maxlength="800"></textarea></label>
                                <label class="setting"><span>좋아하는 것</span><input class="field" bind:value={reader.taste} maxlength="600" /></label>
                                <label class="setting"><span>싫어해서 떠나게 만드는 것</span><input class="field" bind:value={reader.dealbreakers} maxlength="600" /></label>
                                <div class="setting-row">
                                    <label class="setting"><span>수준</span>
                                        <select class="field" bind:value={reader.level}>
                                            {#each LEVEL_LABELS as label, i (label)}<option value={i}>{label}</option>{/each}
                                        </select>
                                    </label>
                                    <label class="setting"><span>활동성</span>
                                        <input class="field" type="range" min="0.05" max="1" step="0.05" bind:value={reader.activity} />
                                    </label>
                                    <label class="setting check"><input type="checkbox" bind:checked={reader.subscribed} /><span>구독 중</span></label>
                                </div>
                                <div class="form-actions">
                                    <ShButton variant="primary" size="sm" type="submit"><CheckIcon size={14} /> 저장</ShButton>
                                </div>
                            </form>
                        {:else}
                            <header>
                                <h3>{reader.handle}</h3>
                                <span class="tag subtle">{LEVEL_LABELS[reader.level]}</span>
                                {#if reader.banned}<span class="tag warn">차단됨</span>{:else if !reader.subscribed}<span class="tag warn">구독 취소</span>{/if}
                                <span class="titlebar-spacer"></span>
                                {#if reader.banned}
                                    <button type="button" class="link-button" onclick={() => void unbanReader(reader)}>차단 해제</button>
                                {:else}
                                    <button type="button" class="icon-button small danger" aria-label="{reader.handle} 차단" title="차단" onclick={() => void banHandle(reader.handle)}><BanIcon size={13} /></button>
                                {/if}
                                <button type="button" class="icon-button small" aria-label="{reader.handle} 고치기" title="고치기" onclick={() => editingReader = reader.id}><PencilIcon size={13} /></button>
                                <button type="button" class="icon-button small danger" aria-label="{reader.handle} 빼기" title="명단에서 빼기" onclick={() => void removeReader(reader)}><TrashIcon size={13} /></button>
                            </header>
                            {#if reader.persona}<p>{reader.persona}</p>{/if}
                            <dl>
                                {#if reader.taste}<dt>좋아함</dt><dd>{reader.taste}</dd>{/if}
                                {#if reader.dealbreakers}<dt>싫어함</dt><dd>{reader.dealbreakers}</dd>{/if}
                                {#if reader.opinion}<dt>지금 생각</dt><dd>{reader.opinion}</dd>{/if}
                                {#each reader.pastOpinions.slice().reverse() as past (past.workId)}
                                    <dt>{workLabel(workById.get(past.workId) ?? { no: 0, title: '이전 작품' })}</dt><dd>{past.opinion}</dd>
                                {/each}
                            </dl>
                            {@const theories = reader.theories.filter((theory) => theory.workId === board.currentWorkId)}
                            {#if theories.length > 0}
                                <ul class="theories">
                                    {#each theories as theory (theory.id)}
                                        <li class="theory-{theory.status}">
                                            <span class="tag subtle">{theory.status === 'open' ? '추측' : theory.status === 'confirmed' ? '맞음' : '틀림'}</span>
                                            {theory.text}{theory.note ? ` (${theory.note})` : ''}
                                        </li>
                                    {/each}
                                </ul>
                            {/if}
                        {/if}
                    </article>
                {/each}
            </section>
        {:else if view === 'volume'}
            <section class="volume" data-reader-board-volume>
                {#if !chatReady}
                    <p class="empty">챗을 불러오는 중입니다.</p>
                {:else}
                    {#each volumes as { id, label, volume, episodes } (id)}
                        {@const unit = volume.language === 'ko' ? '자' : '단어'}
                        <div class="volume-card" data-reader-board-volume-scope={id}>
                            <h3>{label}</h3>
                            {#if volume.turns === 0}
                                <p class="empty">아직 세어 넣을 본문이 없습니다. 캐릭터 응답이 쌓이면 소설 분량으로 환산합니다.</p>
                            {:else}
                                <p class="volume-lead">웹소설 <b class="tabular">{amount(volume.episodes, '화')}</b>, e북 단행본 <b class="tabular">{amount(volume.ebooks, '권')}</b></p>
                                <dl class="volume-grid tabular">
                                    {#if volume.language === 'ko'}
                                        <div><dt>글자 수 (공백 포함)</dt><dd>{volume.count.withSpaces.toLocaleString()}자</dd></div>
                                        <div><dt>글자 수 (공백 제외)</dt><dd>{volume.count.withoutSpaces.toLocaleString()}자</dd></div>
                                        <div><dt>어절 수</dt><dd>{volume.count.words.toLocaleString()}개</dd></div>
                                        <div><dt>원고지 (200자)</dt><dd>{volume.manuscriptPages?.toLocaleString()}매</dd></div>
                                    {:else}
                                        <div><dt>단어 수</dt><dd>{volume.count.words.toLocaleString()}단어</dd></div>
                                        <div><dt>글자 수 (공백 포함)</dt><dd>{volume.count.withSpaces.toLocaleString()}자</dd></div>
                                    {/if}
                                    <div><dt>종이책 장편</dt><dd>{amount(volume.paperbacks, '권')}</dd></div>
                                    <div><dt>읽는 시간</dt><dd>약 {duration(volume.readingMinutes)}</dd></div>
                                    <div><dt>세어 넣은 턴</dt><dd>{volume.turns.toLocaleString()}턴, 턴당 평균 {volume.perTurn.toLocaleString()}{unit}</dd></div>
                                    {#if episodes}
                                        <div><dt>게시판 연재</dt><dd>{episodes}화, 화당 평균 {Math.round(volume.size / episodes).toLocaleString()}{unit}</dd></div>
                                    {/if}
                                </dl>
                            {/if}
                        </div>
                    {/each}
                    <p class="hint">캐릭터 응답의 본문만 셉니다. 사용자 메시지, OOC 응답, 숨긴 메시지, 그림, 표, 코드 블록, 상태창처럼 태그나 [TAG] 블록으로 감싼 부분은 빼고, 줄바꿈은 세지 않습니다. 태그 없이 본문에 섞여 쓰인 상태 줄은 걸러지지 않을 수 있습니다.</p>
                    <p class="hint flush">환산 기준(한국어): 웹소설 1화 {VOLUME_BASIS.ko.episode.toLocaleString()}자, e북 단행본 1권 {VOLUME_BASIS.ko.ebook.toLocaleString()}자(25화), 종이책 장편 1권 {VOLUME_BASIS.ko.paperback.toLocaleString()}자(원고지 1,000매), 분당 {VOLUME_BASIS.ko.perMinute}자 읽기. 모두 공백 포함 글자 수의 흔한 평균입니다. 영어 챗은 단어로 세며 1화 {VOLUME_BASIS.en.episode.toLocaleString()}단어, e북 {VOLUME_BASIS.en.ebook.toLocaleString()}단어, 장편 {VOLUME_BASIS.en.paperback.toLocaleString()}단어, 분당 {VOLUME_BASIS.en.perMinute}단어로 환산합니다.</p>
                {/if}
            </section>
        {:else if view === 'metrics'}
            <section class="metrics" data-reader-board-metrics>
                {#if board.metrics.length === 0}
                    <p class="empty">연재분이 올라가면 독자들이 매긴 점수가 화별로 쌓입니다. 감상 댓글보다 이탈과 점수 흐름이 더 객관적인 신호입니다.</p>
                {:else}
                    {#if work && pastWork}
                        {@const opening = workScore(board, work.id)}
                        {@const pastOpening = workScore(board, pastWork.id, Math.max(1, opening.episodes))}
                        {@const pastWhole = workScore(board, pastWork.id)}
                        <div class="compare" data-reader-board-compare>
                            <h3>이전 작품과 비교</h3>
                            <table>
                                <thead>
                                    <tr><th scope="col"></th><th scope="col">재미</th><th scope="col">몰입</th><th scope="col">개연성</th><th scope="col">다음 화</th></tr>
                                </thead>
                                <tbody>
                                    {#each [
                                        { label: `지금 작품 ${opening.episodes}화`, row: opening, against: null },
                                        { label: `${workLabel(pastWork)} 첫 ${pastOpening.episodes}화`, row: pastOpening, against: opening },
                                        { label: `${workLabel(pastWork)} 전체 ${pastWhole.episodes}화`, row: pastWhole, against: opening },
                                    ].filter((item, i) => i < 2 || pastWhole.episodes > pastOpening.episodes) as { label, row, against } (label)}
                                        {@const values = [row.fun, row.immersion, row.plausibility, row.nextIntent]}
                                        {@const mine = against ? [against.fun, against.immersion, against.plausibility, against.nextIntent] : null}
                                        <tr class:current-row={!against}>
                                            <th scope="row">{label}</th>
                                            {#each values as value, i (i)}
                                                <td class="tabular">
                                                    {row.episodes > 0 ? value.toFixed(1) : '-'}
                                                    {#if mine && row.episodes > 0 && opening.episodes > 0 && mine[i] !== value}
                                                        <span class="delta" class:up={mine[i] > value} class:down={mine[i] < value} title="지금 작품과의 차이">{mine[i] > value ? '+' : ''}{(mine[i] - value).toFixed(1)}</span>
                                                    {/if}
                                                </td>
                                            {/each}
                                        </tr>
                                    {/each}
                                </tbody>
                            </table>
                            <p class="hint">작은 숫자는 지금 작품이 그 줄보다 얼마나 높은지입니다. 같은 화수끼리 비교하려면 첫 n화 줄을 보세요.</p>
                        </div>
                    {/if}
                    <table>
                        <thead>
                            <tr><th scope="col">화</th><th scope="col">재미</th><th scope="col">몰입</th><th scope="col">개연성</th><th scope="col">다음 화</th><th scope="col">조회</th><th scope="col">구독자</th></tr>
                        </thead>
                        {#each [...board.works].reverse() as group (group.id)}
                            {@const rows = board.metrics.filter((metric) => metric.workId === group.id)}
                            {#if rows.length > 0}
                                <tbody>
                                    {#if board.works.length > 1}
                                        <tr class="work-row"><th scope="rowgroup" colspan="7">{workLabel(group)}{group.kind === 'reboot' ? ' (다시 쓰기)' : ''}{group.status === 'ended' ? ', 연재 종료' : ', 연재 중'}</th></tr>
                                    {/if}
                                    {#each rows as metric (metric.episodeId)}
                                        {@const episode = episodeById.get(metric.episodeId)}
                                        <tr class:retracted={episode?.status === 'retracted'}>
                                            <th scope="row">{episode ? `${findSeries(board, episode.seriesId)?.title ? `${findSeries(board, episode.seriesId)!.title} ` : ''}${episode.no}화${episode.revision ? '′'.repeat(Math.min(3, episode.revision)) : ''}` : `#${metric.postNo}`}</th>
                                            {#each [metric.fun, metric.immersion, metric.plausibility, metric.nextIntent] as value, i (i)}
                                                <td><span class="cell"><span class="tabular">{value.toFixed(1)}</span><span class="meter" aria-hidden="true"><span style:width={bar(value)}></span></span></span></td>
                                            {/each}
                                            <td class="tabular">{metric.views ? metric.views.toLocaleString() : '-'}</td>
                                            <td class="tabular" title={[metric.dropped.length ? `떠난 댓글 독자: ${metric.dropped.join(', ')}` : '', metric.joined.length ? `들어온 댓글 독자: ${metric.joined.join(', ')}` : ''].filter(Boolean).join('\n') || undefined}>
                                                {(metric.audienceSubscribers + metric.subscribers).toLocaleString()}
                                                {#if metric.gained + metric.joined.length > 0}<span class="delta up">+{metric.gained + metric.joined.length}</span>{/if}
                                                {#if metric.lost + metric.dropped.length > 0}<span class="delta down">-{metric.lost + metric.dropped.length}</span>{/if}
                                            </td>
                                        </tr>
                                    {/each}
                                </tbody>
                            {/if}
                        {/each}
                    </table>
                    <p class="hint">점수는 그 화를 읽은 독자들의 평균(0~10)입니다. 줄이 그어진 화는 내려간 화입니다. 조회와 구독자는 댓글을 달지 않고 읽기만 하는 독자까지 센 숫자로, 점수가 높을수록 새 독자가 늘고 다음 화 의향이 낮으면 구독을 끊습니다. 구독자 칸에 마우스를 올리면 떠나거나 들어온 댓글 독자가 보입니다.</p>
                {/if}
            </section>
        {:else if view === 'settings'}
            <section class="settings" data-reader-board-settings>
                {#if work}
                    <label class="setting">
                        <span>지금 작품 제목{board.works.length > 1 ? ` (${board.works.length}번째 작품)` : ''}</span>
                        <input class="field" maxlength="120" value={work.title} placeholder="비워 두면 캐릭터 이름을 작품 이름으로 씁니다"
                            onchange={(event) => { if (!board || !work) return; work.title = event.currentTarget.value.trim().slice(0, 120); void persist() }} />
                    </label>
                {/if}
                <label class="setting">
                    <span>게시판 성격과 분위기</span>
                    <textarea class="field area" rows="4" maxlength="4000" bind:value={board.settings.concept} onchange={() => void persist()} placeholder="예: 성인용 소설 게시판. 야한 것에 거부감이 없음." data-reader-board-concept></textarea>
                </label>
                <div class="chips">
                    {#each CONCEPT_PRESETS as [label, concept] (label)}
                        <button type="button" class="chip" onclick={() => { if (board) { board.settings.concept = concept; void persist() } }}>{label}</button>
                    {/each}
                    {#each index.conceptPresets as preset (preset.id)}
                        <span class="chip-group">
                            <button type="button" class="chip mine" title="{LEVEL_LABELS[preset.level]}, {HARSHNESS_LABELS[preset.harshness]}" onclick={() => applyPreset(preset, 'board')}>{preset.name}</button>
                            <button type="button" class="chip-remove" aria-label="{preset.name} 프리셋 지우기" title="프리셋 지우기" onclick={() => void removePreset(preset)}><XIcon size={11} /></button>
                        </span>
                    {/each}
                    <button type="button" class="chip add" onclick={() => void savePreset()} data-reader-board-save-preset><PlusIcon size={12} /> 지금 설정을 프리셋으로</button>
                </div>
                <p class="hint flush">프리셋에는 성격과 분위기, 독자 수준, 냉정함이 함께 저장됩니다.</p>
                <div class="setting">
                    <span>독자 수준</span>
                    <div class="segmented wide" role="radiogroup" aria-label="독자 수준">
                        {#each LEVEL_LABELS as label, i (label)}
                            <button type="button" role="radio" aria-checked={board.settings.level === i} class:active={board.settings.level === i} onclick={() => { if (board) { board.settings.level = i; void persist() } }}>{label}</button>
                        {/each}
                    </div>
                </div>
                <div class="setting">
                    <span>냉정함</span>
                    <div class="segmented wide" role="radiogroup" aria-label="냉정함">
                        {#each HARSHNESS_LABELS as label, i (label)}
                            <button type="button" role="radio" aria-checked={board.settings.harshness === i} class:active={board.settings.harshness === i} onclick={() => { if (board) { board.settings.harshness = i; void persist() } }}>{label}</button>
                        {/each}
                    </div>
                </div>
                <div class="setting-row">
                    <label class="setting">
                        <span>한 번에 활동할 독자</span>
                        <input class="field num" type="number" min="1" max="15" value={board.settings.readersPerRun}
                            onchange={(event) => { if (!board) return; board.settings.readersPerRun = clampInt(event.currentTarget.value, 1, 15, 5); event.currentTarget.value = String(board.settings.readersPerRun); void persist() }} />
                    </label>
                    <label class="setting">
                        <span>명단을 만들 때 인원</span>
                        <input class="field num" type="number" min="3" max="40" value={board.settings.rosterSize}
                            onchange={(event) => { if (!board) return; board.settings.rosterSize = clampInt(event.currentTarget.value, 3, 40, 12); event.currentTarget.value = String(board.settings.rosterSize); void persist() }} />
                    </label>
                    <label class="setting">
                        <span>작가 닉네임</span>
                        <input class="field" maxlength="40" value={board.settings.authorName}
                            onchange={(event) => { if (!board) return; board.settings.authorName = event.currentTarget.value.trim() || '작가'; event.currentTarget.value = board.settings.authorName; void persist() }} />
                    </label>
                </div>
                <label class="setting check">
                    <input type="checkbox" bind:checked={board.settings.allowNewcomers} onchange={() => void persist()} />
                    <span>화제가 되면 새 독자가 들어올 수 있음</span>
                </label>
                <div class="setting">
                    <span>모델 (모든 게시판 공통)</span>
                    <div class="segmented" role="radiogroup" aria-label="모델">
                        <button type="button" role="radio" aria-checked={index.model === 'model'} class:active={index.model === 'model'} disabled={running} onclick={() => void setModel('model')}>메인</button>
                        <button type="button" role="radio" aria-checked={index.model === 'otherAx'} class:active={index.model === 'otherAx'} disabled={running} onclick={() => void setModel('otherAx')}>보조</button>
                    </div>
                </div>
                <label class="setting check">
                    <input type="checkbox" bind:checked={board.settings.useWiki} onchange={() => void persist()} data-reader-board-use-wiki />
                    <span>바드위키 참고: 이미 연재한 턴까지의 사건 기록과 아크 플롯을 독자의 기억 보조로 넣기</span>
                </label>
                <div class="setting">
                    <span>되돌리기 단계: 최근 생성을 몇 번까지 거슬러 되돌릴지</span>
                    <div class="segmented" role="radiogroup" aria-label="되돌리기 단계" data-reader-board-undo-depth>
                        {#each Array.from({ length: UNDO_DEPTH_MAX }, (_, i) => i + 1) as depth (depth)}
                            <button type="button" role="radio" aria-checked={board.settings.undoDepth === depth} class:active={board.settings.undoDepth === depth} disabled={running} onclick={() => void setUndoDepth(depth)}>{depth}</button>
                        {/each}
                    </div>
                </div>
                <div class="setting">
                    <span>보기 (모든 게시판 공통)</span>
                    <div class="setting-row">
                        <div class="segmented" role="radiogroup" aria-label="게시판 스타일">
                            {#each READER_BOARD_STYLES as item (item.id)}
                                <button type="button" role="radio" aria-checked={index.appearance.style === item.id} class:active={index.appearance.style === item.id} onclick={() => void setAppearance({ style: item.id })}>{item.label}</button>
                            {/each}
                        </div>
                        <div class="segmented" role="radiogroup" aria-label="글자 크기">
                            {#each [[0.9, '작게'], [1, '보통'], [1.15, '크게'], [1.3, '아주 크게']] as [value, label] (value)}
                                <button type="button" role="radio" aria-checked={index.appearance.scale === value} class:active={index.appearance.scale === value} onclick={() => void setAppearance({ scale: Number(value) })}>{label}</button>
                            {/each}
                        </div>
                    </div>
                </div>
                <div class="setting">
                    <span>시스템 프롬프트 (모든 게시판 공통)</span>
                    <label class="setting check">
                        <input type="checkbox" checked={index.systemPromptEnabled} disabled={running} onchange={(event) => void saveSystemPrompt(event.currentTarget.checked)} data-reader-board-system-toggle />
                        <span>요청 맨 앞에 넣기</span>
                    </label>
                    <textarea class="field area" rows="4" maxlength="40000" bind:value={systemPromptDraft} onchange={() => void saveSystemPrompt()} disabled={running}
                        placeholder="모델이 성인 내용이나 폭력 묘사를 거절할 때 쓰는 지시문 등. 켜 두면 독자 명단과 반응 요청마다 별도 시스템 메시지로 맨 앞에 붙습니다." data-reader-board-system-prompt></textarea>
                </div>
                <p class="hint">독자는 작가가 사용자라는 사실을 모르고, 연재된 본문과 게시판만 봅니다. 아첨을 줄이려면 냉정함을 높이고, 롤플레이와 다른 모델(보조)을 쓰는 것도 도움이 됩니다.</p>
                <div class="settings-actions">
                    <ShButton variant="outline" size="sm" onclick={() => board && void exportBoard(board, 'html')}><FileCodeIcon size={14} /> HTML로 저장</ShButton>
                </div>
            </section>
        {/if}
    </div>
</aside>

<style>
    .reader-board-dock {
        --rb-line: color-mix(in srgb, var(--risu-theme-primary) 22%, var(--risu-theme-darkborderc));
        --rb-surface: color-mix(in srgb, var(--risu-theme-darkbg) 91%, var(--color-bgcolor));
        --rb-field: color-mix(in srgb, var(--risu-theme-darkbg) 82%, var(--color-bgcolor));
        position: relative;
        z-index: 30;
        display: flex;
        flex: 0 0 auto;
        flex-direction: column;
        min-width: min(19rem, 100%);
        max-width: 75%;
        height: 100%;
        min-height: 0;
        overflow: hidden;
        border-left: 1px solid color-mix(in srgb, var(--risu-theme-primary) 28%, var(--risu-theme-darkborderc));
        color: var(--risu-theme-textcolor);
        background: var(--risu-theme-darkbg);
        box-shadow: var(--risu-shadow-overlay, -.8rem 0 2.4rem color-mix(in srgb, var(--color-shadow) 18%, transparent));
        animation: dock-enter .18s ease-out;
        container-type: inline-size;
    }
    .reader-board-dock.closed { display: none; }
    .reader-board-dock.collapsed { width: 2.75rem; min-width: 2.75rem; max-width: 2.75rem; }
    .reader-board-dock.collapsed > :not(.rail) { display: none; }
    .rail { display: none; }
    .collapsed .rail {
        display: flex;
        flex: 1 1 auto;
        flex-direction: column;
        align-items: center;
        gap: .75rem;
        width: 100%;
        padding: .7rem 0;
        border: 0;
        color: var(--risu-theme-textcolor2);
        background: var(--rb-surface);
        cursor: pointer;
    }
    .collapsed .rail:hover, .collapsed .rail:focus-visible { color: var(--risu-theme-primary); outline: 0; }
    .rail-title { color: var(--risu-theme-textcolor); font-size: .78rem; font-weight: 700; letter-spacing: .06em; writing-mode: vertical-rl; }
    @keyframes dock-enter { from { opacity: 0; transform: translateX(.75rem); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { .reader-board-dock { animation: none; } }
    .dock-resizer {
        position: absolute; z-index: 5; inset: 0 auto 0 -.3rem; width: .6rem; padding: 0; border: 0;
        background: transparent; cursor: col-resize; touch-action: none;
    }
    .dock-resizer::after {
        content: ''; position: absolute; inset: 0 auto 0 .27rem; width: 3px; background: transparent;
        transform: scaleX(.34); transition: transform .15s ease, background .15s ease;
    }
    .dock-resizer:hover::after, .dock-resizer:focus-visible::after { transform: none; background: var(--risu-theme-primary); }

    .dock-header {
        display: grid;
        gap: .5rem;
        padding: .45rem .6rem .6rem .7rem;
        border-bottom: 1px solid var(--risu-theme-darkborderc);
        background: var(--rb-surface);
    }
    .dock-titlebar { display: flex; align-items: center; gap: .55rem; min-width: 0; }
    .title-stack { display: grid; min-width: 0; gap: .1rem; }
    .title-stack strong { overflow: hidden; font-size: .84rem; font-weight: 700; letter-spacing: -.02em; text-overflow: ellipsis; white-space: nowrap; }
    .title-stack small { display: flex; flex-wrap: wrap; align-items: center; gap: .1rem .5rem; color: var(--risu-theme-textcolor2); font-size: .66rem; font-variant-numeric: tabular-nums; }
    .fork-tag { display: inline-flex; align-items: center; gap: .2rem; }
    .titlebar-spacer { flex: 1 1 auto; }
    .dock-mark {
        display: grid; flex: 0 0 auto; width: 1.8rem; height: 1.8rem; place-items: center;
        border: 1px solid color-mix(in srgb, var(--risu-theme-primary) 38%, var(--risu-theme-darkborderc));
        border-radius: calc(var(--risu-radius-lg) * 0.8); color: var(--risu-theme-primary);
        background: color-mix(in srgb, var(--risu-theme-primary) 9%, transparent);
    }
    .icon-button {
        display: grid; flex: 0 0 auto; width: 2rem; height: 2rem; place-items: center;
        border: 1px solid transparent; border-radius: calc(var(--risu-radius-sm) * 1.4); color: var(--risu-theme-textcolor2);
        background: transparent; cursor: pointer;
    }
    .icon-button.small { width: 1.7rem; height: 1.7rem; }
    .icon-button:hover:not(:disabled), .icon-button:focus-visible, .icon-button.active {
        border-color: var(--rb-line); color: var(--risu-theme-textcolor);
        background: color-mix(in srgb, var(--risu-theme-primary) 8%, transparent); outline: 0;
    }
    .icon-button.active { color: var(--risu-theme-primary); }
    .icon-button.danger:hover:not(:disabled), .icon-button.danger:focus-visible { color: var(--risu-theme-draculared); }

    .tabs { display: flex; gap: .15rem; margin: 0 -.1rem; overflow-x: auto; scrollbar-width: none; }
    .tabs button {
        display: inline-flex; flex: 0 0 auto; align-items: center; gap: .3rem; height: 1.9rem; padding: 0 .6rem;
        border: 0; border-radius: calc(var(--risu-radius-sm) * 1.4); color: var(--risu-theme-textcolor2); background: transparent;
        font-size: .74rem; font-weight: 600; cursor: pointer;
    }
    .tabs button:hover { color: var(--risu-theme-textcolor); }
    .tabs button.active { color: var(--risu-theme-primary); background: color-mix(in srgb, var(--risu-theme-primary) 12%, transparent); }
    .tabs button:focus-visible { outline: 2px solid var(--risu-theme-primary); outline-offset: -2px; }

    .banner {
        display: flex; flex-wrap: wrap; align-items: center; gap: .4rem .5rem; padding: .45rem .55rem;
        border: 1px solid var(--risu-theme-darkborderc); border-radius: calc(var(--risu-radius-lg) * 0.8);
        color: var(--risu-theme-textcolor); background: var(--rb-field); font-size: .72rem; line-height: 1.45;
    }
    .banner span { flex: 1 1 12rem; }
    .banner.warn {
        border-color: color-mix(in srgb, var(--risu-theme-draculared) 45%, var(--risu-theme-darkborderc));
        background: color-mix(in srgb, var(--risu-theme-draculared) 8%, var(--risu-theme-darkbg));
    }
    .banner.edit-banner { flex-direction: column; align-items: stretch; gap: .4rem; }
    .banner-head { display: flex; align-items: flex-start; gap: .4rem; }
    .banner-head :global(svg) { flex: 0 0 auto; margin-top: .18rem; color: var(--risu-theme-primary); }
    .banner-edit-controls { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem .55rem; }
    .banner-note { flex: 1 1 13rem; min-width: 0; font-size: .72rem; }
    .banner-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem .65rem; margin-left: auto; }
    .publish-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .45rem .6rem; }
    .target-row { display: flex; flex: 1 1 100%; flex-wrap: wrap; align-items: center; gap: .3rem .45rem; min-width: 0; font-size: .72rem; }
    .target-label { color: var(--risu-theme-textcolor2); font-weight: 600; }
    .target-name { min-width: 0; overflow-wrap: anywhere; color: var(--risu-theme-textcolor); font-weight: 700; }
    .target-form {
        display: grid; flex: 1 1 100%; gap: .55rem; padding: .6rem; border: 1px solid var(--rb-line);
        border-radius: calc(var(--risu-radius-lg) * 0.8); background: var(--rb-field);
    }
    .target-options { display: grid; gap: .35rem; }
    .target-options .disabled { opacity: .55; }
    .line-tabs { display: flex; gap: .2rem; margin: 0 0 .1rem; overflow-x: auto; scrollbar-width: none; border-bottom: 1px solid var(--rb-line); }
    .line-tabs button {
        display: inline-flex; flex: 0 0 auto; align-items: center; gap: .3rem; padding: .35rem .55rem; margin-bottom: -1px;
        border: 0; border-bottom: 2px solid transparent; color: var(--risu-theme-textcolor2); background: transparent;
        font-size: .74rem; font-weight: 600; cursor: pointer;
    }
    .line-tabs button:hover { color: var(--risu-theme-textcolor); }
    .line-tabs button.active { color: var(--risu-theme-primary); border-bottom-color: var(--risu-theme-primary); }
    .line-tabs button:focus-visible { outline: 2px solid var(--risu-theme-primary); outline-offset: -2px; }
    .line-tabs .count { color: var(--risu-theme-textcolor2); font-size: .66rem; font-weight: 500; }
    .range { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem; font-size: .72rem; color: var(--risu-theme-textcolor2); }
    .range > span:first-child { font-weight: 600; }
    .publish-actions { display: flex; align-items: center; gap: .4rem; margin-left: auto; }
    .stage { display: inline-flex; align-items: center; gap: .35rem; color: var(--risu-theme-textcolor2); font-size: .72rem; }
    .notice { margin: 0; color: var(--risu-theme-textcolor2); font-size: .72rem; line-height: 1.45; }

    .field {
        min-width: 0; height: 2rem; box-sizing: border-box; padding: 0 .55rem;
        border: 1px solid var(--risu-theme-darkborderc); border-radius: calc(var(--risu-radius-sm) * 1.4);
        color: var(--risu-theme-textcolor); background: var(--rb-field); font-size: .78rem;
    }
    .field.num { width: 4rem; font-variant-numeric: tabular-nums; }
    .field.area { height: auto; padding: .45rem .55rem; line-height: 1.5; resize: vertical; }
    .field[type='range'] { padding: 0; accent-color: var(--risu-theme-primary); }
    .field:focus-visible { border-color: var(--risu-theme-primary); outline: 0; box-shadow: 0 0 0 2px color-mix(in srgb, var(--risu-theme-primary) 22%, transparent); }
    .field:disabled { opacity: .55; }
    .field::placeholder { color: color-mix(in srgb, var(--risu-theme-textcolor2) 80%, transparent); }

    .body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: .7rem .7rem 1.2rem; scrollbar-width: thin; scrollbar-color: var(--risu-theme-darkborderc) transparent; }
    .state { display: flex; align-items: center; gap: .5rem; color: var(--risu-theme-textcolor2); font-size: .8rem; }
    .state.failure { flex-direction: column; align-items: flex-start; }
    .empty { margin: .6rem 0; color: var(--risu-theme-textcolor2); font-size: .78rem; line-height: 1.6; }
    .hint { margin: .7rem 0 0; color: var(--risu-theme-textcolor2); font-size: .68rem; line-height: 1.55; }
    .muted { color: var(--risu-theme-textcolor2); }
    .small { margin: 0; font-size: .72rem; line-height: 1.5; }
    .tabular { font-variant-numeric: tabular-nums; }
    .link-button {
        display: inline-flex; align-items: center; gap: .2rem; padding: 0; border: 0;
        color: var(--risu-theme-textcolor2); background: transparent; font-size: .68rem; cursor: pointer;
    }
    .link-button:hover, .link-button:focus-visible { color: var(--risu-theme-primary); outline: 0; }
    .link-button.danger:hover { color: var(--risu-theme-draculared); }
    .tag {
        display: inline-flex; flex: 0 0 auto; align-items: center; gap: .2rem; padding: .05rem .4rem;
        border-radius: 999px; color: var(--risu-theme-primary);
        background: color-mix(in srgb, var(--risu-theme-primary) 13%, transparent); font-size: .62rem; font-weight: 700;
    }
    .tag.subtle { color: var(--risu-theme-textcolor2); background: color-mix(in srgb, var(--risu-theme-textcolor2) 12%, transparent); }
    .tag.warn { color: var(--risu-theme-draculared); background: color-mix(in srgb, var(--risu-theme-draculared) 13%, transparent); }

    .setting { display: grid; gap: .22rem; min-width: 0; }
    .setting > span:first-child { color: var(--risu-theme-textcolor2); font-size: .68rem; font-weight: 600; }
    .setting .field { width: 100%; }
    .setting .field.num { width: 4.5rem; }
    .setting.check { display: flex; align-items: center; gap: .45rem; cursor: pointer; }
    .setting.check input { width: 1rem; height: 1rem; margin: 0; accent-color: var(--risu-theme-primary); }
    .setting.check span { color: var(--risu-theme-textcolor); font-size: .74rem; font-weight: 500; }
    .setting-row { display: flex; flex-wrap: wrap; align-items: end; gap: .55rem .8rem; }
    .setting-row .setting { flex: 1 1 7rem; }
    .form-actions { display: flex; justify-content: flex-end; gap: .4rem; }
    .chips { display: flex; flex-wrap: wrap; gap: .3rem; }
    .chip {
        height: 1.65rem; padding: 0 .6rem; border: 1px solid var(--risu-theme-darkborderc); border-radius: 999px;
        color: var(--risu-theme-textcolor2); background: transparent; font-size: .7rem; cursor: pointer;
    }
    .chip:hover, .chip:focus-visible { border-color: var(--risu-theme-primary); color: var(--risu-theme-primary); outline: 0; }
    .chip { display: inline-flex; align-items: center; gap: .25rem; }
    .chip.mine { border-color: var(--rb-line); color: var(--risu-theme-textcolor); }
    .chip.add { border-style: dashed; }
    .chip-group { display: inline-flex; align-items: center; }
    .chip-group .chip { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .chip-remove {
        display: grid; height: 1.65rem; padding: 0 .35rem; place-items: center; border: 1px solid var(--rb-line); border-left: 0;
        border-radius: 0 999px 999px 0; color: var(--risu-theme-textcolor2); background: transparent; cursor: pointer;
    }
    .chip-remove:hover, .chip-remove:focus-visible { color: var(--risu-theme-draculared); outline: 0; }
    .hint.flush { margin-top: -.4rem; }
    .segmented {
        display: inline-flex; justify-self: start; max-width: 100%; min-height: 2rem; box-sizing: border-box; padding: .15rem;
        border: 1px solid var(--risu-theme-darkborderc); border-radius: calc(var(--risu-radius-lg) * 0.8); background: var(--rb-field);
    }
    .segmented.wide { display: flex; flex-wrap: wrap; justify-self: stretch; }
    .segmented button {
        flex: 1 0 auto; padding: .3rem .6rem; border: 0; border-radius: calc(var(--risu-radius-sm) * 1.12); color: var(--risu-theme-textcolor2);
        background: transparent; font-size: .72rem; font-weight: 600; cursor: pointer;
    }
    .segmented button.active { color: var(--risu-theme-primary); background: color-mix(in srgb, var(--risu-theme-primary) 14%, transparent); }
    .segmented button:focus-visible { outline: 2px solid var(--risu-theme-primary); outline-offset: -2px; }
    .segmented button:disabled { cursor: not-allowed; opacity: .55; }

    .start, .settings, .manage, .readers { display: grid; gap: .75rem; }
    .start h3, .match h3 { margin: 0; font-size: .86rem; font-weight: 700; letter-spacing: -.01em; }
    .create, .match { display: grid; gap: .55rem; }
    .match { padding: .7rem; border: 1px solid var(--rb-line); border-radius: var(--risu-radius-lg); background: color-mix(in srgb, var(--risu-theme-primary) 5%, var(--risu-theme-darkbg)); }
    .match-row { display: grid; gap: .3rem; padding-top: .45rem; border-top: 1px solid var(--risu-theme-darkborderc); }
    .match-row strong { font-size: .8rem; }

    .feed { display: grid; gap: .55rem; }
    /* Board controls stay put while the posts scroll under them. */
    .feed-top {
        position: sticky; top: -.7rem; z-index: 2; display: grid; gap: .55rem;
        max-height: 70vh; margin: -.7rem -.7rem 0; padding: .7rem .7rem .5rem; overflow-y: auto;
        border-bottom: 1px solid var(--risu-theme-darkborderc); background: var(--risu-theme-darkbg);
        scrollbar-width: thin;
    }
    .search { display: flex; align-items: center; gap: .35rem; }
    .search .search-field { flex: 0 0 auto; width: auto; padding-right: 1.4rem; }
    .search-box { position: relative; display: flex; flex: 1 1 auto; align-items: center; min-width: 0; color: var(--risu-theme-textcolor2); }
    .search-box > :global(svg) { position: absolute; left: .5rem; pointer-events: none; }
    .search-box .field { width: 100%; padding-left: 1.6rem; padding-right: 1.8rem; }
    .search-clear {
        position: absolute; right: .25rem; display: grid; place-items: center; width: 1.5rem; height: 1.5rem;
        border: 0; border-radius: 999px; color: var(--risu-theme-textcolor2); background: transparent; cursor: pointer;
    }
    .search-clear:hover, .search-clear:focus-visible { color: var(--risu-theme-textcolor); background: color-mix(in srgb, var(--risu-theme-textcolor2) 15%, transparent); outline: 0; }
    .compose .compose-open {
        display: flex; align-items: center; gap: .4rem; width: 100%; height: 2.3rem; padding: 0 .7rem;
        border: 1px dashed var(--risu-theme-darkborderc); border-radius: calc(var(--risu-radius-lg) * 0.9);
        color: var(--risu-theme-textcolor2); background: transparent; font-size: .76rem; cursor: pointer;
    }
    .compose .compose-open:hover, .compose .compose-open:focus-visible { border-color: var(--risu-theme-primary); color: var(--risu-theme-primary); outline: 0; }
    .compose-target { display: flex; align-items: center; gap: .3rem; margin: 0; color: var(--risu-theme-primary); font-size: .72rem; font-weight: 600; }
    .compose .compose-open:disabled { cursor: not-allowed; opacity: .55; }
    .forum-open { display: grid; grid-template-columns: 1fr 1fr; gap: .4rem; }
    .section-tabs button { display: inline-flex; align-items: center; justify-content: center; gap: .3rem; }
    .section-tabs .count { color: var(--risu-theme-textcolor2); font-size: .66rem; font-weight: 500; }
    .chip.active { border-color: var(--risu-theme-primary); color: var(--risu-theme-primary); background: color-mix(in srgb, var(--risu-theme-primary) 12%, transparent); }
    .tag.topic { color: var(--risu-theme-primary); background: color-mix(in srgb, var(--risu-theme-primary) 13%, transparent); }
    .poll { display: grid; gap: .45em; margin: .5em 0 .3em; padding: 0; list-style: none; font-size: .78em; }
    .poll li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .2em .6em; }
    .poll-label { overflow-wrap: anywhere; }
    .poll-count { color: var(--risu-theme-textcolor2); }
    .poll-bar { grid-column: 1 / -1; height: .45em; overflow: hidden; border-radius: 999px; background: color-mix(in srgb, var(--risu-theme-textcolor2) 15%, transparent); }
    .poll-bar span { display: block; height: 100%; border-radius: inherit; background: color-mix(in srgb, var(--risu-theme-primary) 55%, transparent); }
    .poll li.leading .poll-label { font-weight: 700; }
    .poll li.leading .poll-bar span { background: var(--risu-theme-primary); }

    /* Feed text scales with the viewer's size setting. */
    .feed { font-size: calc(var(--rb-scale, 1) * 1rem); }
    .feed-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .3rem .6rem; }
    .feed-head p { margin: 0; }
    .feed-head :global(.turned) { transform: rotate(180deg); }

    .post { padding: .75em .85em .7em; border: 1px solid var(--risu-theme-darkborderc); border-radius: var(--risu-radius-lg); background: var(--rb-surface); }
    .post.kind-episode { border-color: var(--rb-line); }
    .post.kind-author { border-color: color-mix(in srgb, var(--risu-theme-primary) 45%, var(--risu-theme-darkborderc)); background: color-mix(in srgb, var(--risu-theme-primary) 6%, var(--rb-surface)); }
    .post.kind-event { padding: .5em .85em; border-style: dashed; background: transparent; }
    .post.kind-event h3 { font-size: .8em; font-weight: 600; color: var(--risu-theme-textcolor2); }
    .post header { display: flex; flex-wrap: wrap; align-items: center; gap: .25em .45em; }
    .fold {
        display: grid; flex: 0 0 auto; width: 1.6em; height: 1.6em; margin-left: -.3em; place-items: center; padding: 0;
        border: 0; border-radius: calc(var(--risu-radius-sm) * 1.2); color: var(--risu-theme-textcolor2); background: transparent; cursor: pointer;
        transition: transform .18s cubic-bezier(.2, .8, .2, 1), color .15s ease;
    }
    .fold:hover, .fold:focus-visible { color: var(--risu-theme-primary); outline: 0; background: color-mix(in srgb, var(--risu-theme-primary) 10%, transparent); }
    .post.folded .fold { transform: rotate(-90deg); }
    @media (prefers-reduced-motion: reduce) { .fold { transition: none; } }
    .ep-no {
        flex: 0 0 auto; padding: .1em .5em; border-radius: calc(var(--risu-radius-sm) * 1.2); color: var(--risu-theme-primary);
        background: color-mix(in srgb, var(--risu-theme-primary) 14%, transparent); font-size: .74em; font-weight: 800; letter-spacing: -.01em;
    }
    .post h3 { flex: 1 1 8em; min-width: 0; margin: 0; font-size: .95em; font-weight: 750; line-height: 1.35; letter-spacing: -.015em; overflow-wrap: anywhere; text-wrap: balance; }
    .post.retracted h3 { color: var(--risu-theme-textcolor2); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--risu-theme-draculared) 70%, transparent); }
    .post.retracted .ep-no { color: var(--risu-theme-textcolor2); background: color-mix(in srgb, var(--risu-theme-textcolor2) 12%, transparent); }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: .1rem .45rem; margin: .15rem 0 0; color: var(--risu-theme-textcolor2); font-size: .66rem; }
    .feed .meta { font-size: .7em; }
    .meta b { color: var(--risu-theme-textcolor); font-weight: 700; }
    .meta b.author-name { color: var(--risu-theme-primary); }
    .post-meta { padding-left: 1.3em; }
    .post-no { opacity: .7; }
    .post-body { margin: .6em 0 0; color: var(--risu-theme-textcolor); font-size: .8em; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
    /* The episode summary reads as the post's lead, set apart from the talk. */
    .post.kind-episode .post-body { padding: .6em .75em; border-radius: calc(var(--risu-radius-lg) * 0.8); background: var(--rb-field); color: color-mix(in srgb, var(--risu-theme-textcolor) 88%, var(--risu-theme-textcolor2)); }
    .comments-head { margin: .85em 0 .1em; color: var(--risu-theme-textcolor2); font-size: .68em; font-weight: 700; letter-spacing: .02em; }
    .comments { display: grid; margin: 0; padding: 0; list-style: none; }
    .comments li { padding: .55em 0 .45em; border-top: 1px solid color-mix(in srgb, var(--risu-theme-darkborderc) 70%, transparent); }
    .comments li.reply { margin-left: 1em; padding-left: .75em; border-top-color: transparent; border-left: 1px solid var(--rb-line); }
    .comments li.by-author { background: color-mix(in srgb, var(--risu-theme-primary) 6%, transparent); }
    .comments li.by-author .meta b { color: var(--risu-theme-primary); }
    .comments .meta b { font-size: 1.05em; }
    .reply-to { display: inline-flex; align-items: center; gap: .15rem; }
    .comment-text { margin: .2em 0 .25em; font-size: .8em; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
    .feed .link-button { font-size: .7em; }

    /* Forum: a dense community board, rules instead of boxes. */
    .look-forum .feed { gap: 0; }
    .look-forum .post { padding: .7em .1em; border: 0; border-bottom: 1px solid var(--risu-theme-darkborderc); border-radius: 0; background: transparent; }
    .look-forum .post.kind-author { background: color-mix(in srgb, var(--risu-theme-primary) 5%, transparent); }
    .look-forum .post.kind-episode .post-body { padding: 0; background: transparent; color: var(--risu-theme-textcolor2); }
    .look-forum .comments li { padding: .3em 0; border-top: 0; }
    .look-forum .comments li > .meta { display: inline-flex; margin: 0 .5em 0 0; }
    .look-forum .comment-text { display: inline; }
    .look-forum .comment-actions { display: none; }
    .look-forum .comments li:hover .comment-actions, .look-forum .comments li:focus-within .comment-actions { display: inline-flex; margin-left: .5em; }
    .look-forum .comments li.reply { margin-left: .8em; padding-left: .6em; }

    /* Reading: open and quiet, for long sessions of comments. */
    .look-reading .feed { gap: 1.4em; }
    .look-reading .post { padding: .2em 0 1.2em; border: 0; border-bottom: 1px solid var(--risu-theme-darkborderc); border-radius: 0; background: transparent; }
    .look-reading .post h3 { font-size: 1.05em; }
    .look-reading .post-body, .look-reading .comment-text { font-size: .86em; line-height: 1.8; }
    .look-reading .post.kind-episode .post-body { padding: .8em 1em; }
    .look-reading .comments li { padding: .8em 0 .6em; }

    .post-actions { display: flex; flex-wrap: wrap; gap: .3rem .7rem; margin-top: .35rem; }
    .comment-actions { display: flex; gap: .7rem; }
    .comments li.banned .comment-text { color: var(--risu-theme-textcolor2); opacity: .7; }
    .link-button.accent { color: var(--risu-theme-primary); font-weight: 600; }
    .link-button:disabled { cursor: not-allowed; opacity: .5; }
    .inline-compose { margin: .45rem 0 .2rem; }
    .compose-form { display: grid; gap: .45rem; padding: .6rem; border: 1px solid var(--rb-line); border-radius: calc(var(--risu-radius-lg) * 0.9); background: var(--rb-surface); }
    .compose-form .hint { margin: 0; }
    .pager { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: .25rem; padding-top: .3rem; }
    .page-number {
        min-width: 1.8rem; height: 1.8rem; padding: 0 .35rem; border: 1px solid transparent; border-radius: calc(var(--risu-radius-sm) * 1.4);
        color: var(--risu-theme-textcolor2); background: transparent; font-size: .74rem; cursor: pointer;
    }
    .page-number:hover, .page-number:focus-visible { border-color: var(--rb-line); color: var(--risu-theme-textcolor); outline: 0; }
    .page-number.active { color: var(--risu-theme-primary); background: color-mix(in srgb, var(--risu-theme-primary) 12%, transparent); font-weight: 700; }
    .icon-button:disabled { cursor: not-allowed; opacity: .4; }

    .reader { display: grid; gap: .3rem; padding: .6rem .7rem; border: 1px solid var(--risu-theme-darkborderc); border-radius: var(--risu-radius-lg); background: var(--rb-surface); font-size: .74rem; line-height: 1.55; }
    .reader.left { opacity: .62; }
    .reader header { display: flex; align-items: center; gap: .4rem; }
    .reader h3 { margin: 0; font-size: .82rem; font-weight: 700; }
    .reader p { margin: 0; }
    .reader dl { display: grid; grid-template-columns: auto 1fr; gap: .15rem .6rem; margin: 0; }
    .reader dt { color: var(--risu-theme-textcolor2); font-size: .68rem; font-weight: 600; }
    .reader dd { margin: 0; overflow-wrap: anywhere; }
    .theories { display: grid; gap: .2rem; margin: .1rem 0 0; padding: 0; list-style: none; }
    .theories li { display: flex; align-items: baseline; gap: .35rem; }
    .theory-refuted { color: var(--risu-theme-textcolor2); text-decoration: line-through; }
    .reader-form { display: grid; gap: .45rem; }

    .volume { display: grid; gap: .7rem; }
    .volume-card { display: grid; gap: .5rem; padding: .75rem; border: 1px solid var(--rb-line); border-radius: var(--risu-radius-lg); background: var(--rb-surface); }
    .volume-card h3 { margin: 0; font-size: .8rem; font-weight: 700; }
    .volume-card .empty { margin: 0; }
    .volume-lead { margin: 0; font-size: .82rem; line-height: 1.5; }
    .volume-lead b { color: var(--risu-theme-primary); font-size: 1.35em; }
    .volume-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr)); gap: .45rem .8rem; margin: 0; }
    .volume-grid div { display: grid; gap: .1rem; min-width: 0; }
    .volume-grid dt { color: var(--risu-theme-textcolor2); font-size: .66rem; }
    .volume-grid dd { margin: 0; font-size: .78rem; font-weight: 600; overflow-wrap: anywhere; }
    .volume .hint { margin: 0; }
    .metrics table { width: 100%; border-collapse: collapse; font-size: .72rem; }
    .metrics th, .metrics td { padding: .4rem .3rem; border-bottom: 1px solid var(--risu-theme-darkborderc); text-align: left; vertical-align: middle; }
    .metrics thead th { color: var(--risu-theme-textcolor2); font-size: .66rem; font-weight: 600; }
    .metrics tbody th { font-weight: 700; white-space: nowrap; }
    .metrics tr.retracted th { color: var(--risu-theme-textcolor2); text-decoration: line-through; }
    .cell { display: grid; gap: .2rem; min-width: 2.6rem; }
    .meter { display: block; height: 3px; border-radius: var(--risu-radius-xs); background: color-mix(in srgb, var(--risu-theme-textcolor2) 18%, transparent); overflow: hidden; }
    .meter span { display: block; height: 100%; border-radius: inherit; background: var(--risu-theme-primary); }
    .delta { margin-left: .25rem; font-size: .64rem; font-weight: 700; }
    .compare { display: grid; gap: .4rem; margin-bottom: 1rem; padding: .6rem .7rem; border: 1px solid var(--rb-line); border-radius: var(--risu-radius-lg); background: color-mix(in srgb, var(--risu-theme-primary) 5%, var(--risu-theme-darkbg)); }
    .compare h3 { margin: 0; font-size: .8rem; font-weight: 700; }
    .compare .hint { margin: 0; }
    .compare tbody th { white-space: normal; overflow-wrap: anywhere; }
    .metrics tr.current-row th, .metrics tr.current-row td { color: var(--risu-theme-primary); }
    .metrics tr.work-row th { padding-top: .8rem; color: var(--risu-theme-textcolor2); font-size: .68rem; font-weight: 700; }
    .work-tag { color: var(--risu-theme-primary); font-weight: 700; }
    .new-work { display: grid; gap: .65rem; }
    .new-work h3 { margin: 0; font-size: .86rem; font-weight: 700; overflow-wrap: anywhere; }
    .new-work .setting .hint { margin: .2rem 0 0; }
    .delta.down { color: var(--risu-theme-draculared); }
    .delta.up { color: var(--risu-theme-primary); }

    .manage-head { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
    .board-list { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
    .board-list li { display: grid; gap: .2rem; padding: .6rem .7rem; border: 1px solid var(--risu-theme-darkborderc); border-radius: var(--risu-radius-lg); background: var(--rb-surface); }
    .board-list li.current { border-color: var(--rb-line); }
    .board-row { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; }
    .board-name { padding: 0; border: 0; color: var(--risu-theme-textcolor); background: transparent; font-size: .82rem; font-weight: 700; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
    .board-name:hover, .board-name:focus-visible { color: var(--risu-theme-primary); outline: 0; }
    .board-meta { margin: 0; color: var(--risu-theme-textcolor2); font-size: .68rem; line-height: 1.5; }
    .orphan { color: var(--risu-theme-draculared); }
    .board-actions { display: flex; flex-wrap: wrap; gap: .2rem; margin-top: .25rem; }
    .settings-actions { display: flex; justify-content: flex-end; }

    @container (max-width: 22rem) {
        .publish-actions { margin-left: 0; width: 100%; justify-content: flex-end; }
        .tabs button { padding: 0 .45rem; }
    }
</style>
