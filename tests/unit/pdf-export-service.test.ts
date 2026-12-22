import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: { getFocusedWindow: vi.fn() },
  dialog: { showSaveDialog: vi.fn() },
}))

import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import type { BrowserWindow } from 'electron'
import {
  buildPdfPrintDocument,
  collectMissingLocalImageWarnings,
  exportMarkdownToPdf,
  writeBufferAtomically,
} from '../../src/main/services/pdf-export-service'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flux-pdf-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('pdf-export-service (TC-008)', () => {
  it('builds a light-theme print document with escaped title, rounded fonts, and print break guards', () => {
    const html = buildPdfPrintDocument(
      '<h1>Hello</h1><pre><code>x</code></pre>',
      '<script>alert(1)</script>',
      'file:///app/fonts/HarmonyOS_Sans_SC_Regular.ttf',
      'file:///app/fonts/GeistMono-Regular.woff2',
    )
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('background: #ffffff')
    expect(html).toContain('break-inside: avoid')
    expect(html).toContain('break-after: avoid')
    expect(html).toContain('Geist Mono')
    expect(html).toContain("src: url('file:///app/fonts/HarmonyOS_Sans_SC_Regular.ttf')")
    expect(html).toContain("src: url('file:///app/fonts/GeistMono-Regular.woff2') format('woff2')")
  })

  it('returns cancelled=true when the save dialog is cancelled without invoking renderer', async () => {
    const renderPdfBuffer = vi.fn()
    const writeAtomic = vi.fn()
    const res = await exportMarkdownToPdf(
      {} as BrowserWindow,
      { html: '<p>ok</p>', title: 'Doc', defaultFilename: 'doc.pdf' },
      {
        showSaveDialog: vi.fn().mockResolvedValue({ canceled: true, filePath: undefined }),
        renderPdfBuffer,
        writeAtomic,
      },
    )
    expect(res).toEqual({ filePath: null, cancelled: true, warnings: undefined })
    expect(renderPdfBuffer).not.toHaveBeenCalled()
    expect(writeAtomic).not.toHaveBeenCalled()
  })

  it('writes PDF atomically and forwards non-fatal warnings on success', async () => {
    const dir = await makeTempDir()
    const target = path.join(dir, 'out.pdf')
    const pdfData = Buffer.from('%PDF-1.4 fake pdf')
    const res = await exportMarkdownToPdf(
      {} as BrowserWindow,
      {
        html: '<p>hello</p>',
        title: 'Doc',
        defaultFilename: 'doc',
        warnings: ['第 1 个 Mermaid 图表语法有误，已保留源码导出'],
      },
      {
        showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: target }),
        renderPdfBuffer: vi.fn().mockResolvedValue(pdfData),
        writeAtomic: writeBufferAtomically,
      },
    )
    expect(res.filePath).toBe(target)
    expect(res.warnings).toHaveLength(1)
    const written = await fs.readFile(target)
    expect(written.equals(pdfData)).toBe(true)
  })

  it('cleans up temp files and leaves no half-written output on render timeout or write error', async () => {
    const dir = await makeTempDir()
    const target = path.join(dir, 'fail.pdf')
    await expect(
      exportMarkdownToPdf(
        {} as BrowserWindow,
        { html: '<p>hello</p>', title: 'Doc', defaultFilename: 'fail.pdf' },
        {
          showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: target }),
          renderPdfBuffer: vi.fn().mockRejectedValue(new Error('PDF 渲染超时')),
        },
      ),
    ).rejects.toThrow('PDF 渲染超时')

    const entries = await fs.readdir(dir)
    expect(entries).toHaveLength(0)
  })

  it('collects non-fatal warnings for missing flux-local and file images during export', async () => {
    const html = '<img src="flux-local://file?path=C%3A%5Cnotes%5Cmissing.png"><img src="file:///C:/notes/ok.png">'
    const warnings = await collectMissingLocalImageWarnings(html, async (absPath) =>
      absPath.includes('ok.png'),
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('missing.png')

    const dir = await makeTempDir()
    const target = path.join(dir, 'UPPER.PDF')
    const showSaveDialog = vi.fn().mockResolvedValue({ canceled: false, filePath: target })
    const res = await exportMarkdownToPdf(
      {} as BrowserWindow,
      { html, title: 'ImgDoc', defaultFilename: 'UPPER.PDF' },
      {
        showSaveDialog,
        renderPdfBuffer: vi.fn().mockResolvedValue(Buffer.from('%PDF')),
        writeAtomic: writeBufferAtomically,
        checkLocalFileExists: async () => false,
      },
    )
    expect(showSaveDialog.mock.calls[0][1].defaultPath).toBe('UPPER.PDF')
    expect(res.warnings?.length).toBe(2)
  })
})
