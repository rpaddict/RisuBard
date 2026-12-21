const SUPPRESS_BEFOREUNLOAD_KEY = '__risuSuppressBeforeUnload'

export function preLoadCheck(){
    //Add beforeunload event listener to prevent the user from leaving the page
    window.addEventListener('beforeunload', (e) => {
        if ((window as unknown as Record<string, unknown>)[SUPPRESS_BEFOREUNLOAD_KEY]) return
        e.preventDefault()
        //legacy browser
        e.returnValue = true
    })

    return true;
}

/** Reload the page for an intentional app-driven transition without triggering the generic leave warning. */
export function reloadWithoutUnloadPrompt() {
    const win = window as unknown as Record<string, unknown>
    win[SUPPRESS_BEFOREUNLOAD_KEY] = true
    try {
        location.reload()
    } catch (error) {
        win[SUPPRESS_BEFOREUNLOAD_KEY] = false
        throw error
    }
}
