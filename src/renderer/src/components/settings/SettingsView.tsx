import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useSettingsStore, type Provider } from '../../stores/settingsStore'
import { useSessionContextStore } from '../../stores/sessionContextStore'
import { useProvider } from '../../hooks/useProvider'
import { IPC_CHANNELS } from '../../../../shared/ipc-channels'
import type { ProvidersCatalog } from '../../../../shared/types'
import {
  PROVIDER_PRESETS,
  defaultModelForPresetKey,
  getModelIdsForSettings,
  inferPresetKeyFromProvider,
  isRetiredModelSuggestion,
  mergeCurrentModelOption,
  providerModelOptionsKey,
  trustedProviderModelOptions,
} from '../../config/providerModels'
import { SettingsToast, type SettingsToastState } from './SettingsToast'
import { tr } from '../../utils/i18n'
import { ArrowLeft, Check, ChevronDown, ChevronRight, Eye, EyeOff, RefreshCw } from 'lucide-react'

interface SettingsViewProps {
  onBack: () => void
}

const EPHEMERAL_TEST_ID = '__connection-test__'

interface ManualSessionCleanupOptions {
  retentionDays: number
  maxBytes: number
  protectedSessionIds: string[]
}

export function buildManualCleanupOptions(
  retentionDays: number,
  maxStorageMb: number,
  activeSessionId: string | null,
): ManualSessionCleanupOptions {
  return {
    retentionDays,
    maxBytes: maxStorageMb * 1024 * 1024,
    protectedSessionIds: activeSessionId ? [activeSessionId] : [],
  }
}

