import {
  AUTO_COMPRESS_HISTORY_CHARS,
  AUTO_COMPRESS_MESSAGE_COUNT,
  MAX_HISTORY_HOT_MESSAGES,
  WORKING_SUMMARY_MAX_CHARS,
} from './context-budget'

export interface CompressibleMessage {
  id: string
  role: 'user' | 'ai'
  content: string
  reasoningContent?: string
}

export function historyCharCount(messages: CompressibleMessage[]): number {
  return messages.reduce(
    (sum, m) => sum + m.content.length + (m.reasoningContent?.length ?? 0),
    0,
  )
}

export function shouldAutoCompress(
  messages: CompressibleMessage[],
  autoEnabled: boolean,
  alreadyCompressedUpToId?: string | null,
): boolean {
  if (!autoEnabled || messages.length === 0) return false
  const apiMessages = messages.filter((m) => m.role === 'user' || m.role === 'ai')
  let activeWindow = apiMessages
  if (alreadyCompressedUpToId) {
    const cursorIdx = apiMessages.findIndex((m) => m.id === alreadyCompressedUpToId)
    if (cursorIdx >= 0) {
      activeWindow = apiMessages.slice(cursorIdx + 1)
    }
  }
  if (activeWindow.length > AUTO_COMPRESS_MESSAGE_COUNT) return true
  return historyCharCount(activeWindow) > AUTO_COMPRESS_HISTORY_CHARS
}

/** Keep the most recent N user/ai messages when a working summary is active. */
export function selectHotHistory(
  messages: CompressibleMessage[],
  hotCount = MAX_HISTORY_HOT_MESSAGES,
): CompressibleMessage[] {
  const api = messages.filter((m) => m.role === 'user' || m.role === 'ai')
  if (api.length <= hotCount) return api
  return api.slice(-hotCount)
}

function uniqueLatestLines(lines: string[], max: number): string[] {
  const seen = new Set<string>()
  const reversed: string[] = []
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = lines[i]!.trim()
    if (!t || seen.has(t)) continue
    seen.add(t)
    reversed.push(t)
    if (reversed.length >= max) break
  }
  return reversed.reverse()
}

