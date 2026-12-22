import { useId } from 'react'

const CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.css',
  '.scss',
  '.html',
  '.vue',
  '.svelte',
  '.sh',
  '.ps1',
  '.sql',
])

const DATA_EXTENSIONS = new Set(['.json', '.jsonc', '.yaml', '.yml', '.toml', '.xml'])

export function MacFolderIcon({ open = false, size = 16 }: { open?: boolean; size?: number }) {
  const uid = useId()
  const backGradId = `mac-folder-back-${uid}`
  const frontGradId = `mac-folder-front-${uid}`

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="shrink-0 flux-mac-folder-icon"
    >
      <defs>
        <linearGradient id={backGradId} x1="10" y1="3" x2="10" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#65B8FF" />
          <stop offset="100%" stopColor="#3B93E8" />
        </linearGradient>
        <linearGradient id={frontGradId} x1="10" y1="6.5" x2="10" y2="17.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#85CCFF" />
          <stop offset="100%" stopColor="#49A4F8" />
        </linearGradient>
      </defs>
      {/* Folder back + tab */}
      <path
        d="M2.2 5.2C2.2 4.1 3.1 3.2 4.2 3.2H7.6C8.2 3.2 8.75 3.48 9.1 3.96L9.9 5.05C10.1 5.32 10.42 5.48 10.76 5.48H15.8C16.9 5.48 17.8 6.38 17.8 7.48V15.2C17.8 16.3 16.9 17.2 15.8 17.2H4.2C3.1 17.2 2.2 16.3 2.2 15.2V5.2Z"
        fill={`url(#${backGradId})`}
      />
      {/* Front flap (slightly open/tilted when expanded) */}
      {open ? (
        <>
          <rect x="3.5" y="6.6" width="13" height="2.2" rx="1" fill="#EAF5FF" fillOpacity="0.88" />
          <path
            d="M1.7 9.1C1.58 8.32 2.18 7.62 2.97 7.62H17.03C17.82 7.62 18.42 8.32 18.3 9.1L17.42 15.65C17.29 16.54 16.53 17.2 15.63 17.2H4.37C3.47 17.2 2.71 16.54 2.58 15.65L1.7 9.1Z"
            fill={`url(#${frontGradId})`}
          />
          <path
            d="M2.85 8.15H17.15"
            stroke="#FFFFFF"
            strokeOpacity="0.45"
            strokeWidth="0.7"
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          <rect
            x="2.2"
            y="6.8"
            width="15.6"
            height="10.4"
            rx="2"
            fill={`url(#${frontGradId})`}
          />
          <path
            d="M3.2 7.35H16.8"
            stroke="#FFFFFF"
            strokeOpacity="0.42"
            strokeWidth="0.7"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  )
}

export function MacFileIcon({ extension, size = 16 }: { extension: string; size?: number }) {
  const ext = (extension || '').toLowerCase()
  const isMd = ext === '.md' || ext === '.markdown'
  const isData = DATA_EXTENSIONS.has(ext)
  const isCode = CODE_EXTENSIONS.has(ext)
  const isCsv = ext === '.csv'

  const accentColor = isMd
    ? '#3B82F6'
    : isData
      ? '#D97706'
      : isCode
        ? '#0EA5E9'
        : isCsv
          ? '#10B981'
          : 'var(--text-tertiary)'

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="shrink-0 flux-mac-file-icon"
    >
      {/* Crisp macOS sheet silhouette with folded top-right dog-ear */}
      <path
        d="M4.5 2.4H12.2L16.3 6.5V16.4C16.3 17.28 15.58 18 14.7 18H4.5C3.62 18 2.9 17.28 2.9 16.4V4C2.9 3.12 3.62 2.4 4.5 2.4Z"
        fill="var(--mac-file-fill, var(--bg-card))"
        stroke="var(--mac-file-stroke, var(--border-visible))"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />
      <path
        d="M12.1 2.55V5.7C12.1 6.2 12.5 6.6 13 6.6H16.15"
        fill="var(--mac-file-fold, var(--hover))"
        stroke="var(--mac-file-stroke, var(--border-visible))"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />

      {isMd ? (
        <>
          {/* Clean minimalist Markdown M-mark */}
          <path
            d="M5.7 13.7V9.3L7.55 11.45L9.4 9.3V13.7"
            stroke={accentColor}
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12.55 9.4V13.4M12.55 13.4L11.2 12.05M12.55 13.4L13.9 12.05"
            stroke={accentColor}
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : isData ? (
        <>
          {/* Braces glyph for JSON/YAML/Config */}
          <path
            d="M7.8 9.2C7.1 9.2 6.8 9.6 6.8 10.2V10.8C6.8 11.2 6.5 11.5 6.1 11.5C6.5 11.5 6.8 11.8 6.8 12.2V12.8C6.8 13.4 7.1 13.8 7.8 13.8"
            stroke={accentColor}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M11.4 9.2C12.1 9.2 12.4 9.6 12.4 10.2V10.8C12.4 11.2 12.7 11.5 13.1 11.5C12.7 11.5 12.4 11.8 12.4 12.2V12.8C12.4 13.4 12.1 13.8 11.4 13.8"
            stroke={accentColor}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </>
      ) : isCode ? (
        <>
          {/* Chevrons glyph for source code */}
          <path
            d="M7.6 9.6L5.8 11.5L7.6 13.4"
            stroke={accentColor}
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M11.6 9.6L13.4 11.5L11.6 13.4"
            stroke={accentColor}
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M10.1 9.2L9.1 13.8"
            stroke={accentColor}
            strokeWidth="1.15"
            strokeLinecap="round"
          />
        </>
      ) : isCsv ? (
        <>
          <rect x="5.8" y="9.2" width="7.6" height="4.8" rx="0.8" stroke={accentColor} strokeWidth="1.15" />
          <path d="M5.8 11.1H13.4M9.6 9.2V14" stroke={accentColor} strokeWidth="1.05" />
        </>
      ) : (
        <>
          <path
            d="M5.8 9.6H13.2M5.8 12.1H13.2M5.8 14.5H10.4"
            stroke={accentColor}
            strokeOpacity="0.72"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  )
}
