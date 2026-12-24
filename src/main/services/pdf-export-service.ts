import { BrowserWindow, dialog } from 'electron'
import crypto from 'crypto'
import fs from 'fs/promises'
import { existsSync } from 'fs'
import os from 'os'
import path from 'path'
import { pathToFileURL } from 'url'
import log from '../logger'
import type { PdfExportRequest, PdfExportResult } from '../../shared/revision-pdf'

const PDF_RENDER_TIMEOUT_MS = 20_000

/** Resolve a bundled font file URL for consistent PDF output on any machine. */
export function resolveBundledFontUrl(fileName: string): string | null {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'fonts', fileName),
    path.join(__dirname, '../../src/renderer/src/assets/fonts', fileName),
    path.join(process.cwd(), 'src/renderer/src/assets/fonts', fileName),
  ]
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return pathToFileURL(candidate).href
    }
  }
  return null
}

/** Resolve bundled HarmonyOS Sans SC font file URL for consistent PDF output on any machine. */
export function resolveBundledPdfFontUrl(): string | null {
  return resolveBundledFontUrl('HarmonyOS_Sans_SC_Regular.ttf')
}

/** Resolve bundled Geist Mono font file URL for crisp code blocks in exported PDFs. */
export function resolveBundledPdfMonoFontUrl(): string | null {
  return resolveBundledFontUrl('GeistMono-Regular.woff2')
}

/** Resolve bundled Inter font file URL for crisp Latin/numeric glyphs in exported PDFs. */
export function resolveBundledPdfLatinFontUrl(): string | null {
  return resolveBundledFontUrl('Inter-Regular.woff2')
}

