import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => 'F:/tmp' },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn() },
}))

vi.mock('../../src/main/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import {
  buildWorkingSummary,
  compressSessionHistory,
  shouldAutoCompress,
} from '../../src/shared/history-compress'
import {
  assembleContext,
  MAX_HISTORY_HOT_MESSAGES,
  MAX_SKILL_BODY_CHARS,
  MAX_TOOL_IPC_CHARS,
} from '../../src/shared/context-budget'
import {
  AgentProcessManager,
  isNonRetryableAgentError,
} from '../../src/main/agent/agent-sandbox'
import { shouldSkipToolIpcTruncation } from '../../src/main/ipc/agent-handlers'
import { useSessionContextStore } from '../../src/renderer/src/stores/sessionContextStore'
import { useSettingsStore } from '../../src/renderer/src/stores/settingsStore'
import { useChatStore } from '../../src/renderer/src/stores/chatStore'

function makeMessages(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `m-${i + 1}`,
    role: (i % 2 === 0 ? 'user' : 'ai') as 'user' | 'ai',
    content:
      i % 2 === 0
        ? `用户问题 ${i + 1}`
        : `## 结论 ${i + 1}\n发现 **关键点-${i + 1}** 位于 L${i + 10}`,
  }))
}

describe('AI auto-compress & core reliability fixes (item 9)', () => {
  beforeEach(() => {
    useChatStore.setState({ messages: [], agentStatus: 'idle' })
    useSessionContextStore.setState({
      activeSessionId: null,
      activeWorkspaceRoot: null,
      workingSummary: null,
      compressedUpToMessageId: null,
      pinnedFacts: [],
    })
    useSettingsStore.setState({ sessionPersistenceEnabled: true })
  })

  it('prevents repeated auto-compression on every message after cursor advances', () => {
    const msgs = makeMessages(24)
    expect(shouldAutoCompress(msgs, true, null)).toBe(true)

    const compressed = compressSessionHistory(msgs, null, null)
    expect(compressed.compressedUpToMessageId).toBe('m-8')

    // Adding 2 new messages (now 18 uncompressed) should NOT re-trigger immediately
    const afterTwoMore = [
      ...msgs,
      { id: 'm-25', role: 'user' as const, content: '追问 1' },
      { id: 'm-26', role: 'ai' as const, content: '回复 1' },
    ]
    expect(shouldAutoCompress(afterTwoMore, true, compressed.compressedUpToMessageId)).toBe(false)

    // Once > 20 new uncompressed messages accumulate after cursor, auto-compress triggers again
    const manyMore = [
      ...msgs,
      ...Array.from({ length: 14 }, (_, idx) => ({
        id: `m-${25 + idx}`,
        role: (idx % 2 === 0 ? 'user' : 'ai') as 'user' | 'ai',
        content: `新消息 ${idx}`,
      })),
    ]
    expect(shouldAutoCompress(manyMore, true, compressed.compressedUpToMessageId)).toBe(true)
  })

  it('merges incremental summaries without duplicating first question and retains newest points when clamped', () => {
    const msgs = makeMessages(26)
    const first = compressSessionHistory(msgs.slice(0, 22), null, null)
    const second = compressSessionHistory(msgs, first.workingSummary, first.compressedUpToMessageId)

    const firstQMatches = second.workingSummary.match(/用户首问：/g) ?? []
    expect(firstQMatches).toHaveLength(1)
    expect(second.workingSummary).toContain('结论 10')

    // Tight maxChars budget must retain newest bullets (L19) rather than slicing them off
    const clamped = buildWorkingSummary(msgs, null, 110, null)
    expect(clamped).toContain('用户首问：')
    expect(clamped).toContain('L19')
    expect(clamped).not.toContain('结论 2')

    // Repeated clamped compressions must never stack multiple omission markers
    const msgsRound2 = [
      ...msgs,
      { id: 'm-27', role: 'user' as const, content: '追问 A' },
      { id: 'm-28', role: 'ai' as const, content: '## 结论 28\n发现 **关键点-28** 位于 L28' },
      ...makeMessages(18).map((m, idx) => ({ ...m, id: `m-extra-${idx}` })),
    ]
    const round2 = buildWorkingSummary(msgsRound2, clamped, 110, 'm-10')
    const round3 = buildWorkingSummary(msgsRound2, round2, 110, 'm-12')
    const omittedMarkers = round3.match(/… \[older summary omitted\]/g) ?? []
    expect(omittedMarkers.length).toBeLessThanOrEqual(1)
  })

  it('preserves the recent 16 hot messages when persisting compression checkpoints', async () => {
    const workspaceRoot = 'F:/workspace'
    const sessionId = 'sess-hot-check'
    const events = Array.from({ length: 24 }, (_, i) => ({
      kind: 'message',
      sequence: i + 1,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `msg ${i + 1}`,
      timestamp: i + 1,
    }))
    const checkpoint = vi.fn().mockResolvedValue({ success: true })
    const load = vi.fn().mockResolvedValue({
      success: true,
      data: {
        meta: { sessionId },
        checkpoint: {
          throughSequence: 0,
          source: 'initial',
          pinnedFacts: [],
          summary: {
            taskGoal: null,
            confirmedFacts: [],
            userConstraints: [],
            documentReferences: [],
            openQuestions: [],
            nextSteps: [],
          },
          model: null,
          documentReferences: [],
        },
        events,
      },
    })
    ;(globalThis as typeof globalThis & { window: Window }).window = {
      electronAPI: {
        workspace: {
          session: {
            create: vi.fn(),
            list: vi.fn(),
            load,
            append: vi.fn(),
            checkpoint,
            usage: vi.fn(),
            cleanup: vi.fn(),
            clear: vi.fn(),
          },
          readSession: vi.fn(),
        },
      },
    } as unknown as Window

    useSessionContextStore.setState({
      activeSessionId: sessionId,
      activeWorkspaceRoot: workspaceRoot,
      workingSummary: 'summary',
    })

    await useSessionContextStore.getState().persistWorkspaceSession(workspaceRoot, true)
    expect(checkpoint).toHaveBeenCalledWith(
      expect.objectContaining({
        checkpoint: expect.objectContaining({
          throughSequence: 24 - MAX_HISTORY_HOT_MESSAGES, // sequence 8, preserving 9..24 (16 hot messages)
        }),
      }),
    )
  })

  it('keeps workingSummary and pinnedFacts ahead of oversized skill prompts in assembleContext', () => {
    const hugeSkill = 'S'.repeat(MAX_SKILL_BODY_CHARS + 12_000)
    const assembled = assembleContext({
      baseSystemPrompt: 'BASE_PROMPT',
      skillSystemSuffix: `\n${hugeSkill}`,
      contextSummary: 'CRITICAL_SUMMARY_FACT',
      pinnedFacts: ['PINNED_DECISION_ALPHA'],
      userMessage: 'continue',
      history: [],
      openFiles: [],
    })

    expect(assembled.system).toContain('CRITICAL_SUMMARY_FACT')
    expect(assembled.system).toContain('PINNED_DECISION_ALPHA')
    expect(assembled.system.indexOf('CRITICAL_SUMMARY_FACT')).toBeLessThan(
      assembled.system.indexOf('SSSSSS'),
    )
    expect(assembled.warnings.some((w) => w.includes('Skill'))).toBe(true)
  })

  it('classifies deterministic 4xx/auth/cancel errors as non-retryable and avoids premature error emission', async () => {
    expect(isNonRetryableAgentError('401 Unauthorized: invalid_api_key')).toBe(true)
    expect(isNonRetryableAgentError('Maximum tool round-trips reached. Stopping agent.')).toBe(true)
    expect(isNonRetryableAgentError('Agent was cancelled')).toBe(true)
    expect(isNonRetryableAgentError('503 Service Unavailable')).toBe(false)
    expect(isNonRetryableAgentError('429 Too Many Requests')).toBe(false)
    expect(isNonRetryableAgentError('connect ETIMEDOUT 104.18.1.1:443')).toBe(false)
    expect(isNonRetryableAgentError('read ECONNRESET 172.64.155.209:443')).toBe(false)

    // Non-retryable 401 should execute exactly once and emit 1 error
    const mgrAuth = new AgentProcessManager({ maxRetries: 3 })
    let authAttempts = 0
    const authEvents: string[] = []
    await mgrAuth.run(
      async function* () {
        authAttempts++
        yield { type: 'error', message: '401 Unauthorized' }
      },
      (evt) => authEvents.push(evt.type),
      () => {},
    )
    expect(authAttempts).toBe(1)
    expect(authEvents).toEqual(['error'])

    // Transient 503 should retry silently and emit error only once at the end
    const mgrTransient = new AgentProcessManager({ maxRetries: 2 })
    let transientAttempts = 0
    const transientEvents: string[] = []
    await mgrTransient.run(
      async function* () {
        transientAttempts++
        yield { type: 'error', message: '503 Service Unavailable' }
      },
      (evt) => transientEvents.push(evt.type),
      () => {},
    )
    expect(transientAttempts).toBe(3) // 1 initial + 2 retries
    expect(transientEvents).toEqual(['error']) // NOT 3 premature errors!

    // Cancelled run must stop immediately with idle status and zero error events
    const mgrCancel = new AgentProcessManager({ maxRetries: 3 })
    let cancelAttempts = 0
    const cancelEvents: string[] = []
    const cancelStatuses: string[] = []
    await mgrCancel.run(
      async function* (signal) {
        cancelAttempts++
        mgrCancel.cancel()
        if (signal.aborted) {
          yield { type: 'error', message: 'Agent was cancelled' }
        }
      },
      (evt) => cancelEvents.push(evt.type),
      (st) => cancelStatuses.push(st),
    )
    expect(cancelAttempts).toBe(1)
    expect(cancelEvents).toEqual([])
    expect(cancelStatuses.at(-1)).toBe('idle')

    // Timeout abort must NOT forward provider's AbortError->message_stop before retrying
    const mgrTimeout = new AgentProcessManager({ maxRetries: 1, timeout: 15 })
    let timeoutAttempts = 0
    const timeoutEvents: string[] = []
    await mgrTimeout.run(
      async function* (signal) {
        timeoutAttempts++
        if (timeoutAttempts === 1) {
          await new Promise<void>((resolve) => {
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
          yield { type: 'message_stop' }
          return
        }
        yield { type: 'text_delta', text: 'recovered' }
        yield { type: 'message_stop' }
      },
      (evt) => timeoutEvents.push(evt.type),
      () => {},
    )
    expect(timeoutAttempts).toBe(2)
    expect(timeoutEvents).toEqual(['text_delta', 'message_stop'])
  })

  it('exempts valid write_file preview JSON above 4K from IPC truncation while keeping read_file truncated', () => {
    const largeWritePayload = JSON.stringify({
      mode: 'full',
      filePath: 'F:/workspace/big.md',
      content: 'A'.repeat(MAX_TOOL_IPC_CHARS + 2500),
    })
    expect(largeWritePayload.length).toBeGreaterThan(MAX_TOOL_IPC_CHARS)
    expect(shouldSkipToolIpcTruncation('write_file', largeWritePayload, false)).toBe(true)
    expect(shouldSkipToolIpcTruncation('write_file', largeWritePayload, true)).toBe(false)
    expect(shouldSkipToolIpcTruncation('read_file', largeWritePayload, false)).toBe(false)
    expect(shouldSkipToolIpcTruncation('write_file', 'not json', false)).toBe(false)
  })
})
