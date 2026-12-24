import { useMemo } from 'react'

// Supported log levels and their corresponding color tokens (word-bounded to avoid false matches like "current")
const LEVEL_PATTERNS: { regex: RegExp; level: string; color: string }[] = [
  { regex: /(?:\[(?:FATAL|CRITICAL|PANIC)\]|\b(?:FATAL|CRITICAL|PANIC)\b)/i, level: 'fatal', color: 'var(--fatal)' },
  { regex: /(?:\[(?:ERROR|ERR|SEVERE)\]|\b(?:ERROR|ERR|SEVERE)\b)/i, level: 'error', color: 'var(--error)' },
  { regex: /(?:\[(?:WARN|WARNING)\]|\b(?:WARN|WARNING)\b)/i, level: 'warn', color: 'var(--warning)' },
  { regex: /(?:\[(?:INFO|INFORMATION|SUCCESS)\]|\b(?:INFO|INFORMATION|SUCCESS)\b)/i, level: 'info', color: 'var(--log-info)' },
  { regex: /(?:\[(?:DEBUG|TRACE|VERBOSE)\]|\b(?:DEBUG|TRACE|VERBOSE)\b)/i, level: 'debug', color: 'var(--log-debug)' },
]

const TIMESTAMP_PREFIX_REGEX =
  /^(\s*(?:\[\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?\]|\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?))/

export interface LogLineSegment {
  kind: 'timestamp' | 'level' | 'text'
  text: string
}

export function splitLogLineSegments(line: string, level: string | null): LogLineSegment[] {
  if (!line) return []
  const segments: LogLineSegment[] = []
  let cursor = 0

  const tsMatch = TIMESTAMP_PREFIX_REGEX.exec(line)
  if (tsMatch && tsMatch[1]) {
    segments.push({ kind: 'timestamp', text: tsMatch[1] })
    cursor = tsMatch[1].length
  }

  const rest = line.slice(cursor)
  const levelPattern = level ? LEVEL_PATTERNS.find((p) => p.level === level) : null
  const levelMatch = levelPattern ? levelPattern.regex.exec(rest) : null

  if (levelMatch && levelMatch.index >= 0) {
    if (levelMatch.index > 0) {
      segments.push({ kind: 'text', text: rest.slice(0, levelMatch.index) })
    }
    segments.push({ kind: 'level', text: levelMatch[0] })
    const afterIndex = levelMatch.index + levelMatch[0].length
    if (afterIndex < rest.length) {
      segments.push({ kind: 'text', text: rest.slice(afterIndex) })
    }
  } else if (rest) {
    segments.push({ kind: 'text', text: rest })
  }

  return segments
}

export interface LogLine {
  index: number
  text: string
  level: string | null
  color: string | null
}

/**
 * Parse a single log line and extract its severity level.
 */
export function parseLogLine(line: string, index: number): LogLine {
  for (const pattern of LEVEL_PATTERNS) {
    if (pattern.regex.test(line)) {
      return { index, text: line, level: pattern.level, color: pattern.color }
    }
  }
  return { index, text: line, level: null, color: null }
}

/**
 * Parse an entire log file content into an array of LogLine objects.
 */
export function parseLogContent(content: string): LogLine[] {
  return content.split('\n').map((line, i) => parseLogLine(line, i + 1))
}

/**
 * Parse an array of log lines (windowed / indexed view).
 */
export function parseLogLines(lines: string[], startLineNumber = 1): LogLine[] {
  return lines.map((line, i) => parseLogLine(line, startLineNumber + i))
}

/**
 * React hook: memoised parsing of log content.
 * Re-parses only when content changes.
 */
export function useLogParser(content: string): LogLine[] {
  return useMemo(() => parseLogContent(content), [content])
}
