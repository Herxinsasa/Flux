import { describe, expect, it, vi } from 'vitest'
import path from 'path'
import { readGitHeadFile, type ExecFileFn } from '../../src/main/services/git-service'

describe('git-service readGitHeadFile (TC-007)', () => {
  it('returns content and 7-char commit for a tracked file', async () => {
    const repoRoot = path.resolve('/repo')
    const target = path.join(repoRoot, 'docs', 'note.md')
    const execMock: ExecFileFn = vi.fn(async (_cmd, args) => {
      if (args.includes('--show-toplevel')) return { stdout: `${repoRoot}\n`, stderr: '' }
      if (args.includes('--short=7')) return { stdout: 'd1d7eff\n', stderr: '' }
      if (args.includes('show')) {
        expect(args[args.length - 1]).toBe('HEAD:docs/note.md')
        return { stdout: '# Hello HEAD\n', stderr: '' }
      }
      throw new Error(`unexpected args: ${args.join(' ')}`)
    })

    const res = await readGitHeadFile(target, execMock)
    expect(res).toEqual({
      available: true,
      content: '# Hello HEAD\n',
      commit: 'd1d7eff',
    })
  })

  it('returns not-repo gracefully when directory is outside a git repository', async () => {
    const execMock: ExecFileFn = vi.fn(async () => {
      throw Object.assign(new Error('not a git repository'), { stderr: 'fatal: not a git repository' })
    })
    const res = await readGitHeadFile('/outside/a.md', execMock)
    expect(res.available).toBe(false)
    expect(res.reason).toBe('not-repo')
  })

  it('returns git-missing when git executable is not found (ENOENT)', async () => {
    const execMock: ExecFileFn = vi.fn(async () => {
      throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })
    })
    const res = await readGitHeadFile('/repo/a.md', execMock)
    expect(res.available).toBe(false)
    expect(res.reason).toBe('git-missing')
  })

  it('returns untracked when file does not exist in HEAD', async () => {
    const repoRoot = path.resolve('/repo')
    const execMock: ExecFileFn = vi.fn(async (_cmd, args) => {
      if (args.includes('--show-toplevel')) return { stdout: `${repoRoot}\n`, stderr: '' }
      if (args.includes('--short=7')) return { stdout: 'abc1234\n', stderr: '' }
      throw Object.assign(new Error('path missing'), {
        stderr: 'fatal: path "new.md" exists on disk, but not in "HEAD"',
      })
    })
    const res = await readGitHeadFile(path.join(repoRoot, 'new.md'), execMock)
    expect(res.available).toBe(false)
    expect(res.reason).toBe('untracked')
  })

  it('returns timeout when git process exceeds timeout', async () => {
    const execMock: ExecFileFn = vi.fn(async () => {
      throw Object.assign(new Error('timeout'), { killed: true, signal: 'SIGTERM' })
    })
    const res = await readGitHeadFile('/repo/a.md', execMock)
    expect(res.available).toBe(false)
    expect(res.reason).toBe('timeout')
  })

  it('throws on invalid empty file path', async () => {
    await expect(readGitHeadFile('')).rejects.toThrow()
  })
})