/** Resolve bundled HarmonyOS Sans SC Bold font file URL for crisp headings in exported PDFs. */
export function resolveBundledPdfBoldFontUrl(): string | null {
  return resolveBundledFontUrl('HarmonyOS_Sans_SC_Bold.ttf')
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Build a clean light-theme print document for PDF generation.
 * Uses rounded sans/mono stacks and print break guards to avoid clipped code/tables/diagrams.
 */
export function buildPdfPrintDocument(
  html: string,
  title: string,
  bundledFontUrl: string | null = resolveBundledPdfFontUrl(),
  bundledMonoFontUrl: string | null = resolveBundledPdfMonoFontUrl(),
): string {
  const safeTitle = escapeHtml(title || 'Flux Document')
  const bundledLatinUrl = resolveBundledPdfLatinFontUrl()
  const bundledBoldUrl = resolveBundledPdfBoldFontUrl()
  const bodyFontFormat = bundledFontUrl?.toLowerCase().endsWith('.otf') ? 'opentype' : 'truetype'
  const fontFaceCss = [
    bundledLatinUrl
      ? `@font-face {
      font-family: 'Inter';
      src: url('${escapeHtml(bundledLatinUrl)}') format('woff2');
      font-weight: 400;
      font-style: normal;
      font-display: swap;
    }`
      : '',
    bundledFontUrl
      ? `@font-face {
      font-family: 'HarmonyOS Sans SC';
      src: url('${escapeHtml(bundledFontUrl)}') format('${bodyFontFormat}');
      font-weight: 400;
      font-style: normal;
      font-display: swap;
    }`
      : '',
    bundledBoldUrl
      ? `@font-face {
      font-family: 'HarmonyOS Sans SC';
      src: url('${escapeHtml(bundledBoldUrl)}') format('truetype');
      font-weight: 600 700;
      font-style: normal;
      font-display: swap;
    }`
      : '',
    bundledMonoFontUrl
      ? `@font-face {
      font-family: 'Geist Mono';
      src: url('${escapeHtml(bundledMonoFontUrl)}') format('woff2');
      font-weight: 400;
      font-style: normal;
      font-display: swap;
    }`
      : '',
  ]
    .filter(Boolean)
    .join('\n')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${safeTitle}</title>
  <style>
    ${fontFaceCss}
    @page {
      size: A4;
      margin: 16mm 14mm;
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #1f2329;
      font-family: 'Inter', 'HarmonyOS Sans SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', system-ui, -apple-system, sans-serif;
      font-size: 14px;
      line-height: 1.75;
      -webkit-font-smoothing: antialiased;
    }
    h1, h2, h3, h4, h5, h6 {
      color: #111827;
      font-weight: 600;
      line-height: 1.35;
      margin: 1.35em 0 0.55em;
      break-after: avoid;
      page-break-after: avoid;
    }
    h1 { font-size: 24px; border-bottom: 1px solid #e5e7eb; padding-bottom: 6px; }
    h2 { font-size: 20px; border-bottom: 1px solid #f0f2f5; padding-bottom: 4px; }
    h3 { font-size: 17px; }
    p, ul, ol, blockquote, table, pre {
      margin: 0 0 0.9em;
    }
    ul, ol { padding-left: 1.5em; }
    blockquote {
      padding: 6px 14px;
      border-left: 3px solid #d0d7de;
      color: #525965;
      background: #f7f8fa;
      border-radius: 0 6px 6px 0;
    }
    code {
      font-family: 'Geist Mono', 'HarmonyOS Sans SC', 'JetBrains Mono', 'SF Mono', 'PingFang SC', 'Microsoft YaHei UI', monospace;
      font-size: 0.9em;
      background: #f3f4f6;
      padding: 1px 5px;
      border-radius: 4px;
    }
    pre {
      background: #f4f5f7;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      padding: 12px 14px;
      overflow: hidden;
      white-space: pre-wrap;
      word-break: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    pre code {
      background: transparent;
      padding: 0;
      font-size: 12.5px;
      line-height: 1.6;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      break-inside: auto;
    }
    thead { display: table-header-group; }
    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th, td {
      border: 1px solid #d0d7de;
      padding: 7px 10px;
      text-align: left;
      font-size: 13px;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    th {
      background: #f3f4f6;
      font-weight: 600;
    }
    ul.contains-task-list {
      list-style: none;
      padding-left: 0.4em;
    }
    .task-list-item {
      list-style: none;
    }
    .task-list-item-checkbox {
      margin-right: 6px;
      accent-color: #0f6fff;
    }
    .footnotes {
      margin-top: 24px;
      padding-top: 12px;
      border-top: 1px solid #e5e7eb;
      font-size: 12.5px;
      color: #4b5563;
    }
    .markdown-toc {
      margin: 12px 0 18px;
      padding: 10px 14px;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      background: #f9fafb;
    }
    .markdown-toc ul {
      list-style: none;
      padding-left: 14px;
      margin: 4px 0;
    }
    img {
      max-width: 100%;
      height: auto;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .mermaid-block {
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      padding: 12px;
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .mermaid-block svg {
      max-width: 100%;
      height: auto;
    }
    .markdown-frontmatter-meta-block {
      font-size: 12px;
      color: #6b7280;
      background: #f9fafb;
    }
    .markdown-align-left { text-align: left; }
    .markdown-align-center { text-align: center; }
    .markdown-align-right { text-align: right; }
    a { color: #0969da; text-decoration: none; }
    hr {
      border: 0;
      border-top: 1px solid #e5e7eb;
      margin: 1.4em 0;
    }
  </style>
</head>
<body>
${html}
</body>
</html>`
}

export interface PdfExportDeps {
  showSaveDialog?: (win: BrowserWindow, options: Electron.SaveDialogOptions) => Promise<Electron.SaveDialogReturnValue>
  renderPdfBuffer?: (printDocHtml: string, timeoutMs: number) => Promise<Buffer>
  renderPngBuffer?: (docHtml: string, timeoutMs: number) => Promise<Buffer>
  writeAtomic?: (targetPath: string, data: Buffer) => Promise<void>
  checkLocalFileExists?: (absPath: string) => Promise<boolean>
}

/**
 * Build a portable standalone HTML document (no local `file://` font URLs so sharing works everywhere).
 */
export function buildStandaloneHtmlDocument(html: string, title: string): string {
  const baseDoc = buildPdfPrintDocument(html, title, null, null).replace(
    /@font-face\s*\{[^}]*\}\s*/g,
    '',
  )
  const webLayoutCss = `
    html, body {
      background: #ffffff;
    }
    body {
      max-width: 880px;
      margin: 0 auto;
      padding: 40px 32px 64px;
    }
    @media (max-width: 640px) {
      body { padding: 24px 18px 48px; }
    }
  </style>`
  return baseDoc.replace('</style>', webLayoutCss)
}

function withSubTimeout<T>(promise: Promise<T>, subTimeoutMs: number, message: string): Promise<T> {
  let subTimer: NodeJS.Timeout | undefined
  const guard = new Promise<never>((_, reject) => {
    subTimer = setTimeout(() => reject(new Error(message)), subTimeoutMs)
  })
  return Promise.race([promise, guard]).finally(() => {
    if (subTimer) clearTimeout(subTimer)
  })
}

async function defaultRenderPngBuffer(docHtml: string, timeoutMs: number): Promise<Buffer> {
  const tempHtmlPath = path.join(os.tmpdir(), `flux-png-render-${crypto.randomUUID()}.html`)
  let renderWindow: BrowserWindow | null = null
  let timer: NodeJS.Timeout | undefined
  let debuggerAttached = false
  try {
    await fs.writeFile(tempHtmlPath, docHtml, 'utf-8')
    renderWindow = new BrowserWindow({
      width: 960,
      height: 800,
      show: false,
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
        backgroundThrottling: false,
      },
    })
    const win = renderWindow
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('PNG 渲染超时，请检查文档中的图片或图表后重试'))
      }, timeoutMs)
    })

    const paintPromise = new Promise<void>((resolve) => {
      win.webContents.once('paint', () => resolve())
    })

    const renderPromise = (async () => {
      await win.loadFile(tempHtmlPath)
      // Wait for at least one offscreen paint frame (bounded at 350ms so blank/static docs never stall).
      await Promise.race([
        paintPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 350)),
      ])

      let contentHeight = 800
      try {
        win.webContents.debugger.attach('1.3')
        debuggerAttached = true
        const cdpShot = await withSubTimeout(
          (async () => {
            const metrics = (await win.webContents.debugger.sendCommand(
              'Page.getLayoutMetrics',
            )) as {
              cssContentSize?: { height?: number }
              contentSize?: { height?: number }
            }
            const measured =
              metrics?.cssContentSize?.height ?? metrics?.contentSize?.height ?? 800
            contentHeight = Math.max(100, Math.min(24000, Math.ceil(measured)))
            return (await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
              format: 'png',
              captureBeyondViewport: true,
              fromSurface: true,
              clip: {
                x: 0,
                y: 0,
                width: 960,
                height: contentHeight,
                scale: 2,
              },
            })) as { data?: string }
          })(),
          6000,
          'PNG CDP capture timed out',
        )
        if (cdpShot?.data) {
          return Buffer.from(cdpShot.data, 'base64')
        }
      } catch (dbgErr) {
        log.warn(`PNG CDP capture failed, falling back to capturePage: ${String(dbgErr)}`)
        if (debuggerAttached && !win.isDestroyed()) {
          try {
            win.webContents.debugger.detach()
          } catch {
            /* ignore */
          }
          debuggerAttached = false
        }
      }

      if (!win.isDestroyed()) {
        const fallbackHeight = Math.max(100, Math.min(contentHeight, 12000))
        win.setSize(960, fallbackHeight)
        await new Promise((resolve) => setTimeout(resolve, 180))
      }
      const image = await win.webContents.capturePage()
      return image.toPNG()
    })()
    renderPromise.catch(() => undefined)

    return await Promise.race([renderPromise, timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
    if (debuggerAttached && renderWindow && !renderWindow.isDestroyed()) {
      try {
        renderWindow.webContents.debugger.detach()
      } catch {
        /* ignore */
      }
    }
    if (renderWindow && !renderWindow.isDestroyed()) {
      renderWindow.destroy()
    }
    await fs.unlink(tempHtmlPath).catch(() => undefined)
  }
}

