import type { RequestLogSource } from './requestLog'

export type RequestPurpose =
    | 'chat-response'
    | 'bardwiki-analysis'
    | 'bardwiki-canonical-update'
    | 'bardwiki-canonical-maintenance'
    | 'bardwiki-source-rerank'
    | 'bardwiki-admin'
    | 'persona-builder'
    | 'lore-builder'
    | 'bard-painter'
    | 'bard-lore-analysis'
    | 'bard-lore-decision'
    | 'bardwiki-write-gate'
    | 'emotion-decision'
    | 'bard-painter-suggest'
    | 'prompt-assistant'
    | 'character-assistant'
    | 'input-assistant'
    | 'reader-board'
    | 'bgm-dj'

export const requestPurposeLabels: Record<RequestPurpose, string> = {
    'chat-response': '채팅 답변 생성',
    'bardwiki-analysis': 'BardWiki 의미 분석',
    'bardwiki-canonical-update': 'BardWiki 정본 갱신',
    'bardwiki-canonical-maintenance': 'BardWiki 정본 정리',
    'bardwiki-source-rerank': 'BardWiki 과거 원문 재순위',
    'bardwiki-admin': 'BardWiki 관리자 명령',
    'persona-builder': '페르소나 빌더',
    'lore-builder': '로어 빌더',
    'bard-painter': '바드페인터',
    'bard-lore-analysis': '그리모어 메타데이터 분석',
    'bard-lore-decision': 'Grimoire 로어 선별 (Decisions)',
    'bardwiki-write-gate': 'BardWiki 쓰기 사전 판정',
    'emotion-decision': '감정 에셋 선택 (Decisions)',
    'bard-painter-suggest': '바드페인터 장면 추천',
    'prompt-assistant': '프롬프트 비서',
    'character-assistant': '캐릭터 비서',
    'input-assistant': '인풋 도우미',
    'reader-board': '독자 게시판',
    'bgm-dj': 'BGM 자동 DJ',
}

export function defaultRequestPurpose(
    source: RequestLogSource,
): RequestPurpose | undefined {
    if (source === 'main') return 'chat-response'
    if (source === 'memory') return 'bardwiki-analysis'
    if (source === 'wiki-admin') return 'bardwiki-admin'
    return undefined
}

export function requestPurposeLabel(
    purpose: RequestPurpose | undefined,
    source: RequestLogSource,
): string {
    if (purpose) return requestPurposeLabels[purpose]
    if (source === 'main') return '채팅 답변 생성'
    if (source === 'memory') return 'BardWiki 작업 (세부 목적 미기록)'
    if (source === 'wiki-admin') return 'BardWiki 관리자 명령'
    return `기타 요청 (${source})`
}
