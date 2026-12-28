<script lang="ts">
    import { ArrowDown, ArrowUp, EyeIcon, PlusIcon, TrashIcon, XIcon } from "@lucide/svelte";
    import { language } from "src/lang";
    import { DBState, selectedCharID } from "src/ts/stores.svelte";
    import type { character } from "src/ts/storage/database.svelte";
    import { createOnboarding, createOnboardingQuestion } from "src/ts/onboarding";
    import Help from "../Others/Help.svelte";
    import OnboardingModal from "../Others/OnboardingModal.svelte";
    import CheckInput from "../UI/GUI/CheckInput.svelte";
    import TextInput from "../UI/GUI/TextInput.svelte";
    import TextAreaInput from "../UI/GUI/TextAreaInput.svelte";
    import SelectInput from "../UI/GUI/SelectInput.svelte";
    import OptionInput from "../UI/GUI/OptionInput.svelte";
    import SegmentedControl from "../UI/GUI/SegmentedControl.svelte";
    import Button from "../UI/GUI/Button.svelte";

    const char = $derived(DBState.db.characters[$selectedCharID] as character);
    let showPreview = $state(false);

    const modeOptions = [
        { value: 'form', label: language.onboardingModeForm },
        { value: 'html', label: language.onboardingModeHTML },
    ];

    function moveQuestion(index: number, direction: -1 | 1) {
        const questions = char.onboarding?.questions;
        if (!questions) {
            return;
        }
        const target = index + direction;
        if (target < 0 || target >= questions.length) {
            return;
        }
        const [question] = questions.splice(index, 1);
        questions.splice(target, 0, question);
    }
</script>

<span data-char-field="onboarding" class="text-textcolor mt-4">{language.onboarding} <Help key="onboarding" /></span>
<CheckInput
    check={!!char?.onboarding?.enabled}
    name={language.onboardingEnable}
    onChange={(check) => {
        if (check && !char.onboarding) {
            char.onboarding = createOnboarding();
            return;
        }
        if (char.onboarding) {
            char.onboarding.enabled = check;
        }
    }}
/>

