import { execFile } from 'child_process'
import path from 'path'
import type { GitHeadFileResult } from '../../shared/revision-pdf'

const GIT_TIMEOUT_MS = 8000
const GIT_MAX_BUFFER = 10 * 1024 * 1024

export type ExecFileFn = (
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; windowsHide: boolean; encoding: 'utf8' },
) => Promise<{ stdout: string; stderr: string }>

function defaultExecFile(
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; windowsHide: boolean; encoding: 'utf8' },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout, stderr) => {
      if (error) {
        reject(Object.assign(error, { stdout, stderr }))
        return
      }
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

function isTimeoutError(err: unknown): boolean {
  const rec = err as { killed?: boolean; signal?: string; code?: string } | null
  return Boolean(rec && (rec.killed || rec.signal === 'SIGTERM' || rec.code === 'ETIMEDOUT'))
}

function isGitMissingError(err: unknown): boolean {
  const rec = err as { code?: string } | null
  return Boolean(rec && rec.code === 'ENOENT')
}

/**
 * Safely read a file's content at Git HEAD using `execFile` (no shell interpolation).
 * Never throws for non-repo, untracked file, missing git, or timeout.
 */
export async function readGitHeadFile(
  filePath: string,
  execFn: ExecFileFn = defaultExecFile,
): Promise<GitHeadFileResult> {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('Invalid file path')
  }

  const absPath = path.resolve(filePath)
  const dir = path.dirname(absPath)
  const opts = {
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
    windowsHide: true,
    encoding: 'utf8' as const,
  }

  let repoRoot: string
  try {
    const res = await execFn('git', ['-C', dir, 'rev-parse', '--show-toplevel'], opts)
    repoRoot = res.stdout.trim()
    if (!repoRoot) {
      return { available: false, reason: 'not-repo', message: '当前文件不在 Git 仓库中' }
    }
  } catch (err) {
    if (isGitMissingError(err)) {
      return { available: false, reason: 'git-missing', message: '未检测到 Git 环境' }
    }
    if (isTimeoutError(err)) {
      return { available: false, reason: 'timeout', message: '读取 Git 仓库超时' }
    }
    const stderr = String((err as { stderr?: string } | null)?.stderr ?? '')
    if (/not a git repository/i.test(stderr)) {
      return { available: false, reason: 'not-repo', message: '当前文件不在 Git 仓库中' }
    }
    return { available: false, reason: 'error', message: '检查 Git 仓库失败' }
  }

  const relPosix = path.relative(path.resolve(repoRoot), absPath).split(path.sep).join('/')
  if (!relPosix || relPosix.startsWith('..')) {
    return { available: false, reason: 'not-repo', message: '当前文件不在 Git 仓库中' }
  }

  let commit: string | undefined
  try {
    const rev = await execFn('git', ['-C', repoRoot, 'rev-parse', '--short=7', 'HEAD'], opts)
    commit = rev.stdout.trim() || undefined
  } catch (err) {
    if (isTimeoutError(err)) {
      return { available: false, reason: 'timeout', message: '读取 Git 提交信息超时' }
    }
    return { available: false, reason: 'untracked', message: '当前仓库尚无提交记录' }
  }

  try {
    const contentRes = await execFn('git', ['-C', repoRoot, 'show', `HEAD:${relPosix}`], opts)
    return {
      available: true,
      content: contentRes.stdout,
      commit,
    }
  } catch (err) {
    if (isTimeoutError(err)) {
      return { available: false, reason: 'timeout', message: '读取 Git HEAD 内容超时' }
    }
    const stderr = String((err as { stderr?: string } | null)?.stderr ?? '')
    if (/does not exist|exists on disk, but not in|path .* not in/i.test(stderr)) {
      return { available: false, reason: 'untracked', message: '该文件尚未提交到 Git HEAD' }
    }
    return { available: false, reason: 'error', message: '读取 Git HEAD 文件失败' }
  }
}
