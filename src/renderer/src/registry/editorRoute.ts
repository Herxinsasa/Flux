export type EditorRoute = 'markdown' | 'log' | 'text'

export function editorRouteForPath(filePath: string | null): EditorRoute {
  if (!filePath) return 'text'
  const lowerPath = filePath.toLowerCase()
  if (lowerPath.endsWith('.log')) return 'log'
  if (lowerPath.endsWith('.md') || lowerPath.endsWith('.markdown')) return 'markdown'
  return 'text'
}
