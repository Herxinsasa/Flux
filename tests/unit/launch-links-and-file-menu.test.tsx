import { EventEmitter } from 'events'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { BrowserWindow } from 'electron'

const storeBacking = vi.hoisted(() => new Map<string, unknown>())
const ipcMocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  listeners: new Map<string, (...args: any[]) => any>(),
}))

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: { getFocusedWindow: vi.fn() },
  dialog: { showSaveDialog: vi.fn(), showMessageBox: vi.fn() },
  ipcMain: {
    handle: (channel: string, handler: (...args: any[]) => any) =>
      ipcMocks.handlers.set(channel, handler),
    on: (channel: string, handler: (...args: any[]) => any) =>
      ipcMocks.listeners.set(channel, handler),
  },
}))

vi.mock('../../src/main/store', () => ({
  default: {
    get: (key: string) => storeBacking.get(key) ?? (key === 'recentItems' ? [] : 'dark'),
    set: (key: string, value: unknown) => storeBacking.set(key, value),
  },
}))

vi.mock('../../src/main/appearance', () => ({
  appearance: {
    snapshot: () => ({ revision: 0, theme: 'dark', readingPreferences: {} }),
    current: () => ({ revision: 0, theme: 'dark', readingPreferences: {} }),
    subscribe: vi.fn(),
    update: vi.fn(),
  },
}))
vi.mock('../../src/main/native-theme', () => ({ syncNativeChromeTheme: vi.fn() }))
vi.mock('../../src/main/logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { UnsavedChangesDialog } from '../../src/renderer/src/components/common/UnsavedChangesDialog'
import { MenuBar } from '../../src/renderer/src/components/layout/MenuBar'
import { useEditorStore } from '../../src/renderer/src/stores/editorStore'
import { useFileStore } from '../../src/renderer/src/stores/fileStore'
import {
  findLinkHrefAtSourceOffset,
  navigateMarkdownLink,
  resolveHeadingTargetForAnchor,
  splitHrefAndAnchor,
  stripOptionalLinkTitle,
} from '../../src/renderer/src/utils/markdownLinkNavigation'
import {
  buildStandaloneHtmlDocument,
  exportMarkdownToHtml,
  exportMarkdownToPng,
  writeBufferAtomically,
} from '../../src/main/services/pdf-export-service'
import { clearRecentItems } from '../../src/main/services/recent-service'
import { writeTextAtomically } from '../../src/main/services/file-service'
import { saveActiveDocumentAs } from '../../src/renderer/src/utils/documentSave'
import { useRevisionStore, resolveEffectiveRevisionBaseline } from '../../src/renderer/src/stores/revisionStore'
import { buildDiffHunks } from '../../src/shared/revision-diff'
import { WindowCoordinator } from '../../src/main/window-coordinator'
import { IPC_CHANNELS } from '../../src/shared/ipc-channels'

const tempDirs: string[] = []
async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flux-batch-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  cleanup()
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

beforeEach(() => {
  storeBacking.clear()
  ipcMocks.handlers.clear()
  ipcMocks.listeners.clear()
  localStorage.clear()
  useEditorStore.setState({
    mode: 'markdown',
    content: '# Hello\n\nBody',
    activeDocumentPath: null,
    documentSessions: {},
  })
  useFileStore.setState({
    workspaceRoot: null,
    currentFile: null,
    files: [],
  })
})

describe('UnsavedChangesDialog theme polish', () => {
  it('uses .flux-dialog-btn class and avoids undefined CSS variables', () => {
    const { container } = render(
      React.createElement(UnsavedChangesDialog, {
        visible: true,
        fileName: 'note.md',
        onSave: vi.fn(),
        onDiscard: vi.fn(),
        onCancel: vi.fn(),
      }),
    )
    const buttons = container.querySelectorAll('button')
    expect(buttons).toHaveLength(3)
    buttons.forEach((btn) => {
      expect(btn.classList.contains('flux-dialog-btn')).toBe(true)
    })
    expect(container.innerHTML).not.toContain('--radius-lg')
    expect(container.innerHTML).not.toContain('--bg-secondary')
  })
})

describe('Double-click launch sidebar hiding & reveal gating', () => {
  it('overrides sidebarVisible=false in memory when hideSidebar=1 without mutating localStorage', async () => {
    localStorage.setItem(
      'flux-layout-v1',
      JSON.stringify({
        sidebarWidth: 240,
        chatWidth: 400,
        outlineWidth: 220,
        sidebarVisible: true,
        chatVisible: false,
        minimalMode: false,
      }),
    )
    const prevUrl = window.location.href
    window.history.replaceState({}, '', '/?openingFile=1&hideSidebar=1')
    try {
      vi.resetModules()
      const { useLayoutStore } = await import('../../src/renderer/src/stores/layoutStore')
      expect(useLayoutStore.getState().sidebarVisible).toBe(false)
      const persisted = JSON.parse(localStorage.getItem('flux-layout-v1') ?? '{}')
      expect(persisted.sidebarVisible).toBe(true)
      useLayoutStore.getState().restorePersistedSidebarVisible()
      expect(useLayoutStore.getState().sidebarVisible).toBe(true)
    } finally {
      window.history.replaceState({}, '', prevUrl)
    }
  })

  it('waits for initialDocumentReady before showing initial-file windows and falls back after 800ms', async () => {
    vi.useFakeTimers()
    const dir = await makeTempDir()
    const filePath = path.join(dir, 'doc.md')
    await fs.writeFile(filePath, '# Doc', 'utf-8')

    class FakeWin extends EventEmitter {
      destroyed = false
      webContents = { id: 1, send: vi.fn() }
      show = vi.fn()
      focus = vi.fn()
      isDestroyed = () => this.destroyed
      isMinimized = () => false
      destroy = () => {
        this.destroyed = true
        this.emit('closed')
      }
    }

    const win1 = new FakeWin()
    win1.webContents.id = 1
    const win2 = new FakeWin()
    win2.webContents.id = 2
    const pool = [win1, win2]
    let idx = 0

    const coordinator = new WindowCoordinator((root) => {
      const w = pool[idx++]
      coordinator.register(w as any, root)
      return w as any
    })
    coordinator.registerHandlers()

    await coordinator.create({ workspaceRoot: null, filePath, anchor: 'section-a' })
    win1.emit('ready-to-show')
    expect(win1.show).not.toHaveBeenCalled()

    // Simulate renderer signaling initial document ready
    ipcMocks.listeners.get(IPC_CHANNELS.WINDOW_INITIAL_DOCUMENT_READY)?.({ sender: { id: 1 } })
    expect(win1.show).toHaveBeenCalledTimes(1)

    // Verify anchor forwarded in DOCUMENT_OPEN_RESERVED after WINDOW_READY
    await ipcMocks.handlers.get(IPC_CHANNELS.WINDOW_READY)?.({ sender: { id: 1 } })
    const reservedCall = win1.webContents.send.mock.calls.find(
      (call: any[]) => call[0] === IPC_CHANNELS.DOCUMENT_OPEN_RESERVED,
    )
    expect(reservedCall?.[1]?.anchor).toBe('section-a')

    // Second window tests 800ms fallback when renderer never signals
    const filePath2 = path.join(dir, 'doc2.md')
    await fs.writeFile(filePath2, '# Doc 2', 'utf-8')
    await coordinator.create({ workspaceRoot: null, filePath: filePath2 })
    win2.emit('ready-to-show')
    expect(win2.show).not.toHaveBeenCalled()
    vi.advanceTimersByTime(799)
    expect(win2.show).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2)
    expect(win2.show).toHaveBeenCalledTimes(1)
  })
})

