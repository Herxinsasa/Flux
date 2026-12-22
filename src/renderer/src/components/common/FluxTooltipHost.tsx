import { useEffect, useRef, useState } from 'react'

interface TooltipState {
  text: string
  left: number
  top: number
  placement: 'bottom' | 'top'
}

const SHOW_DELAY_MS = 280
const VIEWPORT_PADDING = 8
const OFFSET_Y = 8
const MAX_TOOLTIP_WIDTH = 300

function restoreTitle(el: HTMLElement | null): void {
  if (!el) return
  const saved = el.getAttribute('data-flux-native-title')
  if (saved !== null) {
    if (!el.hasAttribute('title')) {
      el.setAttribute('title', saved)
    }
    el.removeAttribute('data-flux-native-title')
  }
}

function estimateTooltipWidth(text: string): number {
  let width = 18
  for (const ch of text) {
    width += ch.charCodeAt(0) > 127 ? 12.5 : 7.5
  }
  return Math.min(MAX_TOOLTIP_WIDTH, Math.max(48, width))
}

function findTitledElement(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const match = target.closest('[title], [data-flux-native-title]')
  if (!(match instanceof HTMLElement)) return null
  const text = (match.getAttribute('title') ?? match.getAttribute('data-flux-native-title') ?? '').trim()
  return text ? match : null
}

/**
 * Global lightweight tooltip host that replaces Chromium's harsh native OS title popup
 * with a subtle, theme-aligned Flux floating tooltip while keeping `title` intact in DOM.
 */
export function FluxTooltipHost() {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)
  const activeElRef = useRef<HTMLElement | null>(null)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }

    const hideAndRestore = () => {
      clearTimer()
      restoreTitle(activeElRef.current)
      activeElRef.current = null
      setTooltip(null)
    }

    const computePosition = (el: HTMLElement, text: string): TooltipState => {
      const rect = el.getBoundingClientRect()
      const approxWidth = estimateTooltipWidth(text)
      const approxHeight = 28
      const viewportW = window.innerWidth
      const viewportH = window.innerHeight

      let left = rect.left + rect.width / 2 - approxWidth / 2
      left = Math.max(VIEWPORT_PADDING, Math.min(viewportW - approxWidth - VIEWPORT_PADDING, left))

      const fitsBelow = rect.bottom + OFFSET_Y + approxHeight <= viewportH - VIEWPORT_PADDING
      if (fitsBelow) {
        return { text, left, top: rect.bottom + OFFSET_Y, placement: 'bottom' }
      }
      return {
        text,
        left,
        top: Math.max(VIEWPORT_PADDING, rect.top - OFFSET_Y - approxHeight),
        placement: 'top',
      }
    }

    const onPointerOver = (event: PointerEvent) => {
      const nextEl = findTitledElement(event.target)
      if (nextEl === activeElRef.current) return

      hideAndRestore()
      if (!nextEl) return

      const text = (nextEl.getAttribute('title') ?? '').trim()
      if (!text) return

      // Suppress Chromium native dark-bordered tooltip while hovering
      nextEl.setAttribute('data-flux-native-title', text)
      nextEl.removeAttribute('title')
      activeElRef.current = nextEl

      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        if (activeElRef.current !== nextEl || !nextEl.isConnected) return
        setTooltip(computePosition(nextEl, text))
      }, SHOW_DELAY_MS)
    }

    const onPointerOut = (event: PointerEvent) => {
      const current = activeElRef.current
      if (!current) return
      const related = event.relatedTarget as Node | null
      if (related && current.contains(related)) return
      hideAndRestore()
    }

    document.addEventListener('pointerover', onPointerOver, true)
    document.addEventListener('pointerout', onPointerOut, true)
    document.addEventListener('pointerdown', hideAndRestore, true)
    document.addEventListener('scroll', hideAndRestore, true)
    document.addEventListener('keydown', hideAndRestore, true)
    window.addEventListener('blur', hideAndRestore)

    return () => {
      hideAndRestore()
      document.removeEventListener('pointerover', onPointerOver, true)
      document.removeEventListener('pointerout', onPointerOut, true)
      document.removeEventListener('pointerdown', hideAndRestore, true)
      document.removeEventListener('scroll', hideAndRestore, true)
      document.removeEventListener('keydown', hideAndRestore, true)
      window.removeEventListener('blur', hideAndRestore)
    }
  }, [])

  if (!tooltip) return null

  return (
    <div
      role="tooltip"
      className="flux-tooltip"
      data-placement={tooltip.placement}
      style={{ left: tooltip.left, top: tooltip.top }}
    >
      {tooltip.text}
    </div>
  )
}