function newProviderId(): string {
  return `provider-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

const CUSTOM_PROTOCOL_OPTIONS: Array<{
  value: Provider['type']
  label: string
  endpointHint: string
}> = [
  {
    value: 'anthropic',
    label: 'Anthropic Native Messages',
    endpointHint: '/v1/messages',
  },
  {
    value: 'openai_compat',
    label: 'OpenAI Chat Completions',
    endpointHint: '/v1/chat/completions',
  },
  {
    value: 'anthropic_compat',
    label: 'Anthropic Messages',
    endpointHint: '/v1/messages',
  },
]

function getProtocolLabel(type: Provider['type']): string {
  if (type === 'anthropic') return 'Anthropic Native Messages'
  if (type === 'anthropic_compat') return 'Anthropic Messages'
  if (type === 'openai_compat') return 'OpenAI Chat Completions'
  return 'Anthropic Messages'
}

function defaultBaseUrlForType(type: Provider['type'], presetBaseUrl?: string): string {
  if (presetBaseUrl) return presetBaseUrl
  if (type === 'anthropic') return 'https://api.anthropic.com'
  return ''
}

export function SettingsView({ onBack }: SettingsViewProps) {
  const language = useSettingsStore((s) => s.language)
  const setLanguage = useSettingsStore((s) => s.setLanguage)
  const providers = useSettingsStore((s) => s.providers)
  const setProviders = useSettingsStore((s) => s.setProviders)
  const setActiveProvider = useSettingsStore((s) => s.setActiveProvider)
  const providerModelOptions = useSettingsStore((s) => s.providerModelOptions)
  const setProviderModelOptions = useSettingsStore((s) => s.setProviderModelOptions)

  const { testConnection, save, load, testingId } = useProvider()

  const [catalog, setCatalog] = useState<ProvidersCatalog | null>(null)

  const activeProvider = providers[0] ?? null
  const isTesting = testingId !== null

  /* ── Form state ── */
  const [presetKey, setPresetKey] = useState('anthropic')
  const [presetOpen, setPresetOpen] = useState(false)
  const [protocolOpen, setProtocolOpen] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [modelOpen, setModelOpen] = useState(false)
  const [remoteModels, setRemoteModels] = useState<string[]>([])
  const [persistedModelsTrusted, setPersistedModelsTrusted] = useState(true)
  const [refreshingModels, setRefreshingModels] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [customProviderType, setCustomProviderType] = useState<Provider['type']>('openai_compat')
  const [, setDirty] = useState(false)
  const [toast, setToast] = useState<SettingsToastState | null>(null)
  const prevSavedIdRef = useRef<string | null | undefined>(undefined)
  const modelRequestRef = useRef(0)

  const invalidateRemoteModels = useCallback(() => {
    modelRequestRef.current += 1
    setRefreshingModels(false)
    setRemoteModels([])
    setPersistedModelsTrusted(false)
  }, [])

  useEffect(() => {
    const loadCatalog = async () => {
      try {
        const response = await (window as any).electron.ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_CATALOG)
        if (response.success && response.data) {
          setCatalog(response.data)
        }
      } catch (err) {
        console.warn('Failed to load catalog:', err)
      }
    }
    void loadCatalog()
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const sid = activeProvider?.id ?? null
    const becameNoSelection =
      prevSavedIdRef.current !== undefined &&
      prevSavedIdRef.current !== null &&
      sid === null
    prevSavedIdRef.current = sid

    if (activeProvider) {
      const inferredPreset = inferPresetKeyFromProvider(activeProvider)
      setPresetKey(inferredPreset)
      setCustomProviderType(activeProvider.type)
      setApiKey(activeProvider.apiKey)
      setBaseUrl(activeProvider.baseUrl ?? '')
      setModel(activeProvider.model)
      setPersistedModelsTrusted(true)
      setDirty(false)
      return
    }

    const p = PROVIDER_PRESETS[presetKey]
    if (becameNoSelection) {
      setApiKey('')
    }
    setBaseUrl(p.baseUrl ?? '')
    setModel(defaultModelForPresetKey(presetKey))
    setDirty(false)
  }, [activeProvider, presetKey])

  const handlePresetSelect = useCallback(
    (k: string) => {
      setPresetOpen(false)
      setProtocolOpen(false)
      setProviders([])
      setActiveProvider(null)
      setPresetKey(k)
      invalidateRemoteModels()
      const p = PROVIDER_PRESETS[k]
      setCustomProviderType(p.type)
      setBaseUrl(p.baseUrl ?? '')
      setModel(defaultModelForPresetKey(k))
      setDirty(true)
    },
    [invalidateRemoteModels, setProviders, setActiveProvider],
  )

  const currentPreset = PROVIDER_PRESETS[presetKey]
  const selectedProviderType: Provider['type'] = customProviderType
  const selectedProviderName = currentPreset.label
  const modelOptionsKey = providerModelOptionsKey(presetKey, selectedProviderType, baseUrl)
  const persistedModels = trustedProviderModelOptions(
    providerModelOptions,
    modelOptionsKey,
    persistedModelsTrusted,
  ).filter((modelId) => !isRetiredModelSuggestion(modelId))

  const modelOptions = useMemo(() => {
    if (remoteModels.length > 0) return mergeCurrentModelOption(model, remoteModels)
    if (persistedModels.length > 0) return mergeCurrentModelOption(model, persistedModels)
    if (catalog && ['anthropic', 'openai', 'deepseek', 'kimi', 'glm', 'qwen'].includes(presetKey)) {
      const provider = catalog.providers.find((p) => p.id === presetKey)
      if (provider) {
        const catalogModels = provider.models
          .filter((m) => m.status === 'active' && !isRetiredModelSuggestion(m.id))
          .map((m) => m.id)
        return mergeCurrentModelOption(model, catalogModels)
      }
    }
    const modelScopedProvider: Provider | null =
      presetKey === 'custom'
        ? {
            id: activeProvider?.id ?? '__custom__',
            name: activeProvider?.name ?? '自定义',
            type: selectedProviderType,
            apiKey: activeProvider?.apiKey ?? '',
            baseUrl: baseUrl || activeProvider?.baseUrl,
            model: model || activeProvider?.model || '',
          }
        : activeProvider

    return mergeCurrentModelOption(
      model,
      getModelIdsForSettings({
        presetKey,
        activeProvider: modelScopedProvider,
        formBaseUrl: baseUrl,
      }),
    )
  }, [model, presetKey, activeProvider, baseUrl, catalog, selectedProviderType, remoteModels, persistedModels])

  /* ── Actions ── */
  const handleTest = useCallback(async () => {
    try {
      if (!apiKey.trim()) {
        setToast({ variant: 'error', message: '请先填写 API Key' })
        return
      }
      const providerForTest = {
        id: activeProvider?.id ?? EPHEMERAL_TEST_ID,
        name: selectedProviderName,
        type: selectedProviderType,
        apiKey: apiKey.trim(),
        model,
        baseUrl: baseUrl.trim() || defaultBaseUrlForType(selectedProviderType, currentPreset.baseUrl) || undefined,
      }
      const r = await testConnection(providerForTest)
      if (r.success) {
        setToast({ variant: 'success', message: '连接成功' })
      } else {
        setToast({ variant: 'error', message: '连接失败，请检查配置' })
      }
    } catch {
      setToast({ variant: 'error', message: '连接失败，请检查配置' })
    }
  }, [activeProvider, apiKey, baseUrl, model, testConnection, currentPreset, selectedProviderName, selectedProviderType])

  const handleSave = useCallback(async () => {
    try {
      const trimmedApiKey = apiKey.trim()
      const trimmedModel = model.trim()
      const effectiveBaseUrl = (baseUrl.trim() || defaultBaseUrlForType(selectedProviderType, currentPreset.baseUrl)).trim()

      if (!trimmedApiKey) {
        setToast({ variant: 'error', message: '请先填写 API Key' })
        return
      }
      if (!trimmedModel) {
        setToast({ variant: 'error', message: '请先填写模型' })
        return
      }
      if ((selectedProviderType === 'anthropic' || selectedProviderType === 'anthropic_compat') && !effectiveBaseUrl) {
        setToast({ variant: 'error', message: 'Anthropic Messages 协议请先填写请求地址' })
        return
      }

      const id = activeProvider?.id ?? newProviderId()
      const next = {
        id,
        name: selectedProviderName,
        type: selectedProviderType,
        apiKey: trimmedApiKey,
        model: trimmedModel,
        baseUrl: effectiveBaseUrl || undefined,
      }
      setProviderModelOptions({
        ...useSettingsStore.getState().providerModelOptions,
        [modelOptionsKey]: remoteModels.length > 0 ? remoteModels : modelOptions,
      })
      setProviders([next])
      setActiveProvider(id)
      setDirty(false)
      await save()
      setToast({ variant: 'success', message: '配置已保存' })
    } catch (e) {
      setToast({
        variant: 'error',
        message: e instanceof Error ? e.message : '保存失败',
      })
    }
  }, [
    activeProvider,
    apiKey,
    baseUrl,
    model,
    save,
    currentPreset,
    modelOptionsKey,
    selectedProviderName,
    selectedProviderType,
    setProviders,
    setActiveProvider,
    setProviderModelOptions,
    remoteModels,
    modelOptions,
  ])

  const displayModel =
    model || activeProvider?.model || currentPreset.defaultModel || defaultModelForPresetKey('anthropic')

  const refreshModels = useCallback(async () => {
    if (!apiKey.trim()) {
      setToast({ variant: 'error', message: '请先填写 API Key' })
      return
    }
    setRefreshingModels(true)
    const requestId = modelRequestRef.current + 1
    modelRequestRef.current = requestId
    try {
      const response = await window.electronAPI.settings.listModels({
        presetKey: presetKey as 'anthropic' | 'openai' | 'deepseek' | 'kimi' | 'glm' | 'qwen' | 'custom',
        apiKey: apiKey.trim(),
        type: selectedProviderType,
        baseUrl: baseUrl.trim() || currentPreset.baseUrl,
      })
      if (!response.success || !response.data) {
        if (modelRequestRef.current !== requestId) return
        setToast({ variant: 'error', message: response.error ?? '获取模型列表失败' })
        return
      }
      if (modelRequestRef.current !== requestId) return
      setRemoteModels(response.data.models)
      setPersistedModelsTrusted(true)
      setModelOpen(true)
      setToast({ variant: 'success', message: `已获取 ${response.data.models.length} 个模型` })
    } catch {
      if (modelRequestRef.current !== requestId) return
      setToast({ variant: 'error', message: '获取模型列表失败' })
    } finally {
      if (modelRequestRef.current === requestId) setRefreshingModels(false)
    }
  }, [apiKey, baseUrl, currentPreset.baseUrl, presetKey, selectedProviderType])

  const clearCurrentConversation = useCallback(() => {
    useSessionContextStore.getState().resetConversationContext()
    setToast({ variant: 'success', message: '当前 AI 对话已清空' })
  }, [])

  return (
    <>
      <div className="flux-settings-page">
        <header className="flux-settings-header">
          <button type="button" onClick={onBack} className="flux-settings-back-btn">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>{tr(language, '返回', 'Back')}</span>
          </button>
          <h1 className="flux-settings-title">{tr(language, '设置', 'Settings')}</h1>
        </header>

        <div className="flux-scroll flux-settings-surface">
          <div className="flux-settings-container">
            <div>
              <div className="flux-settings-section-header">
                <span>{tr(language, 'AI 服务配置', 'AI Service Configuration')}</span>
              </div>

              <div className="flux-settings-card">
                {/* Row 1: Provider + Protocol side by side */}
                <div className="flux-settings-grid-2">
                  <div className="flux-settings-field">
                    <span className="flux-settings-label">{tr(language, '供应商', 'Provider')}</span>
                    <div className="flux-settings-select-wrap">
                      <button
                        type="button"
                        aria-haspopup="listbox"
                        aria-expanded={presetOpen}
                        onClick={() => {
                          setProtocolOpen(false)
                          setModelOpen(false)
                          setPresetOpen((o) => !o)
                        }}
                        className={`flux-settings-select ${presetOpen ? 'is-open' : ''}`}
                      >
                        <span className="truncate">{currentPreset.label}</span>
                        <ChevronDown
                          size={15}
                          className={`flux-settings-chevron ${presetOpen ? 'is-open' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                      {presetOpen && (
                        <>
                          <div className="flux-settings-backdrop" onClick={() => setPresetOpen(false)} />
                          <div className="flux-rounded-popover flux-settings-popover flux-scroll" role="listbox">
                            {Object.entries(PROVIDER_PRESETS).map(([k, v]) => {
                              const selected = k === presetKey
                              return (
                                <button
                                  type="button"
                                  key={k}
                                  role="option"
                                  aria-selected={selected}
                                  className={`flux-rounded-popover-item ${selected ? 'is-selected' : ''}`}
                                  onClick={() => handlePresetSelect(k)}
                                >
                                  <span className="truncate">{v.label}</span>
                                  {selected && <Check size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />}
                                </button>
                              )
                            })}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flux-settings-field">
                    <span className="flux-settings-label">{tr(language, '协议类型', 'Protocol')}</span>
                    <div className="flux-settings-select-wrap">
                      <button
                        type="button"
                        aria-haspopup="listbox"
                        aria-expanded={protocolOpen}
                        onClick={() => {
                          setPresetOpen(false)
                          setModelOpen(false)
                          setProtocolOpen((o) => !o)
                        }}
                        className={`flux-settings-select ${protocolOpen ? 'is-open' : ''}`}
                      >
                        <span className="truncate">{getProtocolLabel(customProviderType)}</span>
                        <ChevronDown
                          size={15}
                          className={`flux-settings-chevron ${protocolOpen ? 'is-open' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                      {protocolOpen && (
                        <>
                          <div className="flux-settings-backdrop" onClick={() => setProtocolOpen(false)} />
                          <div className="flux-rounded-popover flux-settings-popover flux-scroll" role="listbox">
                            {CUSTOM_PROTOCOL_OPTIONS.map((opt) => {
                              const selected = customProviderType === opt.value
                              return (
                                <button
                                  type="button"
                                  key={opt.value}
                                  role="option"
                                  aria-selected={selected}
                                  className={`flux-rounded-popover-item ${selected ? 'is-selected' : ''}`}
                                  onClick={() => {
                                    setCustomProviderType(opt.value)
                                    invalidateRemoteModels()
                                    setProtocolOpen(false)
                                    setDirty(true)
                                  }}
                                >
                                  <span className="truncate">{opt.label}</span>
                                  <span className="flux-settings-option-hint">{opt.endpointHint}</span>
                                </button>
                              )
                            })}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Row 2: API Key */}
                <div className="flux-settings-field">
                  <span className="flux-settings-label">API Key</span>
                  <div className="flux-settings-control">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={apiKey}
                      onChange={(e) => {
                        setApiKey(e.target.value)
                        invalidateRemoteModels()
                        setDirty(true)
                      }}
                      placeholder={tr(language, '粘贴或输入 API Key（已保存的密钥可在此覆盖）', 'Paste or enter API Key (overrides saved key)')}
                      autoComplete="off"
                      spellCheck={false}
                      className="flux-settings-input flux-settings-input--mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      title={showKey ? tr(language, '隐藏密钥', 'Hide key') : tr(language, '显示密钥', 'Show key')}
                      className="flux-settings-icon-btn"
                    >
                      {showKey ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                    </button>
                  </div>
                </div>

                {/* Row 3: Base URL */}
                <div className="flux-settings-field">
                  <span className="flux-settings-label">{tr(language, '请求地址', 'Base URL')}</span>
                  <div className="flux-settings-control">
                    <input
                      value={baseUrl}
                      onChange={(e) => {
                        setBaseUrl(e.target.value)
                        invalidateRemoteModels()
                        setDirty(true)
                      }}
                      placeholder={defaultBaseUrlForType(selectedProviderType, currentPreset.baseUrl) || 'https://'}
                      spellCheck={false}
                      className="flux-settings-input flux-settings-input--mono"
                    />
                  </div>
                </div>

                {/* Row 4: Model combobox */}
                <div className="flux-settings-field">
                  <div className="flux-settings-label-row">
                    <span className="flux-settings-label">{tr(language, '默认模型', 'Default Model')}</span>
                    <button
                      type="button"
                      className="flux-settings-icon-btn"
                      title={tr(language, '获取模型列表', 'Fetch model list')}
                      disabled={refreshingModels}
                      onClick={() => void refreshModels()}
                    >
                      <RefreshCw size={14} className={refreshingModels ? 'spin' : undefined} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="flux-settings-select-wrap">
                    <div className={`flux-settings-control flux-settings-combobox ${modelOpen ? 'is-open' : ''}`}>
                      <input
                        value={model}
                        placeholder={displayModel}
                        onChange={(event) => {
                          setModel(event.target.value)
                          setDirty(true)
                        }}
                        aria-label="默认模型"
                        spellCheck={false}
                        className="flux-settings-input flux-settings-input--mono"
                      />
                      <button
                        type="button"
                        title="选择模型"
                        aria-haspopup="listbox"
                        aria-expanded={modelOpen}
                        className="flux-settings-icon-btn"
                        onClick={() => {
                          setPresetOpen(false)
                          setProtocolOpen(false)
                          setModelOpen((value) => !value)
                        }}
                      >
                        <ChevronDown
                          size={15}
                          className={`flux-settings-chevron ${modelOpen ? 'is-open' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                    {modelOpen && (
                      <>
                        <div className="flux-settings-backdrop" onClick={() => setModelOpen(false)} />
                        <div className="flux-rounded-popover flux-settings-popover flux-scroll" role="listbox">
                          {modelOptions.map((m) => {
                            const selected = m === model
                            return (
                              <button
                                type="button"
                                key={m}
                                role="option"
                                aria-selected={selected}
                                className={`flux-rounded-popover-item flux-settings-model-item ${selected ? 'is-selected' : ''}`}
                                onClick={() => {
                                  setModel(m)
                                  setModelOpen(false)
                                  setDirty(true)
                                }}
                              >
                                <span className="truncate">{m}</span>
                                {selected && <Check size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />}
                              </button>
                            )
                          })}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* Actions: secondary test + primary save */}
                <div className="flux-settings-actions">
                  <button
                    type="button"
                    onClick={handleTest}
                    disabled={isTesting}
                    className="flux-settings-btn flux-settings-btn--secondary"
                  >
                    {isTesting ? tr(language, '测试中...', 'Testing...') : tr(language, '测试连接', 'Test Connection')}
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    className="flux-settings-btn flux-settings-btn--primary"
                  >
                    {tr(language, '保存配置', 'Save')}
                  </button>
                </div>
              </div>
            </div>

            {/* Collapsible Advanced card */}
            <section className="flux-settings-advanced-card">
              <button
                type="button"
                className="flux-settings-advanced-trigger"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((value) => !value)}
              >
                <span>{tr(language, '高级设置', 'Advanced Settings')}</span>
                {advancedOpen ? (
                  <ChevronDown size={15} className="text-[var(--text-tertiary)]" aria-hidden="true" />
                ) : (
                  <ChevronRight size={15} className="text-[var(--text-tertiary)]" aria-hidden="true" />
                )}
              </button>
              {advancedOpen && (
                <div className="flux-settings-advanced-body">
                  <div className="flux-settings-advanced-row">
                    <div>
                      <div className="flux-settings-advanced-row-title">{tr(language, '界面语言', 'Language')}</div>
                      <div className="flux-settings-advanced-row-desc">{tr(language, '默认中文；切换后立即生效', 'Defaults to Chinese; takes effect immediately')}</div>
                    </div>
                    <div className="flux-segmented-pill" role="group" aria-label={tr(language, '界面语言', 'Language')}>
                      <button
                        type="button"
                        aria-pressed={language === 'zh-CN'}
                        className={`flux-segmented-btn ${language === 'zh-CN' ? 'is-active' : ''}`}
                        onClick={() => setLanguage('zh-CN')}
                      >
                        中文
                      </button>
                      <button
                        type="button"
                        aria-pressed={language === 'en'}
                        className={`flux-segmented-btn ${language === 'en' ? 'is-active' : ''}`}
                        onClick={() => setLanguage('en')}
                      >
                        English
                      </button>
                    </div>
                  </div>
                  <div className="flux-settings-advanced-row">
                    <div>
                      <div className="flux-settings-advanced-row-title">{tr(language, '清空当前对话', 'Clear Current Conversation')}</div>
                      <div className="flux-settings-advanced-row-desc">{tr(language, '重置本次 AI 会话上下文与压缩摘要', 'Reset current AI conversation context and summary')}</div>
                    </div>
                    <button
                      type="button"
                      onClick={clearCurrentConversation}
                      className="flux-settings-btn flux-settings-btn--small"
                    >
                      {tr(language, '清空当前对话', 'Clear')}
                    </button>
                  </div>
                  <div className="flux-settings-advanced-row">
                    <div>
                      <div className="flux-settings-advanced-row-title">{tr(language, '系统默认应用', 'Default App')}</div>
                      <div className="flux-settings-advanced-row-desc">{tr(language, '将 Flux 设为 Markdown / 文本 / 日志默认打开方式', 'Set Flux as default handler for Markdown / Text / Log files')}</div>
                    </div>
                    <button
                      type="button"
                      className="flux-settings-btn flux-settings-btn--small"
                      onClick={() => void window.electronAPI.shell.openExternal('ms-settings:defaultapps')}
                    >
                      {tr(language, '设为默认应用', 'Set Default')}
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
      <SettingsToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  )
}