describe('markdownLinkNavigation', () => {
  it('strips optional link titles and splits anchor fragments', () => {
    expect(stripOptionalLinkTitle('https://example.com "Example"')).toBe('https://example.com')
    expect(stripOptionalLinkTitle("<./docs/a b.md#intro>")).toBe('./docs/a b.md#intro')
    expect(splitHrefAndAnchor('./other.md#heading-1 "Title"')).toEqual({
      pathPart: './other.md',
      anchor: 'heading-1',
    })
  })

  it('stops bare URL detection at Chinese punctuation and guides unsaved relative links', async () => {
    const doc = '参考 https://example.com/a，详情见下文。'
    expect(findLinkHrefAtSourceOffset(doc, doc.indexOf('https://') + 4)).toBe('https://example.com/a')

    const onNotice = vi.fn()
    const res = await navigateMarkdownLink({
      href: './relative.md',
      currentFile: null,
      content: '',
      surface: 'wysiwyg',
      onNotice,
    })
    expect(res.handled).toBe(true)
    expect(onNotice).toHaveBeenCalledWith('请先保存当前文档后再打开相对路径链接')
  })

  it('preserves utf8-bom + crlf in writeTextAtomically and keeps source dirty if save-as target is focused', async () => {
    const dir = await makeTempDir()
    const out = path.join(dir, 'bom-crlf.txt')
    await writeTextAtomically(out, 'line1\nline2', 'utf8-bom', 'crlf')
    const raw = await fs.readFile(out)
    expect(raw.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true)
    expect(raw.subarray(3).toString('utf8')).toBe('line1\r\nline2')

    const srcPath = path.join(dir, 'src.md')
    const otherPath = path.join(dir, 'other.md')
    const srcKey = srcPath.replace(/\\/g, '/').toLowerCase()
    useEditorStore.setState({
      activeDocumentPath: srcKey,
      content: 'edited',
      isDirty: true,
      documentSessions: {
        [srcKey]: {
          filePath: srcPath,
          draft: 'edited',
          dirty: true,
          mode: 'markdown-read',
          scrollTop: 0,
          snapshot: {
            filePath: srcPath,
            content: 'orig',
            encoding: 'utf8',
            lineEnding: 'lf',
            version: { mtimeMs: 1, size: 4, contentHash: 'abc' },
            sampled: false,
          },
          sampled: false,
          lastActivatedAt: 1,
          editGeneration: 1,
        },
      },
    })
    ;(window as any).electronAPI = {
      file: {
        saveAs: vi.fn().mockResolvedValue({ success: true, data: { filePath: otherPath, cancelled: false } }),
        readText: vi.fn(),
      },
      document: {
        reserve: vi.fn().mockResolvedValue({ success: true, data: { status: 'focused', filePath: otherPath } }),
        release: vi.fn(),
      },
      recent: { record: vi.fn().mockResolvedValue({ success: true }) },
      backup: { discardSource: vi.fn().mockResolvedValue({ success: true, data: { discarded: 0 } }) },
    }
    const ok = await saveActiveDocumentAs()
    expect(ok).toBe(false)
    expect(useEditorStore.getState().documentSessions[srcKey]?.dirty).toBe(true)
    expect((window as any).electronAPI.backup.discardSource).not.toHaveBeenCalled()
  })

  it('finds inline markdown links and bare URLs at source offsets', () => {
    const doc = 'See [docs](https://a.com "tip") or visit https://b.org/path, thanks.'
    expect(findLinkHrefAtSourceOffset(doc, doc.indexOf('docs') + 1)).toBe('https://a.com')
    expect(findLinkHrefAtSourceOffset(doc, doc.indexOf('https://b.org') + 5)).toBe('https://b.org/path')
  })

  it('resolves heading slugs, duplicate suffixes, raw text, and line anchors', () => {
    const md = '# Intro\n\n## Details\n\n## Details\n\n### 中文 标题\n'
    expect(resolveHeadingTargetForAnchor(md, '#intro')).toMatchObject({ kind: 'outline', item: { line: 1 } })
    expect(resolveHeadingTargetForAnchor(md, '#details-1')).toMatchObject({ kind: 'outline', item: { line: 5 } })
    expect(resolveHeadingTargetForAnchor(md, '#中文 标题')).toMatchObject({ kind: 'outline', item: { line: 7 } })
    expect(resolveHeadingTargetForAnchor(md, '#md-line-5')).toEqual({ kind: 'line', line: 5 })
    expect(resolveHeadingTargetForAnchor(md, '#L3')).toEqual({ kind: 'line', line: 3 })
  })

  it('routes external URLs, mailto, anchors, and local .md links with window.create', async () => {
    const openExternal = vi.fn().mockResolvedValue({ success: true, data: null })
    const windowCreate = vi.fn().mockResolvedValue({ success: true, data: { created: true } })
    ;(window as any).electronAPI = {
      shell: { openExternal },
      window: { create: windowCreate },
    }
    const onScroll = vi.fn()
    const onJump = vi.fn()

    await navigateMarkdownLink({
      href: 'https://flux.dev "site"',
      currentFile: 'C:\\docs\\a.md',
      content: '# Title',
      surface: 'wysiwyg',
      onScrollWysiwygHeading: onScroll,
      onJumpSourceLine: onJump,
    })
    expect(openExternal).toHaveBeenCalledWith('https://flux.dev')

    await navigateMarkdownLink({
      href: 'mailto:test@example.com',
      currentFile: 'C:\\docs\\a.md',
      content: '# Title',
      surface: 'source',
      onJumpSourceLine: onJump,
    })
    expect(openExternal).toHaveBeenCalledWith('mailto:test@example.com')

    await navigateMarkdownLink({
      href: '#title',
      currentFile: 'C:\\docs\\a.md',
      content: '# Title',
      surface: 'wysiwyg',
      onScrollWysiwygHeading: onScroll,
    })
    expect(onScroll).toHaveBeenCalledWith(expect.objectContaining({ line: 1, text: 'Title' }))

    await navigateMarkdownLink({
      href: './sub/b.md#section-2',
      currentFile: 'C:\\docs\\a.md',
      content: '# Title',
      surface: 'wysiwyg',
    })
    expect(windowCreate).toHaveBeenCalledWith({
      workspaceRoot: null,
      filePath: 'C:\\docs\\sub\\b.md',
      anchor: 'section-2',
    })
  })
})

