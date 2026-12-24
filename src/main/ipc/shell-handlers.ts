import { ipcMain, shell } from 'electron'
import { IPC_CHANNELS } from '../../shared/ipc-channels'
import type { IpcResponse } from '../../shared/types'

function isAllowedExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'mailto:') return true
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return Boolean(parsed.hostname)
    }
    return false
  } catch {
    return false
  }
}

export function registerShellHandlers(): void {
  ipcMain.handle(
    IPC_CHANNELS.SHELL_OPEN_EXTERNAL,
    async (_event, url: string): Promise<IpcResponse<null>> => {
      try {
        const trimmed = typeof url === 'string' ? url.trim() : ''
        if (!trimmed || !isAllowedExternalUrl(trimmed)) {
          return { success: false, error: 'Invalid URL' }
        }
        await shell.openExternal(trimmed)
        return { success: true, data: null }
      } catch (err) {
        return { success: false, error: String(err) }
      }
    },
  )
}
