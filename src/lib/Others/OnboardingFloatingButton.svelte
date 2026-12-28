<script lang="ts">
    import { CompassIcon } from "@lucide/svelte";
    import { untrack } from "svelte";
    import { language } from "src/lang";
    import { ReloadGUIPointer } from "src/ts/stores.svelte";
    import type { character, CharacterOnboarding } from "src/ts/storage/database.svelte";
    import { parseOnboardingHTML } from "src/ts/parser/parser.svelte";

    interface Props {
        char: character;
        onboarding: CharacterOnboarding;
        onclick: () => void;
    }

    let { char, onboarding, onclick }: Props = $props();

    const customHTML = $derived(onboarding.floatingButtonHTML?.trim() ?? '');
    const currentChat = $derived(char?.chats?.[char.chatPage]);
    const stateFingerprint = $derived(
        `${$ReloadGUIPointer}:${currentChat?.onboardingDone ? '1' : '0'}:${JSON.stringify(currentChat?.scriptstate ?? {})}`
    );

    let renderedHTML = $state('');
    let renderSeq = 0;

    $effect(() => {
        const html = customHTML;
        const targetChar = char;
        void stateFingerprint;
        if (!html || !targetChar) {
            renderedHTML = '';
            return;
        }
        untrack(() => {
            void renderButton(html, targetChar);
        });
    });

    async function renderButton(html: string, targetChar: character) {
        const seq = ++renderSeq;
        const nextHTML = await parseOnboardingHTML(html, targetChar);
        if (seq !== renderSeq) {
            return;
        }
        renderedHTML = nextHTML;
    }
</script>

{#if customHTML}
    <div
        data-onboarding-floating-button="custom"
        class="chattext max-w-[260px] max-h-[160px] overflow-hidden cursor-pointer"
        role="button"
        tabindex="0"
        title={onboarding.title || language.onboarding}
        aria-label={onboarding.title || language.onboarding}
        onclick={onclick}
        onkeydown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onclick();
            }
        }}
    >
        {@html renderedHTML}
    </div>
{:else}
    <button
        type="button"
        data-onboarding-floating-button="default"
        class="bg-darkbg/95 text-textcolor border border-darkborderc px-3.5 py-2 rounded-full shadow-lg flex items-center gap-2 hover:bg-selected transition-colors cursor-pointer"
        title={onboarding.title || language.onboarding}
        aria-label={onboarding.title || language.onboarding}
        onclick={onclick}
    >
        <CompassIcon size={18} />
    </button>
{/if}
