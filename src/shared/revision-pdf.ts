/**
 * Shared IPC contract types for Git HEAD baseline reading and PDF export.
 */

export type GitHeadUnavailableReason =
  | 'not-repo'
  | 'untracked'
  | 'git-missing'
  | 'timeout'
  | 'error'

export interface GitHeadFileResult {
  available: boolean
  content?: string
  commit?: string
  reason?: GitHeadUnavailableReason
  message?: string
}

export interface PdfExportRequest {
  /** Sanitized HTML fragment with Mermaid blocks already converted to inline SVG. */
  html: string
  /** Document title shown in PDF metadata. */
  title: string
  /** Default filename offered by the native save dialog (e.g. `report.pdf`). */
  defaultFilename: string
  /** Optional source Markdown absolute path used to resolve local images. */
  baseFilePath?: string | null
  /** Non-fatal warnings captured during renderer pre-rendering (e.g. malformed Mermaid block). */
  warnings?: string[]
}

export interface PdfExportResult {
  filePath: string | null
  cancelled?: boolean
  warnings?: string[]
}