async function defaultFileExists(absPath: string): Promise<boolean> {
  try {
    await fs.access(absPath)
    return true
  } catch {
    return false
  }
}

/**
 * Inspect `<img src="...">` entries for local `file://` and `flux-local://` URLs
 * and return non-fatal warnings for any missing/unreadable files.
 */
export async function collectMissingLocalImageWarnings(
  html: string,
  checkExists: (absPath: string) => Promise<boolean> = defaultFileExists,
): Promise<string[]> {
  const warnings: string[] = []
  const imgSrcRegex = /<img\b[^>]*\bsrc=["']([^"']+)["']/gi
  let match: RegExpExecArray | null
  while ((match = imgSrcRegex.exec(html)) !== null) {
    const rawSrc = match[1].trim()
    let localPath: string | null = null
    if (/^flux-local:\/\//i.test(rawSrc)) {
      try {
        const parsed = new URL(rawSrc)
        const decoded = parsed.searchParams.get('path') ?? ''
        if (decoded) localPath = decoded
      } catch {
        warnings.push(`图片地址无效，已保留占位：${rawSrc}`)
        continue
      }
    } else if (/^file:\/\//i.test(rawSrc)) {
      try {
        const parsed = new URL(rawSrc)
        let pathname = decodeURIComponent(parsed.pathname)
        if (/^\/[A-Za-z]:/.test(pathname)) pathname = pathname.slice(1)
        localPath = pathname
      } catch {
        warnings.push(`图片地址无效，已保留占位：${rawSrc}`)
        continue
      }
    }
    if (localPath && !(await checkExists(localPath))) {
      warnings.push(`本地图片未找到，已保留占位：${path.basename(localPath)}`)
    }
  }
  return warnings
}

