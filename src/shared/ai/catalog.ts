import type {
  AiActiveConfig,
  AiManagedModel,
  AiProviderId,
  AiProviderPresetId,
  AiProviderProfile,
  AiSettingsFields,
} from './types'
import { DEFAULT_AI_SETTINGS } from './types'
import { applyProviderPreset, getProviderPreset, presetRequiresApiKey, resolveProviderPreset } from './providers'

interface LegacyManagedModel {
  id: string
  model: string
  providerId?: string
  label?: string
  providerPreset?: AiProviderPresetId
  provider?: AiProviderId
  baseUrl?: string
}

export function createProviderId(): string {
  return `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function createManagedModelId(): string {
  return `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function normalizeProviders(raw: unknown): AiProviderProfile[] {
  if (!Array.isArray(raw)) return []
  const result: AiProviderProfile[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<AiProviderProfile>
    if (!row.id || !row.name || !row.providerPreset || !row.baseUrl) continue
    result.push({
      id: String(row.id),
      name: String(row.name),
      providerPreset: row.providerPreset as AiProviderPresetId,
      baseUrl: String(row.baseUrl),
      description: row.description ? String(row.description) : undefined,
    })
  }
  return result
}

export function normalizeManagedModels(raw: unknown): AiManagedModel[] {
  if (!Array.isArray(raw)) return []
  const result: AiManagedModel[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<AiManagedModel>
    if (!row.id || !row.providerId) continue
    result.push({
      id: String(row.id),
      providerId: String(row.providerId),
      model: row.model ? String(row.model) : '',
      label: row.label ? String(row.label) : undefined,
    })
  }
  return result
}

function providerKey(preset: AiProviderPresetId, baseUrl: string): string {
  return `${preset}::${baseUrl.trim()}`
}

function syncLegacyTopLevel(
  settings: AiSettingsFields,
  provider?: AiProviderProfile | null,
  model?: AiManagedModel | null,
): Partial<AiSettingsFields> {
  if (!provider || !model) return {}
  const protocol = getProviderPreset(provider.providerPreset).protocol
  return {
    aiProvider: protocol,
    aiProviderPreset: provider.providerPreset,
    aiBaseUrl: provider.baseUrl,
    aiModel: model.model,
    aiDefaultModelId: model.id,
  }
}

function migrateLegacyCatalog(settings: AiSettingsFields): AiSettingsFields {
  const providers: AiProviderProfile[] = [...normalizeProviders(settings.aiProviders)]
  const models: AiManagedModel[] = []
  const providerIdByKey = new Map<string, string>()
  for (const p of providers) {
    providerIdByKey.set(providerKey(p.providerPreset, p.baseUrl), p.id)
  }

  function ensureProvider(
    preset: AiProviderPresetId,
    baseUrl: string,
    name?: string,
  ): string {
    const key = providerKey(preset, baseUrl)
    const existing = providerIdByKey.get(key)
    if (existing) return existing
    const id = createProviderId()
    providers.push({
      id,
      name: name?.trim() || preset,
      providerPreset: preset,
      baseUrl: baseUrl.trim(),
    })
    providerIdByKey.set(key, id)
    return id
  }

  const rawModels = (settings.aiManagedModels ?? []) as LegacyManagedModel[]
  for (const row of rawModels) {
    if (!row?.id) continue
    if (row.providerId) {
      models.push({
        id: String(row.id),
        providerId: String(row.providerId),
        model: row.model ? String(row.model) : '',
        label: row.label ? String(row.label) : undefined,
      })
      continue
    }
    if (row.providerPreset && row.baseUrl) {
      const providerId = ensureProvider(row.providerPreset, row.baseUrl, row.label)
      models.push({
        id: String(row.id),
        providerId,
        model: row.model ? String(row.model) : '',
        label: row.label ? String(row.label) : undefined,
      })
    }
  }

  if (providers.length === 0 && settings.aiBaseUrl?.trim()) {
    const preset = resolveProviderPreset(settings)
    const providerId = ensureProvider(preset, settings.aiBaseUrl)
    if (settings.aiModel?.trim() || settings.aiDefaultModelId) {
      models.push({
        id: settings.aiDefaultModelId || createManagedModelId(),
        providerId,
        model: settings.aiModel ?? '',
      })
    }
  }

  const linkedProviders = new Set(providers.map((p) => p.id))
  const validModels = models.filter((m) => linkedProviders.has(m.providerId))
  const defaultId =
    validModels.some((m) => m.id === settings.aiDefaultModelId) ?
      settings.aiDefaultModelId
    : validModels[0]?.id ?? ''

  const activeModel = validModels.find((m) => m.id === defaultId) ?? validModels[0]
  const activeProvider =
    activeModel ? providers.find((p) => p.id === activeModel.providerId) : providers[0]

  return {
    ...settings,
    aiProviders: providers,
    aiManagedModels: validModels,
    aiDefaultModelId: defaultId,
    ...syncLegacyTopLevel(settings, activeProvider, activeModel),
  }
}

/** Normalize providers/models and migrate legacy embedded provider fields. */
export function migrateAiCatalog(settings: AiSettingsFields): AiSettingsFields {
  const hasProviders = (settings.aiProviders?.length ?? 0) > 0
  const rawModels = settings.aiManagedModels ?? []
  const hasLegacyModels = rawModels.some(
    (m) =>
      m &&
      typeof m === 'object' &&
      !(m as AiManagedModel).providerId &&
      ((m as LegacyManagedModel).providerPreset || (m as LegacyManagedModel).baseUrl),
  )

  if (!hasProviders || hasLegacyModels || (rawModels.length === 0 && settings.aiBaseUrl?.trim())) {
    return migrateLegacyCatalog({ ...DEFAULT_AI_SETTINGS, ...settings })
  }

  const base: AiSettingsFields = {
    ...DEFAULT_AI_SETTINGS,
    ...settings,
    aiProviders: normalizeProviders(settings.aiProviders),
    aiManagedModels: normalizeManagedModels(settings.aiManagedModels),
  }

  const defaultId =
    base.aiManagedModels.some((m) => m.id === base.aiDefaultModelId) ?
      base.aiDefaultModelId
    : base.aiManagedModels[0]?.id ?? ''

  const activeModel =
    base.aiManagedModels.find((m) => m.id === defaultId) ?? base.aiManagedModels[0]
  const activeProvider =
    activeModel ? base.aiProviders.find((p) => p.id === activeModel.providerId) : undefined

  return {
    ...base,
    aiDefaultModelId: defaultId,
    ...syncLegacyTopLevel(base, activeProvider, activeModel),
  }
}

/** @deprecated Use migrateAiCatalog */
export const ensureManagedModels = migrateAiCatalog

export function getProviderById(
  settings: AiSettingsFields,
  id: string,
): AiProviderProfile | undefined {
  return migrateAiCatalog(settings).aiProviders.find((p) => p.id === id)
}

export function resolveActiveAiConfig(settings: AiSettingsFields): AiActiveConfig | null {
  const normalized = migrateAiCatalog(settings)
  const model =
    normalized.aiManagedModels.find((m) => m.id === normalized.aiDefaultModelId) ??
    normalized.aiManagedModels[0]
  if (!model) return null

  const provider = normalized.aiProviders.find((p) => p.id === model.providerId)
  if (!provider) return null

  return {
    provider: getProviderPreset(provider.providerPreset).protocol,
    baseUrl: provider.baseUrl,
    model: model.model,
    providerPreset: provider.providerPreset,
    providerProfileId: provider.id,
    modelEntryId: model.id,
  }
}

export function buildManagedModelLabel(
  model: Pick<AiManagedModel, 'model' | 'label'>,
  provider?: Pick<AiProviderProfile, 'name' | 'providerPreset'> | null,
  presetLabel?: string,
): string {
  if (model.label?.trim()) return model.label.trim()
  const providerName = provider?.name?.trim() || presetLabel || provider?.providerPreset || ''
  if (!model.model?.trim()) return providerName || '—'
  return providerName ? `${model.model} · ${providerName}` : model.model
}

export function buildProviderTypeLabel(
  provider: Pick<AiProviderProfile, 'providerPreset'>,
  presetLabel?: string,
): string {
  return presetLabel ?? provider.providerPreset
}

export function isManagedModelDuplicate(
  entry: AiManagedModel,
  existing: AiManagedModel[],
): boolean {
  if (!entry.model.trim()) return false
  const key = `${entry.providerId}::${entry.model.trim()}`
  return existing.some(
    (m) => m.id !== entry.id && m.model.trim() && `${m.providerId}::${m.model.trim()}` === key,
  )
}

export function providerHasModels(settings: AiSettingsFields, providerId: string): boolean {
  return migrateAiCatalog(settings).aiManagedModels.some((m) => m.providerId === providerId)
}

export function addProvider(
  settings: AiSettingsFields,
  entry: AiProviderProfile,
): AiSettingsFields {
  return {
    ...settings,
    aiProviders: [...(settings.aiProviders ?? []), entry],
  }
}

export function updateProvider(
  settings: AiSettingsFields,
  id: string,
  patch: Partial<Omit<AiProviderProfile, 'id'>>,
): AiSettingsFields {
  const list = (settings.aiProviders ?? []).map((p) =>
    p.id === id ? { ...p, ...patch, id } : p,
  )
  const normalized = { ...settings, aiProviders: list }
  const defaultModel = normalized.aiManagedModels.find(
    (m) => m.id === normalized.aiDefaultModelId,
  )
  const activeProvider = defaultModel ? list.find((p) => p.id === defaultModel.providerId) : list[0]
  return {
    ...normalized,
    ...syncLegacyTopLevel(normalized, activeProvider, defaultModel),
  }
}

export function removeProvider(settings: AiSettingsFields, id: string): AiSettingsFields {
  const providers = (settings.aiProviders ?? []).filter((p) => p.id !== id)
  const models = (settings.aiManagedModels ?? []).filter((m) => m.providerId !== id)
  const defaultId =
    models.some((m) => m.id === settings.aiDefaultModelId) ?
      settings.aiDefaultModelId
    : models[0]?.id ?? ''
  const next = { ...settings, aiProviders: providers, aiManagedModels: models, aiDefaultModelId: defaultId }
  const activeModel = models.find((m) => m.id === defaultId)
  const activeProvider = activeModel ? providers.find((p) => p.id === activeModel.providerId) : undefined
  return { ...next, ...syncLegacyTopLevel(next, activeProvider, activeModel) }
}

export function addManagedModel(
  settings: AiSettingsFields,
  entry: AiManagedModel,
  setAsDefault = false,
): AiSettingsFields {
  const list = [...(settings.aiManagedModels ?? [])]
  if (isManagedModelDuplicate(entry, list)) return settings
  list.push(entry)
  const defaultId = setAsDefault || list.length === 1 ? entry.id : settings.aiDefaultModelId
  const active = list.find((m) => m.id === defaultId) ?? entry
  const provider = settings.aiProviders.find((p) => p.id === active.providerId)
  return {
    ...settings,
    aiManagedModels: list,
    aiDefaultModelId: defaultId,
    ...syncLegacyTopLevel(settings, provider, active),
  }
}

export function updateManagedModel(
  settings: AiSettingsFields,
  id: string,
  patch: Partial<Omit<AiManagedModel, 'id'>>,
): AiSettingsFields {
  const current = (settings.aiManagedModels ?? []).find((m) => m.id === id)
  if (!current) return settings
  const nextEntry = { ...current, ...patch, id }
  if (isManagedModelDuplicate(nextEntry, settings.aiManagedModels ?? [])) {
    return settings
  }
  const list = (settings.aiManagedModels ?? []).map((m) =>
    m.id === id ? nextEntry : m,
  )
  const next = { ...settings, aiManagedModels: list }
  if (next.aiDefaultModelId !== id) return next
  const active = list.find((m) => m.id === id)
  const provider = active ? next.aiProviders.find((p) => p.id === active.providerId) : undefined
  return { ...next, ...syncLegacyTopLevel(next, provider, active) }
}

export function removeManagedModel(settings: AiSettingsFields, id: string): AiSettingsFields {
  const list = (settings.aiManagedModels ?? []).filter((m) => m.id !== id)
  const defaultId =
    settings.aiDefaultModelId === id ? list[0]?.id ?? '' : settings.aiDefaultModelId
  const next = { ...settings, aiManagedModels: list, aiDefaultModelId: defaultId }
  const active = list.find((m) => m.id === defaultId)
  const provider = active ? next.aiProviders.find((p) => p.id === active.providerId) : undefined
  return { ...next, ...syncLegacyTopLevel(next, provider, active) }
}

export function setDefaultManagedModel(settings: AiSettingsFields, id: string): AiSettingsFields {
  const entry = (settings.aiManagedModels ?? []).find((m) => m.id === id)
  if (!entry) return settings
  const provider = (settings.aiProviders ?? []).find((p) => p.id === entry.providerId)
  return {
    ...settings,
    aiDefaultModelId: id,
    ...syncLegacyTopLevel(settings, provider, entry),
  }
}

export function activeProviderNeedsApiKey(provider: AiProviderProfile): boolean {
  return presetRequiresApiKey(provider.providerPreset)
}

export function createProviderFromDraft(
  draft: Pick<AiProviderProfile, 'name' | 'providerPreset' | 'baseUrl' | 'description'>,
): AiProviderProfile | null {
  if (!draft.name.trim() || !draft.baseUrl.trim()) return null
  return {
    id: createProviderId(),
    name: draft.name.trim(),
    providerPreset: draft.providerPreset,
    baseUrl: draft.baseUrl.trim(),
    description: draft.description?.trim() || undefined,
  }
}

export function createManagedModelFromDraft(
  draft: Pick<AiManagedModel, 'providerId' | 'model' | 'label'>,
): AiManagedModel | null {
  if (!draft.providerId || !draft.model.trim()) return null
  return {
    id: createManagedModelId(),
    providerId: draft.providerId,
    model: draft.model.trim(),
    label: draft.label?.trim() || undefined,
  }
}

/** @deprecated */
export function updateManagedModelEntry(
  settings: AiSettingsFields,
  id: string,
  patch: Partial<AiManagedModel & { providerPreset?: AiProviderPresetId; provider?: AiProviderId; baseUrl?: string }>,
): AiSettingsFields {
  const { providerPreset, provider, baseUrl, ...modelPatch } = patch
  let next = updateManagedModel(settings, id, modelPatch)
  if (providerPreset || baseUrl) {
    const model = next.aiManagedModels.find((m) => m.id === id)
    const profile = model ? getProviderById(next, model.providerId) : undefined
    if (profile) {
      next = updateProvider(next, profile.id, {
        providerPreset: providerPreset ?? profile.providerPreset,
        baseUrl: baseUrl ?? profile.baseUrl,
      })
    }
  }
  return next
}

/** @deprecated */
export function createManagedModelFromPreset(): AiManagedModel {
  const applied = applyProviderPreset('openai')
  return {
    id: createManagedModelId(),
    providerId: '',
    model: '',
    label: undefined,
  }
}

/** @deprecated */
export function managedModelKey(): string {
  return ''
}

/** @deprecated */
export function updateDefaultManagedModelFromDraft(settings: AiSettingsFields): AiSettingsFields {
  return migrateAiCatalog(settings)
}

/** @deprecated */
export function activeFieldsFromManagedModel(): Partial<AiSettingsFields> {
  return {}
}
