import { remarkStringifyOptionsCtx } from '@milkdown/kit/core'
import type { Ctx } from '@milkdown/kit/ctx'

/** Use trailing spaces for hard breaks so other Markdown editors do not expose a backslash marker. */
export function serializeMarkdownHardBreak(
  _node?: unknown,
  parent?: { type?: string } | null,
  state?: { stack?: string[] } | null,
): string {
  const stack = state?.stack ?? []
  if (
    parent?.type === 'heading' ||
    parent?.type === 'tableCell' ||
    stack.includes('heading') ||
    stack.includes('tableCell')
  ) {
    return ' '
  }
  return '  \n'
}

export function hasTrailingMarkdownHardBreak(markdown: string): boolean {
  return /(?: {2,}|\\)\r?\n$/.test(markdown)
}

/** Milkdown drops a hard break when it is the final inline node; retain its portable Markdown form. */
export function preserveTrailingMarkdownHardBreak(
  markdown: string,
  documentEndsWithHardBreak: boolean,
): string {
  if (!documentEndsWithHardBreak || hasTrailingMarkdownHardBreak(markdown)) return markdown
  if (markdown.endsWith('\n')) return `${markdown.slice(0, -1)}  \n`
  return `${markdown}  \n`
}

function unescapeTildesOutsideInlineCode(line: string): string {
  let result = ''
  let i = 0
  let plainStart = 0
  const flushPlain = (end: number) => {
    if (end <= plainStart) return
    const segment = line.slice(plainStart, end)
    // 将连续波浪号段（含前置反斜杠）整体匹配：
    // - 孤立单波浪号（如 \~123\~）去转义为 ~123~，保留偶数反斜杠（\\~）
    // - 连续 2+ 个波浪号（如 remark-gfm 产出的 \~\~not-strike\~\~、\~~not-strike~~、\~\~\~fence）保留转义不破坏语法
    result += segment.replace(/(?:\\*~(?!\\*~))+|(?:\\*~){2,}/g, (run) => {
      const tildeCount = (run.match(/~/g) ?? []).length
      if (tildeCount >= 2) return run
      return run.replace(/^(\\+)~$/, (match, slashes: string) => {
        if (slashes.length % 2 === 0) return match
        return `${'\\'.repeat(slashes.length - 1)}~`
      })
    })
  }

  while (i < line.length) {
    if (line[i] === '`') {
      let ticks = 1
      while (i + ticks < line.length && line[i + ticks] === '`') ticks += 1
      const delim = '`'.repeat(ticks)
      const closeIdx = line.indexOf(delim, i + ticks)
      if (closeIdx >= 0) {
        flushPlain(i)
        result += line.slice(i, closeIdx + ticks)
        i = closeIdx + ticks
        plainStart = i
        continue
      }
      i += ticks
      continue
    }
    i += 1
  }
  flushPlain(line.length)
  return result
}

/**
 * remark-gfm escapes every literal tilde even when single-tilde strikethrough is disabled.
 * Remove only the syntactic escape for isolated single tildes outside fenced/inline code;
 * keep literal backslashes, multi-tilde escapes (`\~\~`, `\~~`, `\~\~\~`), and fenced-code intact.
 */
export function normalizeWysiwygMarkdown(markdown: string): string {
  if (!markdown.includes('\\~')) return markdown
  const lines = markdown.split(/(\r?\n)/)
  let activeFence: { char: string; length: number } | null = null

  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i]
    const fenceMatch = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      const rest = line.slice(fenceMatch[0].length)
      if (!activeFence) {
        // CommonMark: 反引号围栏的 info string 不能包含反引号（避免将行首 ```code``` 误判为未闭合围栏）
        if (marker[0] === '`' && rest.includes('`')) {
          lines[i] = unescapeTildesOutsideInlineCode(line)
          continue
        }
        activeFence = { char: marker[0], length: marker.length }
        continue
      }
      if (
        marker[0] === activeFence.char &&
        marker.length >= activeFence.length &&
        rest.trim() === ''
      ) {
        activeFence = null
      }
      continue
    }
    if (activeFence) continue
    lines[i] = unescapeTildesOutsideInlineCode(line)
  }
  return lines.join('')
}

export function registerWysiwygLineBreakStringify(ctx: Ctx): void {
  const original = ctx.get(remarkStringifyOptionsCtx)
  ctx.update(remarkStringifyOptionsCtx, () => ({
    ...original,
    handlers: {
      ...(original.handlers as Record<string, unknown>),
      break: serializeMarkdownHardBreak,
    },
  }))
}
