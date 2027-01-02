import { get } from 'svelte/store'
import { isTouchDevice } from '../stores.svelte'
import type { SettingItem } from './types'
import { MIN_CHAT_UPLOAD_CHUNK_MIB, MAX_CHAT_UPLOAD_CHUNK_MIB, normalizeChatUploadChunkMiB } from '../storage/chatUploadSettings'
import { normalizeRisuBardCanonicalCustomStyle } from '../risubard/risuBardSettings'
import { wikiWritingLanguageOptions } from '../risubard/wikiWritingLanguage'
import { normalizeArcaChatTitleImageStyle } from '../arcaChatSaverSettings'
import { showAdvancedWikiSettings, showMemoryBudgetFields } from './memoryBudgetPresetUi.svelte'
import {
    ARC_PLOTTER_CUSTOM_SELECTION_ID,
    ARC_PLOTTER_LIMITS,
    isArcPlotterBuiltInPresetId,
} from '../risubard/arcPlotterSettings'

const markArcPlotterAsCustom: NonNullable<SettingItem['onChange']> = (
    _value,
    ctx
) => {
    if (isArcPlotterBuiltInPresetId(ctx.db.risuBardArcPlotterPresetId)) {
        ctx.db.risuBardArcPlotterPresetId = ARC_PLOTTER_CUSTOM_SELECTION_ID
    }
}

