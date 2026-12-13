export function startPointerDrag(
    onMove: (event: PointerEvent) => void,
    onEnd?: () => void
): () => void {
    let active = true
    const stop = () => {
        if (!active) return
        active = false
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', stop)
        window.removeEventListener('pointercancel', stop)
        onEnd?.()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    return stop
}