describe('recent clear and HTML/PNG exports', () => {
  it('clears recent items via recent-service', () => {
    storeBacking.set('recentItems', [{ path: 'C:\\a.md', kind: 'file', openedAt: 1 }])
    clearRecentItems()
    expect(storeBacking.get('recentItems')).toEqual([])
  })

  it('builds portable HTML without local file:// font URLs and exports HTML/PNG atomically', async () => {
    const htmlDoc = buildStandaloneHtmlDocument('<h1>Hi</h1>', 'Demo')
    expect(htmlDoc).not.toContain('file:///')
    expect(htmlDoc).toContain('max-width: 880px')

    const dir = await makeTempDir()
    const htmlPath = path.join(dir, 'demo.html')
    const pngPath = path.join(dir, 'demo.png')

    const htmlRes = await exportMarkdownToHtml(
      {} as BrowserWindow,
      { html: '<p>Hello HTML</p>', title: 'Demo', defaultFilename: 'demo' },
      {
        showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: htmlPath }),
        writeAtomic: writeBufferAtomically,
      },
    )
    expect(htmlRes.filePath).toBe(htmlPath)
    expect(await fs.readFile(htmlPath, 'utf-8')).toContain('Hello HTML')

    const fakePng = Buffer.from('fakepng')
    const pngRes = await exportMarkdownToPng(
      {} as BrowserWindow,
      { html: '<p>Hello PNG</p>', title: 'Demo', defaultFilename: 'demo' },
      {
        showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: pngPath }),
        renderPngBuffer: vi.fn().mockResolvedValue(fakePng),
        writeAtomic: writeBufferAtomically,
      },
    )
    expect(pngRes.filePath).toBe(pngPath)
    expect(await fs.readFile(pngPath)).toEqual(fakePng)
  })
})

