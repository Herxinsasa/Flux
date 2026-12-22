import { beforeEach, describe, expect, it } from 'vitest'
import { useLayoutStore } from '../../src/renderer/src/stores/layoutStore'

describe('layout store workspace visibility', () => {
  beforeEach(() => {
    localStorage.clear()
    useLayoutStore.setState({
      sidebarWidth: 240,
      chatWidth: 400,
      outlineWidth: 220,
      sidebarVisible: true,
      chatVisible: false,
      minimalMode: false,
    })
  })

  it('restores the workspace in one action when leaving minimal mode', () => {
    useLayoutStore.setState({ sidebarVisible: true, minimalMode: true })
    useLayoutStore.getState().toggleSidebar()
    expect(useLayoutStore.getState()).toMatchObject({ sidebarVisible: true, minimalMode: false })
  })

  it('toggles and persists workspace visibility outside minimal mode', () => {
    useLayoutStore.getState().toggleSidebar()
    expect(useLayoutStore.getState().sidebarVisible).toBe(false)
    expect(JSON.parse(localStorage.getItem('flux-layout-v1') ?? '{}').sidebarVisible).toBe(false)
  })

  it('clamps and persists outlineWidth between 160 and 420 (TC-001)', () => {
    expect(useLayoutStore.getState().outlineWidth).toBe(220)
    useLayoutStore.getState().setOutlineWidth(90)
    expect(useLayoutStore.getState().outlineWidth).toBe(160)
    useLayoutStore.getState().setOutlineWidth(305.4)
    expect(useLayoutStore.getState().outlineWidth).toBe(305)
    expect(JSON.parse(localStorage.getItem('flux-layout-v1') ?? '{}').outlineWidth).toBe(305)
    useLayoutStore.getState().setOutlineWidth(600)
    expect(useLayoutStore.getState().outlineWidth).toBe(420)
  })

  it('keeps persisted sidebarVisible untouched during session-only hide (TC-002)', () => {
    localStorage.setItem('flux-layout-v1', JSON.stringify({ sidebarVisible: true }))
    useLayoutStore.getState().setSidebarVisibleSession(false)
    expect(useLayoutStore.getState().sidebarVisible).toBe(false)
    expect(JSON.parse(localStorage.getItem('flux-layout-v1') ?? '{}').sidebarVisible).toBe(true)
    useLayoutStore.getState().restorePersistedSidebarVisible()
    expect(useLayoutStore.getState().sidebarVisible).toBe(true)
  })
})