export async function writeBufferAtomically(targetPath: string, data: Buffer): Promise<void> {
  const dir = path.dirname(targetPath)
  const tempPath = path.join(dir, `.flux-pdf-${crypto.randomUUID()}.tmp`)
  try {
    await fs.writeFile(tempPath, data)
    await fs.rename(tempPath, targetPath)
  } catch (err) {
    await fs.unlink(tempPath).catch(() => undefined)
    throw err
  }
}

async function defaultRenderPdfBuffer(printDocHtml: string, timeoutMs: number): Promise<Buffer> {
  const tempHtmlPath = path.join(os.tmpdir(), `flux-pdf-render-${crypto.randomUUID()}.html`)
  await fs.writeFile(tempHtmlPath, printDocHtml, 'utf-8')

  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
    },
  })

  let timer: NodeJS.Timeout | undefined
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('PDF 渲染超时，请检查文档中的图片或图表后重试'))
      }, timeoutMs)
    })

    const renderPromise = (async () => {
      await printWindow.loadFile(tempHtmlPath)
      return printWindow.webContents.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
        pageSize: 'A4',
      })
    })()
    // Prevent unhandled rejection if the window is destroyed after timeout fires.
    renderPromise.catch(() => undefined)

    return await Promise.race([renderPromise, timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
    if (!printWindow.isDestroyed()) {
      printWindow.destroy()
    }
    await fs.unlink(tempHtmlPath).catch(() => undefined)
  }
}

export async function exportMarkdownToPdf(
  parentWindow: BrowserWindow | null,
  request: PdfExportRequest,
  deps: PdfExportDeps = {},
): Promise<PdfExportResult> {
  if (!request || typeof request.html !== 'string' || typeof request.defaultFilename !== 'string') {
    throw new Error('无效的 PDF 导出参数')
  }
  const win = parentWindow ?? BrowserWindow.getFocusedWindow()
  if (!win) {
    throw new Error('没有可用窗口')
  }

  const showSaveDialog = deps.showSaveDialog ?? ((w, opts) => dialog.showSaveDialog(w, opts))
  const saveResult = await showSaveDialog(win, {
    title: '导出为 PDF',
    defaultPath: /\.pdf$/i.test(request.defaultFilename)
      ? request.defaultFilename
      : `${request.defaultFilename}.pdf`,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })

  if (saveResult.canceled || !saveResult.filePath) {
    return { filePath: null, cancelled: true, warnings: request.warnings }
  }

  const imageWarnings = await collectMissingLocalImageWarnings(
    request.html,
    deps.checkLocalFileExists,
  )
  const mergedWarnings = [...(request.warnings ?? []), ...imageWarnings]

  const printDocHtml = buildPdfPrintDocument(request.html, request.title)
  const renderPdfBuffer = deps.renderPdfBuffer ?? defaultRenderPdfBuffer
  const writeAtomic = deps.writeAtomic ?? writeBufferAtomically

  const pdfBuffer = await renderPdfBuffer(printDocHtml, PDF_RENDER_TIMEOUT_MS)
  await writeAtomic(saveResult.filePath, pdfBuffer)
  log.info('PDF exported to:', saveResult.filePath)
  return {
    filePath: saveResult.filePath,
    warnings: mergedWarnings.length > 0 ? mergedWarnings : undefined,
  }
}