export const risuBardCommonSettingsItems: SettingItem[] = [
    {
        id: 'risubard.common.chatResponse',
        type: 'header',
        labelKey: 'risuBardChatResponseSettings',
        options: { level: 'h2' },
        keywords: ['chat', 'response', 'request', '채팅', '응답', '요청'],
    },
    {
        id: 'risubard.chat.showRequestStatus',
        type: 'check',
        labelKey: 'showRequestStatus',
        helpKey: 'showRequestStatus',
        bindKey: 'showRequestStatus',
        keywords: ['request', 'context', 'injection', 'status', 'toast', 'token', '요청', '컨텍스트', '주입', '토큰'],
    },
    {
        id: 'risubard.chat.requestStatusPosition',
        type: 'select',
        labelKey: 'requestStatusPosition',
        helpKey: 'requestStatusPosition',
        bindKey: 'requestStatusPosition',
        condition: () => !get(isTouchDevice),
        options: {
            selectOptions: [
                { value: 'top-right', labelKey: 'requestStatusPositionTopRight' },
                { value: 'top-center', labelKey: 'requestStatusPositionTopCenter' },
                { value: 'top-left', labelKey: 'requestStatusPositionTopLeft' },
                { value: 'bottom-left', labelKey: 'requestStatusPositionBottomLeft' },
                { value: 'bottom-right', labelKey: 'requestStatusPositionBottomRight' },
            ],
        },
        keywords: ['request', 'status', 'toast', 'position', '요청', '상태', '위치'],
    },
    {
        id: 'risubard.chat.requestStatusOpacity',
        type: 'slider',
        labelKey: 'requestStatusOpacity',
        helpKey: 'requestStatusOpacity',
        bindKey: 'requestStatusOpacity',
        options: {
            min: 10,
            max: 100,
            step: 10,
            customText: (value) => `${value}%`,
        },
        keywords: ['request', 'status', 'toast', 'opacity', 'transparency', '요청', '상태', '투명도'],
    },
    {
        id: 'risubard.chat.requestStatusHoverOpaque',
        type: 'check',
        labelKey: 'requestStatusHoverOpaque',
        helpKey: 'requestStatusHoverOpaque',
        bindKey: 'requestStatusHoverOpaque',
        keywords: ['request', 'status', 'toast', 'hover', 'opacity', '요청', '상태', '호버', '투명도'],
    },
    {
        id: 'risubard.chat.hideOocTurns',
        type: 'check',
        labelKey: 'risuBardHideOocTurns',
        helpKey: 'risuBardHideOocTurns',
        bindKey: 'risuBardHideOocTurns',
        keywords: ['OOC', '메모장', '숨김', 'notepad', 'hide'],
    },
    {
        id: 'risubard.chat.responseRecentMessages',
        type: 'number',
        labelKey: 'risuBardResponseRecentMessages',
        helpKey: 'risuBardResponseRecentMessages',
        bindKey: 'risuBardResponseMessageCount',
        options: { min: 1, step: 1 },
        keywords: ['response turns', 'chat history', '응답용 턴', '대화 내역'],
    },
    {
        id: 'risubard.chat.excludeUserMessages',
        type: 'check',
        labelKey: 'risuBardResponseExcludeUsers',
        helpKey: 'risuBardResponseExcludeUsers',
        getValue: (db) => db.risuBardResponseExcludeUserMessages !== true,
        setValue: (db, value) => { db.risuBardResponseExcludeUserMessages = !value },
        keywords: ['response user messages', '응답 사용자 메시지'],
    },
    {
        id: 'risubard.chat.sourceRerank',
        type: 'check',
        labelKey: 'risuBardSourceRerank',
        helpKey: 'risuBardSourceRerank',
        bindKey: 'risuBardSourceRerank',
        keywords: ['rerank', 'historical', 'source', 'recall', '재순위', '과거', '원문', '회수', '기억'],
    },
    {
        id: 'risubard.chat.sourceReranker',
        type: 'custom',
        componentId: 'RisuBardSourceRerankerSettings',
        fallbackLabel: '과거 원문 재순위 방식',
        keywords: ['rerank', 'reranker', 'decisions', 'Cohere', 'Jina', 'OpenRouter', 'Gemini', 'Vertex', 'Jev', 'API', '재순위', '리랭커', '디시전', '버텍스', '과거', '원문'],
    },
    {
        id: 'risubard.chat.cacheFriendlyContext',
        type: 'check',
        labelKey: 'risuBardCacheFriendlyContext',
        helpKey: 'risuBardCacheFriendlyContext',
        bindKey: 'risuBardCacheFriendlyContext',
        keywords: ['cache', 'prompt caching', 'wiki memory', '캐시', '캐싱', '위키 기억', '프롬프트 순서'],
    },
    {
        id: 'risubard.chat.keepLaterSystemInPlace',
        type: 'check',
        labelKey: 'keepLaterSystemInPlace',
        helpKey: 'keepLaterSystemInPlace',
        bindKey: 'keepLaterSystemInPlace',
        keywords: ['cache', 'prompt caching', 'system prompt', 'Claude', 'Gemini', '캐시', '캐싱', '시스템 프롬프트', '프롬프트 순서'],
    },
    {
        id: 'risubard.chat.loreAlwaysActiveBeforeChat',
        type: 'check',
        labelKey: 'loreAlwaysActiveBeforeChat',
        helpKey: 'loreAlwaysActiveBeforeChat',
        bindKey: 'loreAlwaysActiveBeforeChat',
        keywords: ['cache', 'prompt caching', 'lorebook', 'always active', '캐시', '캐싱', '로어북', '항상 활성화', '프롬프트 순서'],
    },
    {
        id: 'risubard.common.wikiAnalysis',
        type: 'header',
        labelKey: 'risuBardWikiAnalysisSettings',
        options: { level: 'h2' },
        keywords: ['wiki', 'analysis', 'memory', '위키', '분석', '메모리'],
    },
    {
        id: 'risubard.common.wikiSettingsView',
        type: 'custom',
        componentId: 'RisuBardWikiSettingsView',
        fallbackLabel: '설정 보기',
        keywords: ['simple', 'advanced', 'work scale', 'analysis limit', 'recommended', 'preset', 'cost', '간단', '고급', '작업 규모', '분석 상한', '분석 입력', '공식 추천', '추천 설정', '추천값', '프리셋', '비용 절약'],
    },
    {
        id: 'risubard.chat.autoWikiEnabled',
        type: 'check',
        labelKey: 'risuBardAutoWiki',
        getValue: (db) => db.risuBardAutoWikiEnabled !== false,
        setValue: (db, value) => { db.risuBardAutoWikiEnabled = Boolean(value) },
        keywords: ['auto wiki', 'automatic', 'bardwiki', '자동 작성', '위키 자동'],
    },
    {
        id: 'risubard.chat.modelMode',
        type: 'custom',
        componentId: 'RisuBardWikiModelSettings',
        labelKey: 'risuBardModelModeLabel',
        fallbackLabel: '바드위키 작업 모델',
        keywords: ['model', 'auxiliary', 'sub model', 'main model', 'preset', 'legacy', 'plugin', 'custom', '작업 모델', '보조 모델', '메인 모델', '모델 프리셋', '레거시 모델', '플러그인'],
    },
    {
        id: 'risubard.chat.analysisTurnInterval',
        type: 'number',
        labelKey: 'risuBardAnalysisTurnInterval',
        helpKey: 'risuBardAnalysisTurnInterval',
        bindKey: 'risuBardAnalysisTurnInterval',
        options: { min: 1, max: 4, step: 1 },
        keywords: ['analysis interval', 'batch turns', 'cost', 'wiki', '묶어 분석', '몇 턴마다', '분석 주기', '비용', '위키'],
    },
    {
        id: 'risubard.chat.analysisRecentMessages',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardRecentMessages',
        helpKey: 'risuBardRecentMessages',
        bindKey: 'risuBardRecentMessageCount',
        options: { min: 1, step: 1 },
        keywords: ['analysis turns', 'wiki', '분석할 턴', '위키'],
    },
    {
        id: 'risubard.chat.analysisExcludeUserMessages',
        condition: showAdvancedWikiSettings,
        type: 'check',
        labelKey: 'risuBardAnalysisExcludeUsers',
        helpKey: 'risuBardAnalysisExcludeUsers',
        getValue: (db) => db.risuBardAnalysisExcludeUserMessages !== true,
        setValue: (db, value) => { db.risuBardAnalysisExcludeUserMessages = !value },
        keywords: ['analysis', 'analysis user messages', '분석 사용자 메시지'],
    },
    {
        id: 'risubard.chat.analysisLoreIncludeAlwaysActive',
        condition: showAdvancedWikiSettings,
        type: 'check',
        labelKey: 'risuBardAnalysisLoreIncludeAlwaysActive',
        bindKey: 'risuBardAnalysisLoreIncludeAlwaysActive',
        keywords: ['analysis lorebook', 'always active', '분석용 로어북', '항상 활성'],
    },
    {
        id: 'risubard.common.embedding',
        type: 'custom',
        componentId: 'WikiEmbeddingSettings',
        fallbackLabel: 'Semantic search embedding',
        keywords: ['embedding', 'semantic search', 'Hypa', 'memory', '임베딩', '의미 검색', '하이파', '기억'],
    },
    {
        id: 'risubard.chat.memoryBudgetPreset',
        type: 'custom',
        componentId: 'RisuBardMemoryBudgetPreset',
        labelKey: 'risuBardMemoryBudgetPreset',
        helpKey: 'risuBardMemoryBudgetPreset',
        fallbackLabel: '기억 예산',
        keywords: ['memory budget', 'preset', 'economy', 'standard', 'generous', 'custom', '기억 예산', '프리셋', '절약', '보통', '넉넉', '커스텀', '사용자 지정', '검색 목표', '사건 검색', '자료별 검색', '검색 최대', '동적 한도'],
    },
    {
        id: 'risubard.chat.dynamicMemory',
        type: 'custom',
        componentId: 'RisuBardDynamicMemorySettings',
        fallbackLabel: '장기기억 동적 한도',
        condition: showMemoryBudgetFields,
        keywords: ['dynamic memory', '장기기억', '동적 한도', '최대 허용 토큰'],
    },
    {
        id: 'risubard.chat.inquiryTargetTokenBudget',
        type: 'number',
        labelKey: 'risuBardInquiryTargetTokenBudget',
        helpKey: 'risuBardInquiryTargetTokenBudget',
        bindKey: 'risuBardInquiryTargetTokenBudget',
        condition: showMemoryBudgetFields,
        options: { min: 256, step: 256 },
        keywords: ['inquiry', 'target', 'token', '검색', '목표', '토큰'],
    },
    {
        id: 'risubard.chat.inquiryEventTokenBudget',
        type: 'number',
        labelKey: 'risuBardInquiryEventTokenBudget',
        helpKey: 'risuBardInquiryEventTokenBudget',
        bindKey: 'risuBardInquiryEventTokenBudget',
        condition: showMemoryBudgetFields,
        options: { min: 256, step: 256 },
        keywords: ['inquiry', 'event', 'token', '검색', '사건', '토큰'],
    },
    {
        id: 'risubard.chat.inquiryTimeoutMs',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardInquiryTimeoutMs',
        helpKey: 'risuBardInquiryTimeoutMs',
        bindKey: 'risuBardInquiryTimeoutMs',
        options: { min: 1, max: 10_000, step: 500 },
        keywords: ['inquiry', 'timeout', 'wiki', '조회', '시간', '제한'],
    },
    {
        id: 'risubard.chat.inquiryMaximumTokenBudget',
        type: 'number',
        labelKey: 'risuBardInquiryMaximumTokenBudget',
        helpKey: 'risuBardInquiryMaximumTokenBudget',
        bindKey: 'risuBardInquiryMaximumTokenBudget',
        condition: showMemoryBudgetFields,
        options: { min: 256, step: 256 },
        keywords: ['inquiry', 'maximum', 'token', '검색', '상한', '토큰'],
    },
    {
        id: 'risubard.chat.inquirySourceTokenBudget',
        type: 'number',
        labelKey: 'risuBardInquirySourceTokenBudget',
        helpKey: 'risuBardInquirySourceTokenBudget',
        bindKey: 'risuBardInquirySourceTokenBudget',
        condition: showMemoryBudgetFields,
        options: { min: 256, step: 256 },
        keywords: ['inquiry', 'source', 'token', '검색', '자료', '토큰'],
    },
    {
        id: 'risubard.chat.historicalSourceMatchLimit',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardHistoricalSourceMatchLimit',
        helpKey: 'risuBardHistoricalSourceMatchLimit',
        bindKey: 'risuBardHistoricalSourceMatchLimit',
        options: { min: 0, max: 32, step: 1 },
        keywords: ['historical', 'source', 'candidate', '과거', '원문', '후보'],
    },
    {
        id: 'risubard.chat.analysisTokenLimit',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardAnalysisTokenLimit',
        helpKey: 'risuBardAnalysisTokenLimit',
        bindKey: 'risuBardAnalysisTokenLimit',
        options: { min: 3072, step: 1024 },
        keywords: ['analysis', 'token', 'budget', '분석', '토큰', '상한'],
    },
    {
        id: 'risubard.chat.additionalSearchLimit',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardAdditionalSearchLimit',
        helpKey: 'risuBardAdditionalSearchLimit',
        bindKey: 'risuBardAdditionalSearchLimit',
        options: { min: 0, step: 1 },
        keywords: ['wiki', 'search', 'fallback', '위키', '추가 검색'],
    },
    {
        id: 'risubard.common.arcPlotter',
        type: 'header',
        labelKey: 'risuBardArcPlotter',
        helpKey: 'risuBardArcPlotter',
        options: { level: 'h2' },
        keywords: ['Archplotter', 'arc', 'plot', 'story', '아크플로터', '아크', '플롯', '서사'],
    },
    {
        id: 'risubard.arcPlotter.presets',
        type: 'custom',
        componentId: 'RisuBardArcPlotterPresets',
        fallbackLabel: 'Archplotter presets',
        keywords: ['preset', 'short story', 'novella', 'epic', '프리셋', '단편소설', '중편소설', '대하소설'],
    },
    {
        id: 'risubard.arcPlotter.enabled',
        type: 'check',
        labelKey: 'risuBardArcPlotterEnabled',
        helpKey: 'risuBardArcPlotterEnabled',
        bindKey: 'risuBardArcPlotterEnabled',
        keywords: ['Archplotter', 'automatic', 'enable', '아크플로터', '자동', '사용'],
    },
    {
        id: 'risubard.arcPlotter.checkpointSize',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardArcPlotterCheckpointSize',
        helpKey: 'risuBardArcPlotterCheckpointSize',
        bindKey: 'risuBardArcPlotterCheckpointSize',
        onChange: markArcPlotterAsCustom,
        options: {
            min: ARC_PLOTTER_LIMITS.checkpointSize.min,
            max: ARC_PLOTTER_LIMITS.checkpointSize.max,
            step: 1,
        },
        keywords: ['checkpoint', 'events', 'interval', '체크포인트', '사건', '갱신 간격'],
    },
    {
        id: 'risubard.arcPlotter.maxArcs',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardArcPlotterMaxArcs',
        helpKey: 'risuBardArcPlotterMaxArcs',
        bindKey: 'risuBardArcPlotterMaxArcs',
        onChange: markArcPlotterAsCustom,
        options: {
            min: ARC_PLOTTER_LIMITS.maxArcs.min,
            max: ARC_PLOTTER_LIMITS.maxArcs.max,
            step: 1,
        },
        keywords: ['arc', 'limit', '아크', '플롯', '한도'],
    },
    {
        id: 'risubard.arcPlotter.maxTurningPoints',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardArcPlotterMaxTurningPoints',
        helpKey: 'risuBardArcPlotterMaxTurningPoints',
        bindKey: 'risuBardArcPlotterMaxTurningPoints',
        onChange: markArcPlotterAsCustom,
        options: {
            min: ARC_PLOTTER_LIMITS.maxTurningPoints.min,
            max: ARC_PLOTTER_LIMITS.maxTurningPoints.max,
            step: 1,
        },
        keywords: ['turning point', 'limit', '전환점', '한도'],
    },
    {
        id: 'risubard.arcPlotter.maxOpenThreads',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardArcPlotterMaxOpenThreads',
        helpKey: 'risuBardArcPlotterMaxOpenThreads',
        bindKey: 'risuBardArcPlotterMaxOpenThreads',
        onChange: markArcPlotterAsCustom,
        options: {
            min: ARC_PLOTTER_LIMITS.maxOpenThreads.min,
            max: ARC_PLOTTER_LIMITS.maxOpenThreads.max,
            step: 1,
        },
        keywords: ['open thread', 'continuity', 'limit', '미해결 줄기', '연속성', '한도'],
    },
    {
        id: 'risubard.arcPlotter.maxCharacters',
        condition: showAdvancedWikiSettings,
        type: 'number',
        labelKey: 'risuBardArcPlotterMaxCharacters',
        helpKey: 'risuBardArcPlotterMaxCharacters',
        bindKey: 'risuBardArcPlotterMaxCharacters',
        onChange: markArcPlotterAsCustom,
        options: {
            min: ARC_PLOTTER_LIMITS.maxCharacters.min,
            max: ARC_PLOTTER_LIMITS.maxCharacters.max,
            step: 500,
        },
        keywords: ['plot', 'characters', 'size', '플롯', '글자', '크기', '상한'],
    },
    {
        id: 'risubard.common.wikiWriting',
        type: 'header',
        labelKey: 'risuBardWikiWritingSettings',
        options: { level: 'h2' },
        keywords: ['wiki', 'canonical', 'writing', '위키', '정본', '집필'],
    },
    {
        id: 'risubard.common.wikiWritingLanguage',
        type: 'select',
        labelKey: 'risuBardWikiWritingLanguage',
        helpKey: 'risuBardWikiWritingLanguage',
        bindKey: 'risuBardWikiWritingLanguage',
        options: { selectOptions: wikiWritingLanguageOptions },
        keywords: ['wiki', 'language', 'English', '위키', '언어', '영어'],
    },
    {
        id: 'risubard.common.canonicalWritingStyle',
        condition: showAdvancedWikiSettings,
        type: 'select',
        labelKey: 'risuBardCanonicalWritingStyle',
        helpKey: 'risuBardCanonicalWritingStyle',
        bindKey: 'risuBardCanonicalWritingStyle',
        options: {
            selectOptions: [
                { value: 'concise', labelKey: 'risuBardCanonicalStyleConcise' },
                { value: 'custom', labelKey: 'risuBardCanonicalStyleCustom' },
            ],
        },
        keywords: ['canonical', 'writing', 'style', 'concise', '정본', '집필', '문체', '간결'],
    },
    {
        id: 'risubard.common.canonicalCustomStyle',
        type: 'textarea',
        labelKey: 'risuBardCanonicalCustomStyle',
        helpKey: 'risuBardCanonicalCustomStyle',
        bindKey: 'risuBardCanonicalCustomStyle',
        setValue: (db, value) => {
            db.risuBardCanonicalCustomStyle = normalizeRisuBardCanonicalCustomStyle(value)
        },
        condition: (ctx) => showAdvancedWikiSettings(ctx) && ctx.db.risuBardCanonicalWritingStyle === 'custom',
        keywords: ['canonical', 'custom instruction', '정본', '사용자 지정', '지시문'],
    },
    {
        id: 'risubard.common.grimoire',
        type: 'header',
        labelKey: 'risuBardGrimoireSettings',
        options: { level: 'h2' },
        keywords: ['Grimoire', 'lorebook', 'metadata', 'language', '그리모어', '로어북', '메타데이터', '언어'],
    },
    {
        id: 'risubard.common.grimoireLanguage',
        type: 'custom',
        componentId: 'RisuBardGrimoireLanguageSettings',
        fallbackLabel: 'Grimoire language',
        keywords: ['Grimoire', 'analysis', 'instruction', 'English', 'Korean', '그리모어', '분석', '지시문', '영어', '한국어'],
    },
    {
        id: 'risubard.common.saveAndLoad',
        type: 'header',
        labelKey: 'risuBardSaveAndLoadSettings',
        options: { level: 'h2' },
        keywords: ['save', 'load', 'autosave', '저장', '불러오기', '자동 저장'],
    },
    {
        id: 'risubard.common.showSaveLoadShortcuts',
        type: 'check',
        labelKey: 'risuBardShowSaveLoadShortcuts',
        bindKey: 'showRisuBardSaveLoadShortcuts',
        keywords: ['save', 'load', 'shortcut', 'floating', '세이브', '로드', '바로가기'],
    },
    {
        id: 'risubard.common.storyTreeConfirmDelete',
        type: 'check',
        labelKey: 'risuBardStoryTreeConfirmDelete',
        bindKey: 'risuBardStoryTreeConfirmDelete',
        keywords: ['story', 'tree', 'delete', 'confirm', '스토리', '트리', '삭제', '확인'],
    },
    {
        id: 'risubard.common.chatUploadChunkEnabled',
        type: 'check',
        labelKey: 'chatUploadChunkEnabled',
        helpKey: 'chatUploadChunkEnabled',
        bindKey: 'chatUploadChunkEnabled',
        keywords: ['chunk', 'upload', 'save', '청크', '업로드', '저장', '분할'],
    },
    {
        id: 'risubard.common.chatUploadChunkSize',
        type: 'number',
        labelKey: 'chatUploadChunkSize',
        helpKey: 'chatUploadChunkSize',
        bindKey: 'chatUploadChunkMiB',
        condition: ({ db }) => db.chatUploadChunkEnabled === true,
        setValue: (db, value) => { db.chatUploadChunkMiB = normalizeChatUploadChunkMiB(value) },
        options: { min: MIN_CHAT_UPLOAD_CHUNK_MIB, max: MAX_CHAT_UPLOAD_CHUNK_MIB, step: 1 },
        keywords: ['chunk', 'upload', 'size', 'save', '청크', '업로드', '크기', '저장'],
    },
    {
        id: 'risubard.common.externalChangeReview',
        type: 'check',
        labelKey: 'externalChangeReviewSettingTitle',
        helpKey: 'externalChangeReview',
        bindKey: 'externalChangeReview',
        keywords: ['external', 'file', 'edit', 'review', 'metadata', '외부', '파일', '변경', '감지', '수정'],
    },
    {
        id: 'risubard.common.autosaveInterval',
        type: 'number',
        labelKey: 'risuBardAutosaveInterval',
        helpKey: 'risuBardAutosaveInterval',
        bindKey: 'risuBardAutosaveInterval',
        options: { min: 1, max: 100, step: 1 },
        keywords: ['autosave', 'interval', 'turn', '자동 저장', '간격', '턴'],
    },
    {
        id: 'risubard.common.autosaveRetention',
        type: 'number',
        labelKey: 'risuBardAutosaveRetention',
        helpKey: 'risuBardAutosaveRetention',
        bindKey: 'risuBardAutosaveRetention',
        options: { min: 1, max: 20, step: 1 },
        keywords: ['autosave', 'retention', 'slots', '자동 저장', '보관', '개수'],
    },
    {
        id: 'risubard.common.arcaChatExporter',
        type: 'header',
        labelKey: 'risuBardArcaChatExporter',
        options: { level: 'h2' },
        keywords: ['arca', 'archive', 'chat', 'export', '아카라이브', '챗', '추출기'],
    },
    {
        id: 'risubard.common.arcaChatShowTitleImage',
        type: 'check',
        labelKey: 'risuBardArcaChatShowTitleImage',
        helpKey: 'risuBardArcaChatShowTitleImage',
        bindKey: 'risuBardArcaChatShowTitleImage',
        keywords: ['arca', 'title', 'image', 'show', 'hide', '아카라이브', '타이틀', '이미지', '표시'],
    },
    {
        id: 'risubard.common.arcaChatTitleImageStyle',
        type: 'select',
        labelKey: 'risuBardArcaChatTitleImageStyle',
        helpKey: 'risuBardArcaChatTitleImageStyle',
        bindKey: 'risuBardArcaChatTitleImageStyle',
        setValue: (db, value) => {
            db.risuBardArcaChatTitleImageStyle = normalizeArcaChatTitleImageStyle(value)
        },
        condition: (ctx) => ctx.db.risuBardArcaChatShowTitleImage !== false,
        options: { selectOptions: [
            { value: 'oval', labelKey: 'risuBardArcaChatTitleImageOval' },
            { value: 'square', labelKey: 'risuBardArcaChatTitleImageSquare' },
            { value: 'thumbnail-title', labelKey: 'risuBardArcaChatTitleImageThumbnailTitle' },
        ] },
        keywords: ['arca', 'title', 'image', 'oval', 'square', 'thumbnail', '아카라이브', '타이틀', '타원', '정사각형', '썸네일'],
    },
    {
        id: 'risubard.common.arcaChatImageWidth',
        type: 'number',
        labelKey: 'risuBardArcaChatImageWidthPercent',
        helpKey: 'risuBardArcaChatImageWidthPercent',
        bindKey: 'risuBardArcaChatImageWidthPercent',
        options: { min: 10, max: 100, step: 1 },
        keywords: ['arca', 'image', 'width', 'percent', '아카라이브', '이미지', '너비', '퍼센트'],
    },
    {
        id: 'risubard.common.arcaChatFontSize',
        type: 'number',
        labelKey: 'risuBardArcaChatFontSizePx',
        helpKey: 'risuBardArcaChatFontSizePx',
        bindKey: 'risuBardArcaChatFontSizePx',
        options: { min: 10, max: 32, step: 1 },
        keywords: ['arca', 'font', 'size', 'pixel', '아카라이브', '폰트', '글자', '크기'],
    },
    {
        id: 'risubard.common.arcaChatParagraphSpacing',
        type: 'number',
        labelKey: 'risuBardArcaChatParagraphSpacingPercent',
        helpKey: 'risuBardArcaChatParagraphSpacingPercent',
        bindKey: 'risuBardArcaChatParagraphSpacingPercent',
        options: { min: 0, max: 300, step: 10 },
        keywords: ['arca', 'paragraph', 'spacing', 'line break', '아카라이브', '문단', '개행', '간격'],
    },
    {
        id: 'risubard.common.arcaChatCollapsibleResponses',
        type: 'check',
        labelKey: 'risuBardArcaChatCollapsibleResponses',
        helpKey: 'risuBardArcaChatCollapsibleResponses',
        bindKey: 'risuBardArcaChatCollapsibleResponses',
        keywords: ['arca', 'collapsible', 'collapse', 'fold', 'details', 'toggle', 'response', '아카라이브', '응답', '접기', '펼치기', '접어두기'],
    },
]

