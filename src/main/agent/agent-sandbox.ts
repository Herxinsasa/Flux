import type { StreamEvent } from './provider-router'
import log from '../logger'

// ----------------------------------------------------------------- Types

export type AgentProcessStatus = 'idle' | 'running' | 'restarting' | 'error'

export interface AgentProcessOptions {
  /** Max crash-restart retries, default 3 */
  maxRetries?: number
  /** Timeout before forced abort, default 5 minutes */
  timeout?: number
}

/**
 * Errors that are deterministic (auth/config/4xx/cancel/round-limit) and must not be retried.
 */
export function isNonRetryableAgentError(message: string): boolean {
  const normalized = message.toLowerCase()
  if (
    normalized.includes('cancelled') ||
    normalized.includes('canceled') ||
    normalized.includes('abort') ||
    normalized.includes('no active provider') ||
    normalized.includes('provider error:') ||
    normalized.includes('maximum tool round-trips') ||
    normalized.includes('invalid_api_key') ||
    normalized.includes('invalid api key') ||
    normalized.includes('authentication') ||
    normalized.includes('unauthorized') ||
    normalized.includes('forbidden') ||
    normalized.includes('insufficient_quota') ||
    normalized.includes('model_not_found')
  ) {
    return true
  }
  // Explicit non-retryable HTTP 4xx client errors (exclude 408 timeout, 429 rate-limit, and network ports like :443)
  if (
    /(?:^|[\s([{"'])(?:http\/?\d(?:\.\d)?\s+|status(?:\s*code)?\s*[:=]?\s*|code\s*[:=]?\s*)?(400|401|402|403|404|405|409|413|415|422)\b(?!\s*:)/i.test(
      normalized,
    )
  ) {
    return true
  }
  return false
}

// ----------------------------------------------------------------- AgentProcessManager

/**
 * Wraps agent execution with timeout, transient-failure retry, and status tracking.
 *
 * Every execution attempt gets its own AbortController. User cancellation or
 * deterministic non-retryable errors stop immediately without re-running tools
 * or emitting duplicate error events.
 */
export class AgentProcessManager {
  private abortController: AbortController | null = null
  private timeoutId: ReturnType<typeof setTimeout> | undefined
  private retryCount = 0
  private readonly maxRetries: number
  private readonly timeout: number
  private isRunning = false
  private cancelled = false

  constructor(options?: AgentProcessOptions) {
    this.maxRetries = options?.maxRetries ?? 3
    this.timeout = options?.timeout ?? 5 * 60 * 1000 // 5 min
  }

  /**
   * Run the agent task with retry + timeout isolation.
   */
  async run(
    task: (signal: AbortSignal) => AsyncGenerator<StreamEvent>,
    onEvent: (event: StreamEvent) => void,
    onStatusChange: (status: AgentProcessStatus) => void,
  ): Promise<void> {
    if (this.isRunning) {
      throw new Error('Agent is already running. Cancel the current run first.')
    }

    this.isRunning = true
    this.retryCount = 0
    this.cancelled = false

    try {
      while (this.retryCount <= this.maxRetries) {
        if (this.cancelled) {
          onStatusChange('idle')
          return
        }

        const isRetry = this.retryCount > 0
        onStatusChange(isRetry ? 'restarting' : 'running')

        // Fresh abort controller per attempt
        this.abortController = new AbortController()
        const signal = this.abortController.signal
        let timedOut = false

        // Arm timeout
        this.timeoutId = setTimeout(() => {
          timedOut = true
          log.warn(
            `Agent timeout after ${this.timeout / 1000}s (attempt ${this.retryCount + 1}), aborting`,
          )
          this.abortController?.abort()
        }, this.timeout)

        try {
          const generator = task(signal)

          for await (const evt of generator) {
            if (this.cancelled || signal.aborted || timedOut) {
              break
            }

            // Defer emitting error events until retry/terminal decision is made
            if (evt.type === 'error') {
              throw new Error(evt.message)
            }

            onEvent(evt)
          }

          clearTimeout(this.timeoutId)
          this.timeoutId = undefined

          if (timedOut) {
            throw new Error(`Agent timed out after ${Math.round(this.timeout / 1000)}s`)
          }

          // Success or user-initiated cancellation
          this.retryCount = 0
          onStatusChange('idle')
          return
        } catch (err) {
          clearTimeout(this.timeoutId)
          this.timeoutId = undefined

          const message = err instanceof Error ? err.message : String(err)

          // User cancellation must stop immediately without retrying or emitting error
          if (this.cancelled) {
            this.retryCount = 0
            onStatusChange('idle')
            return
          }

          // Deterministic errors (auth/config/4xx/max tool rounds) stop immediately
          if (!timedOut && isNonRetryableAgentError(message)) {
            log.warn(`Agent non-retryable error, stopping immediately: ${message}`)
            onStatusChange('error')
            onEvent({ type: 'error', message })
            return
          }

          this.retryCount++
          log.warn(
            `Agent attempt ${this.retryCount}/${this.maxRetries} failed: ${message}`,
          )

          if (this.retryCount > this.maxRetries) {
            log.error('Agent max retries exceeded, stopping')
            onStatusChange('error')
            onEvent({
              type: 'error',
              message: `Agent failed after ${this.maxRetries} retries: ${message}`,
            })
            return
          }

          // Loop continues → next iteration emits 'restarting' and retries
        }
      }
    } finally {
      this.isRunning = false
      this.abortController = null
      this.timeoutId = undefined
    }
  }

  /**
   * Cancel the currently-running agent task.
   * Aborts the active controller and prevents further retries.
   */
  cancel(): void {
    this.cancelled = true
    if (this.timeoutId) {
      clearTimeout(this.timeoutId)
      this.timeoutId = undefined
    }
    if (this.abortController) {
      this.abortController.abort()
      this.abortController = null
    }
  }

  get running(): boolean {
    return this.isRunning
  }
}