function extractFromContent(content: string): string[] {
  const lines: string[] = []
  for (const m of content.matchAll(/^#{1,3}\s+(.+)$/gm)) {
    lines.push(`- ${m[1]!.trim()}`)
  }
  for (const m of content.matchAll(/\*\*([^*]{4,120})\*\*/g)) {
    lines.push(`- ${m[1]!.trim()}`)
  }
  for (const m of content.matchAll(/\bL\d+(?:-\d+)?\b/g)) {
    lines.push(`- 行号 ${m[0]}`)
  }
  for (const m of content.matchAll(/\b(ERROR|WARN(?:ING)?|FATAL|Exception|timeout)\b[^\n]{0,80}/gi)) {
    lines.push(`- ${m[0].trim()}`)
  }
  return lines
}

function parseExistingSummary(existingSummary?: string | null): {
  firstQuestionLine: string | null
  bullets: string[]
  otherLines: string[]
} {
  if (!existingSummary?.trim()) {
    return { firstQuestionLine: null, bullets: [], otherLines: [] }
  }
  let firstQuestionLine: string | null = null
  const bullets: string[] = []
  const otherLines: string[] = []
  for (const rawLine of existingSummary.split('\n')) {
    const line = rawLine.trim()
    if (
      !line ||
      line === '要点：' ||
      line.startsWith('… [summary truncated]') ||
      line.startsWith('… [older summary omitted]')
    ) {
      continue
    }
    if (line.startsWith('用户首问：')) {
      if (!firstQuestionLine) firstQuestionLine = line
    } else if (line.startsWith('- ')) {
      bullets.push(line)
    } else {
      otherLines.push(line)
    }
  }
  return { firstQuestionLine, bullets, otherLines }
}

function clampSummaryPreservingNewest(
  headerLines: string[],
  bulletLines: string[],
  maxChars: number,
): string {
  const header = headerLines.join('\n').trim()
  const fullParts: string[] = []
  if (header) fullParts.push(header)
  if (bulletLines.length > 0) {
    fullParts.push('要点：', ...bulletLines)
  }
  const full = fullParts.join('\n').trim()
  if (full.length <= maxChars) return full

  const marker = '… [older summary omitted]'
  const prefix = header ? `${header}\n要点：\n${marker}\n` : `要点：\n${marker}\n`
  const budgetForBullets = maxChars - prefix.length
  if (budgetForBullets <= 0) {
    return full.slice(0, maxChars)
  }

  // Keep the newest bullets that fit within budget
  const keptReversed: string[] = []
  let used = 0
  for (let i = bulletLines.length - 1; i >= 0; i--) {
    const line = bulletLines[i]!
    const addLen = line.length + (keptReversed.length > 0 ? 1 : 0)
    if (used + addLen > budgetForBullets) break
    keptReversed.push(line)
    used += addLen
  }
  if (keptReversed.length === 0 && bulletLines.length > 0) {
    const newest = bulletLines[bulletLines.length - 1]!
    return `${prefix}${newest.slice(0, budgetForBullets)}`.trim()
  }
  return `${prefix}${keptReversed.reverse().join('\n')}`.trim()
}

/**
 * Incremental rule-based compression (no extra LLM call).
 * Only newly cooled messages after `alreadyCompressedUpToId` are extracted,
 * deduplicated, and merged while prioritizing the newest summary points.
 */
export function buildWorkingSummary(
  messages: CompressibleMessage[],
  existingSummary?: string | null,
  maxChars = WORKING_SUMMARY_MAX_CHARS,
  alreadyCompressedUpToId?: string | null,
): string {
  const api = messages.filter((m) => m.role === 'user' || m.role === 'ai')
  const hotStart = Math.max(0, api.length - MAX_HISTORY_HOT_MESSAGES)
  const allCold = api.slice(0, hotStart)

  let toCompress = allCold
  if (alreadyCompressedUpToId) {
    const cursorIdx = allCold.findIndex((m) => m.id === alreadyCompressedUpToId)
    if (cursorIdx >= 0) {
      toCompress = allCold.slice(cursorIdx + 1)
    }
  }

  if (toCompress.length === 0 && existingSummary?.trim()) {
    return existingSummary.trim()
  }

  const parsed = parseExistingSummary(existingSummary)
  const headerLines: string[] = [...parsed.otherLines]

  if (parsed.firstQuestionLine) {
    headerLines.push(parsed.firstQuestionLine)
  } else {
    const firstUser = toCompress.find((m) => m.role === 'user') ?? allCold.find((m) => m.role === 'user')
    if (firstUser?.content.trim()) {
      const q = firstUser.content.trim().replace(/\s+/g, ' ').slice(0, 240)
      headerLines.push(`用户首问：${q}`)
    }
  }

  const newBullets: string[] = []
  for (const m of toCompress) {
    if (m.role !== 'ai') continue
    newBullets.push(...extractFromContent(m.content))
  }

  const mergedBullets = uniqueLatestLines([...parsed.bullets, ...newBullets], 40)
  return clampSummaryPreservingNewest(headerLines, mergedBullets, maxChars)
}

export function compressSessionHistory(
  messages: CompressibleMessage[],
  existingSummary?: string | null,
  alreadyCompressedUpToId?: string | null,
): {
  workingSummary: string
  compressedUpToMessageId: string | null
  hotMessages: CompressibleMessage[]
} {
  const api = messages.filter((m) => m.role === 'user' || m.role === 'ai')
  const hot = selectHotHistory(api)
  const hotIds = new Set(hot.map((m) => m.id))
  const cold = api.filter((m) => !hotIds.has(m.id))
  const lastColdId = cold.length > 0 ? cold[cold.length - 1]!.id : (alreadyCompressedUpToId ?? null)

  const workingSummary = buildWorkingSummary(
    api,
    existingSummary,
    WORKING_SUMMARY_MAX_CHARS,
    alreadyCompressedUpToId,
  )
  return {
    workingSummary,
    compressedUpToMessageId: lastColdId,
    hotMessages: hot,
  }
}