const sectionStart = (id: string) =>
    risuBardCommonSettingsItems.findIndex((item) => item.id === id)

const wikiAnalysisStart = sectionStart('risubard.common.wikiAnalysis')
const arcPlotterStart = sectionStart('risubard.common.arcPlotter')
const wikiWritingStart = sectionStart('risubard.common.wikiWriting')
const grimoireStart = sectionStart('risubard.common.grimoire')
const saveAndLoadStart = sectionStart('risubard.common.saveAndLoad')
const arcaExporterStart = sectionStart('risubard.common.arcaChatExporter')

const pickItems = (ids: readonly string[]): SettingItem[] =>
    ids
        .map((id) => risuBardCommonSettingsItems.find((item) => item.id === id))
        .filter((item): item is SettingItem => !!item)

export const risuBardResponseItems =
    risuBardCommonSettingsItems.slice(1, wikiAnalysisStart)
export const risuBardWikiAnalysisItems =
    risuBardCommonSettingsItems.slice(wikiAnalysisStart + 1, arcPlotterStart)
export const risuBardWikiWritingItems =
    risuBardCommonSettingsItems.slice(arcPlotterStart, grimoireStart)
export const risuBardGrimoireItems =
    risuBardCommonSettingsItems.slice(grimoireStart + 1, saveAndLoadStart)
export const risuBardExporterItems =
    risuBardCommonSettingsItems.slice(arcaExporterStart + 1)
export const risuBardChatConvenienceItems = pickItems([
    'risubard.common.showSaveLoadShortcuts',
    'risubard.common.storyTreeConfirmDelete',
])
export const risuBardSystemSaveItems = pickItems([
    'risubard.common.chatUploadChunkEnabled',
    'risubard.common.chatUploadChunkSize',
    'risubard.common.externalChangeReview',
    'risubard.common.autosaveInterval',
    'risubard.common.autosaveRetention',
])

export const risuBardCommonSettingsBeforeArcPlotterItems =
    risuBardCommonSettingsItems.slice(0, arcPlotterStart)
export const risuBardArcPlotterSettingsItems =
    risuBardCommonSettingsItems.slice(arcPlotterStart, wikiWritingStart)
export const risuBardCommonSettingsAfterArcPlotterItems =
    risuBardCommonSettingsItems.slice(wikiWritingStart)