export async function exportMarkdownToHtml(
  parentWindow: BrowserWindow | null,
  request: PdfExportRequest,
  deps: PdfExportDeps = {},
): Promise<PdfExportResult> {
  if (!request || typeof request.html !== 'string' || typeof request.defaultFilename !== 'string') {
    throw new Error('无效的 HTML 导出参数')
  }
  const win = parentWindow ?? BrowserWindow.getFocusedWindow()
  if (!win) {
    throw new Error('没有可用窗口')
  }

  const showSaveDialog = deps.showSaveDialog ?? ((w, opts) => dialog.showSaveDialog(w, opts))
  const saveResult = await showSaveDialog(win, {
    title: '导出为 HTML',
    defaultPath: /\.html?$/i.test(request.defaultFilename)
      ? request.defaultFilename
      : `${request.defaultFilename}.html`,
    filters: [{ name: 'HTML 文档', extensions: ['html', 'htm'] }],
  })

  if (saveResult.canceled || !saveResult.filePath) {
    return { filePath: null, cancelled: true, warnings: request.warnings }
  }

  const imageWarnings = await collectMissingLocalImageWarnings(
    request.html,
    deps.checkLocalFileExists,
  )
  const mergedWarnings = [...(request.warnings ?? []), ...imageWarnings]

  const htmlDoc = buildStandaloneHtmlDocument(request.html, request.title)
  const writeAtomic = deps.writeAtomic ?? writeBufferAtomically
  await writeAtomic(saveResult.filePath, Buffer.from(htmlDoc, 'utf-8'))
  log.info('HTML exported to:', saveResult.filePath)
  return {
    filePath: saveResult.filePath,
    warnings: mergedWarnings.length > 0 ? mergedWarnings : undefined,
  }
}

export async function exportMarkdownToPng(
  parentWindow: BrowserWindow | null,
  request: PdfExportRequest,
  deps: PdfExportDeps = {},
): Promise<PdfExportResult> {
  if (!request || typeof request.html !== 'string' || typeof request.defaultFilename !== 'string') {
    throw new Error('无效的图片导出参数')
  }
  const win = parentWindow ?? BrowserWindow.getFocusedWindow()
  if (!win) {
    throw new Error('没有可用窗口')
  }

  const showSaveDialog = deps.showSaveDialog ?? ((w, opts) => dialog.showSaveDialog(w, opts))
  const saveResult = await showSaveDialog(win, {
    title: '导出为图片 (PNG)',
    defaultPath: /\.png$/i.test(request.defaultFilename)
      ? request.defaultFilename
      : `${request.defaultFilename}.png`,
    filters: [{ name: 'PNG 图片', extensions: ['png'] }],
  })

  if (saveResult.canceled || !saveResult.filePath) {
    return { filePath: null, cancelled: true, warnings: request.warnings }
  }

  const imageWarnings = await collectMissingLocalImageWarnings(
    request.html,
    deps.checkLocalFileExists,
  )
  const mergedWarnings = [...(request.warnings ?? []), ...imageWarnings]

  const docHtml = buildPdfPrintDocument(request.html, request.title).replace(
    '</style>',
    `
    html, body { background: #ffffff; }
    body { max-width: 960px; margin: 0 auto; padding: 36px 40px 48px; }
  </style>`,
  )
  const renderPngBuffer = deps.renderPngBuffer ?? defaultRenderPngBuffer
  const writeAtomic = deps.writeAtomic ?? writeBufferAtomically

  const pngBuffer = await renderPngBuffer(docHtml, PDF_RENDER_TIMEOUT_MS)
  await writeAtomic(saveResult.filePath, pngBuffer)
  log.info('PNG exported to:', saveResult.filePath)
  return {
    filePath: saveResult.filePath,
    warnings: mergedWarnings.length > 0 ? mergedWarnings : undefined,
  }
}