describe('MenuBar Typora-style File menu', () => {
  it('shows recent files/folders, clear recent, save as, and PDF/HTML/PNG export submenu', async () => {
    const clearMock = vi.fn().mockResolvedValue({ success: true })
    const listMock = vi.fn().mockResolvedValue({
      success: true,
      data: [
        { path: 'C:\\notes\\readme.md', kind: 'file', openedAt: 2, exists: true },
        { path: 'C:\\workspace\\proj', kind: 'folder', openedAt: 1, exists: true },
      ],
    })
    ;(window as any).electronAPI = {
      recent: { list: listMock, clear: clearMock, record: vi.fn(), remove: vi.fn() },
      export: { pdf: vi.fn(), html: vi.fn(), png: vi.fn() },
    }

    render(React.createElement(MenuBar))
    fireEvent.click(screen.getByText('文件'))
    expect(screen.getByText('另存为…')).toBeTruthy()
    expect(screen.getByText('打开最近文档')).toBeTruthy()
    expect(screen.getByText('导出')).toBeTruthy()

    fireEvent.mouseEnter(screen.getByText('打开最近文档').parentElement!)
    await waitFor(() => expect(screen.getByText('readme.md')).toBeTruthy())
    expect(screen.getByText('proj')).toBeTruthy()
    fireEvent.click(screen.getByText('清除最近记录'))
    await waitFor(() => expect(clearMock).toHaveBeenCalledTimes(1))

    fireEvent.mouseEnter(screen.getByText('导出').parentElement!)
    expect(screen.getByText('PDF…')).toBeTruthy()
    expect(screen.getByText('HTML…')).toBeTruthy()
    expect(screen.getByText('图片 (PNG)…')).toBeTruthy()
  })
})

