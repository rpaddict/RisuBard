import { get_encoding, type Tiktoken } from '@dqbd/tiktoken'

let sharedCl100kTokenizer: Tiktoken | undefined

export function getCl100kTokenizer(): Tiktoken {
    sharedCl100kTokenizer ??= get_encoding('cl100k_base')
    return sharedCl100kTokenizer
}

/**
 * Count cl100k_base tokens without throwing on special-token literals
 * (such as `<|endoftext|>` or `<|fim_prefix|>`) embedded in user/story text.
 */
export function countCl100kTokens(text: string): number {
    if (!text) return 0
    return getCl100kTokenizer().encode(text, [], []).length
}
