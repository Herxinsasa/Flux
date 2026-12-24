import { BrowserWindow, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../shared/ipc-channels'
import type { IpcResponse } from '../../shared/types'
import type { GitHeadFileResult, PdfExportRequest, PdfExportResult } from '../../shared/revision-pdf'
import { saveReportFile } from '../services/export-service'
import { readGitHeadFile } from '../services/git-service'
import { exportMarkdownToHtml, exportMarkdownToPdf, exportMarkdownToPng } from '../services/pdf-export-service'

export function registerExportHandlers(): void {
  ipcMain.handle(
    IPC_CHANNELS.EXPORT_REPORT,
    async (
      _event,
      content: string,
      defaultName: string,
    ): Promise<IpcResponse<string | null>> => {
      try {
        const filePath = await saveReportFile(content, defaultName)
        return { success: true, data: filePath }
      } catch (err) {
        return { success: false, error: String(err) }
      }
    },
  )

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_PDF,
    async (
      event,
      request: PdfExportRequest,
    ): Promise<IpcResponse<PdfExportResult>> => {
      try {
        const win = BrowserWindow.fromWebContents(event.sender)
        const data = await exportMarkdownToPdf(win, request)
        return { success: true, data }
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_HTML,
    async (
      event,
      request: PdfExportRequest,
    ): Promise<IpcResponse<PdfExportResult>> => {
      try {
        const win = BrowserWindow.fromWebContents(event.sender)
        const data = await exportMarkdownToHtml(win, request)
        return { success: true, data }
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_PNG,
    async (
      event,
      request: PdfExportRequest,
    ): Promise<IpcResponse<PdfExportResult>> => {
      try {
        const win = BrowserWindow.fromWebContents(event.sender)
        const data = await exportMarkdownToPng(win, request)
        return { success: true, data }
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )

  ipcMain.handle(
    IPC_CHANNELS.GIT_READ_HEAD_FILE,
    async (
      _event,
      filePath: string,
    ): Promise<IpcResponse<GitHeadFileResult>> => {
      try {
        if (!filePath || typeof filePath !== 'string') {
          return { success: false, error: '无效的文件路径' }
        }
        const data = await readGitHeadFile(filePath)
        return { success: true, data }
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )
}