describe('Revision canonical baseline alignment', () => {
  it('promotes canonical WYSIWYG baseline on first edit to avoid spurious formatting hunks', () => {
    const file = 'C:\\notes\\table.md'
    const rawDisk = '| A | B |\n| - | - |\n| 1 | 2 |\n\n* item\n'
    const canonical = '| A   | B   |\n| --- | --- |\n| 1   | 2   |\n\n- item\n'
    const edited = '| A   | B   |\n| --- | --- |\n| 1   | 2   |\n\n- item\n\nNew line\n'

    useRevisionStore.getState().resetAll()
    useRevisionStore.getState().setTracking(file, true, rawDisk, canonical)
    const before = useRevisionStore.getState().getDocument(file)
    expect(before.snapshotContent).toBe(rawDisk)
    expect(buildDiffHunks(resolveEffectiveRevisionBaseline(before, rawDisk)!, rawDisk)).toHaveLength(0)

    useRevisionStore.getState().promoteCanonicalSnapshot(file)
    const after = useRevisionStore.getState().getDocument(file)
    const hunks = buildDiffHunks(resolveEffectiveRevisionBaseline(after, rawDisk)!, edited)
    expect(hunks).toHaveLength(1)
    expect(hunks[0].newText).toContain('New line')
  })

  it('clears pending canonical baseline when cleared for source-mode edits', () => {
    const file = 'C:\\notes\\raw.md'
    const rawDisk = '* item'
    const canonical = '- item'
    useRevisionStore.getState().resetAll()
    useRevisionStore.getState().setTracking(file, true, rawDisk, canonical)
    useRevisionStore.getState().clearPendingCanonicalSnapshot(file)
    const doc = useRevisionStore.getState().getDocument(file)
    expect(doc.pendingCanonicalSnapshot).toBeNull()
    expect(doc.snapshotContent).toBe(rawDisk)
  })

  it('clears revisionStore state when closing a file via fileStore.removeFile (including after acceptAll)', () => {
    const file = 'C:\\notes\\checklist.md'
    useRevisionStore.getState().resetAll()
    useRevisionStore.getState().setTracking(file, true, 'orig', 'orig-canon')
    useRevisionStore.getState().acceptAll(file, 'edited-and-accepted')
    expect(useRevisionStore.getState().getDocument(file).tracking).toBe(true)
    expect(useRevisionStore.getState().getDocument(file).pendingCanonicalSnapshot).toBeNull()

    useFileStore.setState({
      files: [{ path: file, name: 'checklist.md', size: 10, extension: '.md', lines: 1, encoding: 'utf8', active: true }],
      currentFile: file,
      mru: [file],
    })
    useEditorStore.setState({
      activeDocumentPath: file.replace(/\\/g, '/').toLowerCase(),
      documentSessions: {},
      isDirty: false,
    })

    useFileStore.getState().removeFile(file)
    const afterClose = useRevisionStore.getState().getDocument(file)
    expect(afterClose.tracking).toBe(false)
    expect(afterClose.snapshotContent).toBeNull()
    expect(afterClose.baselineOverrides).toEqual({})
  })
})