{#if char?.onboarding?.enabled}
    <div class="flex flex-col gap-2.5 mt-2 p-3 rounded-lg border border-darkborderc bg-bgcolor/50 risu-onboarding">
        <div class="flex items-center gap-2 flex-wrap">
            <SegmentedControl bind:value={char.onboarding.mode} options={modeOptions} size="sm" className="!mb-0" />
            <div class="flex-1"></div>
            <Button size="sm" styled="outlined" onclick={() => { showPreview = true; }}>
                <span class="flex items-center gap-1.5"><EyeIcon size={14} />{language.preview}</span>
            </Button>
        </div>

        <CheckInput bind:check={char.onboarding.floatingButton} name={language.onboardingFloatingButton} margin={false} />

        {#if char.onboarding.floatingButton}
            <span class="text-textcolor2 text-sm">{language.onboardingFloatingButtonHTML} <Help key="onboardingFloatingButtonHTML" /></span>
            <TextAreaInput highlight margin="none" autocomplete="off" bind:value={char.onboarding.floatingButtonHTML} />
        {/if}

        <span class="text-textcolor2 text-sm">{language.onboardingTitle}</span>
        <TextInput size="sm" fullwidth bind:value={char.onboarding.title} placeholder={char.name} />

        {#if char.onboarding.mode === 'html'}
            <CheckInput bind:check={char.onboarding.fullCustomHTML} name={language.onboardingFullCustomHTML} margin={false}>
                <Help key="onboardingFullCustomHTML" />
            </CheckInput>
            <span class="text-textcolor2 text-sm">HTML <Help key="onboardingHTML" /></span>
            <TextAreaInput highlight margin="none" autocomplete="off" bind:value={char.onboarding.html} />
        {:else}
            <span class="text-textcolor2 text-sm">{language.description}</span>
            <TextAreaInput margin="none" autocomplete="off" bind:value={char.onboarding.description} />

            {#each char.onboarding.questions as question, i (question.id)}
                <div class="flex flex-col gap-2 mt-1 p-3 rounded-md bg-darkbg border border-darkborderc risu-onboarding-question">
                    <div class="flex items-center gap-2">
                        <span class="text-xs font-medium text-textcolor2">{language.onboardingQuestion} {i + 1}</span>
                        <div class="flex-1"></div>
                        <button type="button" class="text-textcolor2 hover:text-textcolor transition-colors disabled:opacity-30 cursor-pointer" disabled={i === 0} onclick={() => moveQuestion(i, -1)} aria-label="Move up">
                            <ArrowUp size={16} />
                        </button>
                        <button type="button" class="text-textcolor2 hover:text-textcolor transition-colors disabled:opacity-30 cursor-pointer" disabled={i === char.onboarding.questions.length - 1} onclick={() => moveQuestion(i, 1)} aria-label="Move down">
                            <ArrowDown size={16} />
                        </button>
                        <button type="button" class="text-textcolor2 hover:text-draculared transition-colors cursor-pointer" onclick={() => { char.onboarding?.questions.splice(i, 1); }} aria-label="Delete">
                            <TrashIcon size={16} />
                        </button>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-textcolor2">{language.onboardingVarName}</span>
                            <TextInput size="sm" fullwidth bind:value={question.varName} placeholder="difficulty" />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-textcolor2">{language.type}</span>
                            <SelectInput size="sm" bind:value={question.type}>
                                <OptionInput value="single">{language.onboardingTypeSingle}</OptionInput>
                                <OptionInput value="multiple">{language.onboardingTypeMultiple}</OptionInput>
                                <OptionInput value="text">{language.onboardingTypeText}</OptionInput>
                            </SelectInput>
                        </div>
                    </div>

                    {#if !question.varName.trim()}
                        <span class="text-xs text-draculared">{language.onboardingVarNameMissing}</span>
                    {/if}

                    <TextInput size="sm" fullwidth bind:value={question.title} placeholder={language.onboardingTitle} />
                    <TextInput size="sm" fullwidth bind:value={question.description} placeholder={language.description} />

                    {#if question.type === 'text'}
                        <TextInput size="sm" fullwidth bind:value={question.placeholder} placeholder={language.onboardingPlaceholder} />
                    {:else}
                        <div class="flex flex-col gap-1.5 mt-1">
                            {#each question.options as option, j}
                                <div class="flex items-center gap-1.5">
                                    <TextInput size="sm" className="flex-1 min-w-0" bind:value={option.label} placeholder={language.onboardingOptionLabel} />
                                    <TextInput size="sm" className="flex-1 min-w-0" bind:value={option.value} placeholder={option.label || language.onboardingOptionValue} />
                                    <button type="button" class="shrink-0 text-textcolor2 hover:text-draculared transition-colors cursor-pointer" onclick={() => { question.options.splice(j, 1); }} aria-label="Remove option">
                                        <XIcon size={16} />
                                    </button>
                                </div>
                            {/each}
                            <button type="button" class="self-start flex items-center gap-1 text-sm text-textcolor2 hover:text-textcolor transition-colors cursor-pointer" onclick={() => { question.options.push({ label: '', value: '' }); }}>
                                <PlusIcon size={14} />{language.onboardingAddOption}
                            </button>
                        </div>
                    {/if}

                    <CheckInput bind:check={question.required} name={language.onboardingRequired} margin={false} />
                </div>
            {/each}

            <button type="button" class="mt-1 flex items-center justify-center gap-1 w-full py-2 rounded-md border border-dashed border-darkborderc text-sm text-textcolor2 hover:text-textcolor hover:border-borderc transition-colors cursor-pointer" onclick={() => { char.onboarding?.questions.push(createOnboardingQuestion()); }}>
                <PlusIcon size={16} />{language.onboardingAddQuestion}
            </button>
        {/if}
    </div>
{/if}

{#if showPreview}
    <OnboardingModal preview onclose={() => { showPreview = false; }} />
{/if}
