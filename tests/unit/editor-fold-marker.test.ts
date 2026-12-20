import { describe, expect, it } from 'vitest'
import { createFoldMarkerElement } from '../../src/renderer/src/hooks/useEditor'

describe('createFoldMarkerElement', () => {
  it('renders crisp SVG chevrons instead of raw Unicode characters', () => {
    const openEl = createFoldMarkerElement(true)
    expect(openEl.className).toContain('flux-cm-fold-marker')
    expect(openEl.className).toContain('is-open')
    expect(openEl.querySelector('svg path')?.getAttribute('d')).toBe('m6 9 6 6 6-6')

    const closedEl = createFoldMarkerElement(false)
    expect(closedEl.className).toContain('is-closed')
    expect(closedEl.querySelector('svg path')?.getAttribute('d')).toBe('m9 6 6 6-6 6')
  })
})
