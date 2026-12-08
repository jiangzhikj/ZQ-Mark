<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { Plus, Trash2, Pencil, Star } from '@/components/icons'
import { ZqSwitch, ZqInput } from '@/components/ui/form'
import { ZqButton, ZqMessage, ZqTab, ZqTabs } from '@/components/ui'
import { useAi } from '@/composables/useAi'
import AiProviderDialog from './ai/AiProviderDialog.vue'
import AiModelDialog from './ai/AiModelDialog.vue'
import {
  getProviderPreset,
  presetRequiresApiKey,
} from '../../../../shared/ai/providers'
import {
  addManagedModel,
  addProvider,
  buildManagedModelLabel,
  buildProviderTypeLabel,
  createManagedModelFromDraft,
  createProviderFromDraft,
  isManagedModelDuplicate,
  migrateAiCatalog,
  providerHasModels,
  removeManagedModel,
  removeProvider,
  setDefaultManagedModel,
  updateManagedModel,
  updateProvider,
} from '../../../../shared/ai/models'
import type { AiManagedModel, AiProviderProfile } from '../../../../shared/ai/types'

const props = defineProps<{
  isWebPlatform: boolean
}>()

type AiSubSection = 'providers' | 'models'

const { t } = useI18n()
const {
  aiSettings,
  refreshAiState,
  syncAiSettingsFromApp,
  testAiConnection,
  setProviderApiKey,
  clearProviderApiKey,
  isProviderKeyReady,
} = useAi()

const subSection = ref<AiSubSection>('providers')
const providerDialogOpen = ref(false)
const modelDialogOpen = ref(false)
const editingProvider = ref<AiProviderProfile | null>(null)
const editingModel = ref<AiManagedModel | null>(null)
const providerKeyStatus = ref<Record<string, boolean>>({})
const testingProviderId = ref<string | null>(null)

const providers = computed(() => aiSettings.value.aiProviders ?? [])
const managedModels = computed(() => aiSettings.value.aiManagedModels ?? [])

const activeModelOptions = computed(() =>
  managedModels.value.map((entry) => {
    const provider = providers.value.find((p) => p.id === entry.providerId)
    return {
      value: entry.id,
      label: buildManagedModelLabel(
        entry,
        provider,
        provider ? t(`settings.aiPresets.${provider.providerPreset}`) : undefined,
      ),
    }
  }),
)

async function persistSettings(partial: Record<string, unknown>) {
  if (!window.electron?.setSettings) return
  const updated = await window.electron.setSettings(partial as any)
  syncAiSettingsFromApp(updated)
}

async function persistAiCatalog(next: ReturnType<typeof migrateAiCatalog>) {
  await persistSettings({
    aiEnabled: next.aiEnabled,
    aiProviders: next.aiProviders,
    aiProvider: next.aiProvider,
    aiProviderPreset: next.aiProviderPreset,
    aiBaseUrl: next.aiBaseUrl,
    aiModel: next.aiModel,
    aiManagedModels: next.aiManagedModels,
    aiDefaultModelId: next.aiDefaultModelId,
    aiTemperature: next.aiTemperature,
    aiMaxTokens: next.aiMaxTokens,
    aiIncludeDocContext: next.aiIncludeDocContext,
    aiDocContextMaxChars: next.aiDocContextMaxChars,
    aiSendSelectionByDefault: next.aiSendSelectionByDefault,
    aiCoWriteEnabled: next.aiCoWriteEnabled,
    aiCoWriteDelayMs: next.aiCoWriteDelayMs,
    aiCoWriteMaxContextChars: next.aiCoWriteMaxContextChars,
    aiFullDocMaxChars: next.aiFullDocMaxChars,
    aiDoubleCtrlShortcut: next.aiDoubleCtrlShortcut,
  })
}

async function refreshProviderKeys() {
  const status: Record<string, boolean> = {}
  for (const provider of providers.value) {
    status[provider.id] = await isProviderKeyReady(provider.id)
  }
  providerKeyStatus.value = status
}

async function onToggleEnabled(enabled: boolean) {
  await persistSettings({ aiEnabled: enabled })
  await refreshAiState()
}

async function onActiveModelChange(id: string) {
  if (!id || id === aiSettings.value.aiDefaultModelId) return
  const next = setDefaultManagedModel(aiSettings.value, id)
  await persistAiCatalog(migrateAiCatalog(next))
  await refreshAiState()
}

function openAddProvider() {
  editingProvider.value = null
  providerDialogOpen.value = true
}

function openEditProvider(provider: AiProviderProfile) {
  editingProvider.value = provider
  providerDialogOpen.value = true
}

async function onProviderDialogSave(payload: {
  name: string
  providerPreset: AiProviderProfile['providerPreset']
  baseUrl: string
  description?: string
  apiKey?: string
  clearApiKey?: boolean
}) {
  let next = aiSettings.value
  let providerId = editingProvider.value?.id
  const wasEditing = !!editingProvider.value

  if (editingProvider.value) {
    next = updateProvider(next, editingProvider.value.id, {
      name: payload.name,
      providerPreset: payload.providerPreset,
      baseUrl: payload.baseUrl,
      description: payload.description,
    })
  } else {
    const created = createProviderFromDraft(payload)
    if (!created) return
    providerId = created.id
    next = addProvider(next, created)
  }

  await persistAiCatalog(migrateAiCatalog(next))

  if (providerId) {
    if (payload.clearApiKey) {
      await clearProviderApiKey(providerId)
    } else if (payload.apiKey) {
      await setProviderApiKey(providerId, payload.apiKey)
    }
  }

  providerDialogOpen.value = false
  editingProvider.value = null
  await refreshProviderKeys()
  await refreshAiState()
  ZqMessage.success(wasEditing ? t('settings.aiProviderUpdated') : t('settings.aiProviderAdded'))
}

async function onDeleteProvider(provider: AiProviderProfile) {
  if (providerHasModels(aiSettings.value, provider.id)) {
    ZqMessage.warning(t('settings.aiProviderHasModels'))
    return
  }
  const next = removeProvider(aiSettings.value, provider.id)
  await persistAiCatalog(migrateAiCatalog(next))
  await clearProviderApiKey(provider.id)
  await refreshProviderKeys()
  await refreshAiState()
  ZqMessage.success(t('settings.aiProviderDeleted'))
}

function openAddModel() {
  if (providers.value.length === 0) {
    ZqMessage.warning(t('settings.aiAddProviderFirst'))
    subSection.value = 'providers'
    return
  }
  editingModel.value = null
  modelDialogOpen.value = true
}

function openEditModel(model: AiManagedModel) {
  editingModel.value = model
  modelDialogOpen.value = true
}

async function onModelDialogSave(payload: {
  providerId: string
  model: string
  label?: string
  setAsDefault: boolean
}) {
  const wasEditing = !!editingModel.value
  let next = aiSettings.value

  if (editingModel.value) {
    const draft = {
      id: editingModel.value.id,
      providerId: payload.providerId,
      model: payload.model,
      label: payload.label,
    }
    if (isManagedModelDuplicate(draft, managedModels.value)) {
      ZqMessage.warning(t('settings.aiModelDuplicate'))
      return
    }
    next = updateManagedModel(next, editingModel.value.id, {
      providerId: payload.providerId,
      model: payload.model,
      label: payload.label,
    })
  } else {
    const created = createManagedModelFromDraft(payload)
    if (!created) {
      ZqMessage.warning(t('settings.aiModelDraftIncomplete'))
      return
    }
    if (isManagedModelDuplicate(created, managedModels.value)) {
      ZqMessage.warning(t('settings.aiModelDuplicate'))
      return
    }
    const beforeCount = next.aiManagedModels.length
    next = addManagedModel(next, created, payload.setAsDefault)
    if (next.aiManagedModels.length === beforeCount) {
      ZqMessage.warning(t('settings.aiModelDuplicate'))
      return
    }
  }

  await persistAiCatalog(migrateAiCatalog(next))
  modelDialogOpen.value = false
  editingModel.value = null
  await refreshAiState()
  await refreshProviderKeys()
  ZqMessage.success(wasEditing ? t('settings.aiModelUpdated') : t('settings.aiModelAdded'))
}

async function onDeleteModel(model: AiManagedModel) {
  const next = removeManagedModel(aiSettings.value, model.id)
  await persistAiCatalog(migrateAiCatalog(next))
  await refreshAiState()
}

async function onSetDefaultModel(model: AiManagedModel) {
  const next = setDefaultManagedModel(aiSettings.value, model.id)
  await persistAiCatalog(migrateAiCatalog(next))
  await refreshAiState()
}

async function onTestProvider(provider: AiProviderProfile) {
  const preset = getProviderPreset(provider.providerPreset)
  const probeModel = managedModels.value.find((m) => m.providerId === provider.id)
  if (!probeModel?.model.trim()) {
    ZqMessage.warning(t('settings.aiProviderTestNeedModel'))
    return
  }
  if (presetRequiresApiKey(provider.providerPreset) && !(await isProviderKeyReady(provider.id))) {
    ZqMessage.warning(t('settings.aiFetchModelsNeedKey'))
    return
  }

  testingProviderId.value = provider.id
  try {
    const result = await testAiConnection({
      provider: preset.protocol,
      providerPreset: provider.providerPreset,
      providerProfileId: provider.id,
      baseUrl: provider.baseUrl,
      model: probeModel.model,
    })
    if (result.ok) {
      ZqMessage.success(t('settings.aiConnectionOk'))
    } else {
      ZqMessage.error(result.error || t('settings.aiConnectionFailed'))
    }
  } finally {
    testingProviderId.value = null
  }
}

async function onTemperatureChange(value: number) {
  await persistSettings({ aiTemperature: value })
}

async function onMaxTokensChange(value: number) {
  await persistSettings({ aiMaxTokens: value })
}

async function onIncludeContextChange(value: boolean) {
  await persistSettings({ aiIncludeDocContext: value })
}

async function onContextMaxChange(value: number) {
  await persistSettings({ aiDocContextMaxChars: value })
}

async function onSendSelectionChange(value: boolean) {
  await persistSettings({ aiSendSelectionByDefault: value })
}

async function onCoWriteEnabledChange(value: boolean) {
  await persistSettings({ aiCoWriteEnabled: value })
}

async function onDoubleCtrlChange(value: boolean) {
  await persistSettings({ aiDoubleCtrlShortcut: value })
}

function providerTypeLabel(provider: AiProviderProfile): string {
  return buildProviderTypeLabel(provider, t(`settings.aiPresets.${provider.providerPreset}`))
}

function modelProviderName(model: AiManagedModel): string {
  return providers.value.find((p) => p.id === model.providerId)?.name ?? '—'
}

onMounted(async () => {
  await refreshAiState()
  await refreshProviderKeys()
})
</script>

<template>
  <div class="settings-panel settings-ai">
    <h2 class="section-title">{{ t('settings.aiTab') }}</h2>

    <div class="setting-group">
      <div class="setting-row">
        <div class="setting-label">
          <span class="label-text">{{ t('settings.aiEnabled') }}</span>
          <span class="label-desc">{{ t('settings.aiEnabledDesc') }}</span>
        </div>
        <ZqSwitch
          :model-value="aiSettings.aiEnabled"
          @update:model-value="onToggleEnabled"
        />
      </div>
    </div>

    <template v-if="aiSettings.aiEnabled">
      <div class="settings-ai-tabs">
        <ZqTabs v-model="subSection" size="small">
          <ZqTab value="providers" :label="t('settings.aiSubnavProviders')" />
          <ZqTab value="models" :label="t('settings.aiSubnavModels')" />
        </ZqTabs>
      </div>

      <div class="settings-ai-content">
          <section v-if="subSection === 'providers'" class="ai-section">
            <div class="ai-section__header">
              <div>
                <h3 class="ai-section__title">{{ t('settings.aiSubnavProviders') }}</h3>
                <p class="ai-section__desc">{{ t('settings.aiProvidersSectionDesc') }}</p>
              </div>
              <ZqButton size="small" @click="openAddProvider">
                <Plus :size="14" />
                {{ t('settings.aiAddProvider') }}
              </ZqButton>
            </div>

            <div v-if="providers.length === 0" class="empty-state">
              {{ t('settings.aiNoProviders') }}
            </div>

            <div v-else class="item-list">
              <article
                v-for="provider in providers"
                :key="provider.id"
                class="item-card"
              >
                <div class="item-card__main">
                  <div class="item-card__title-row">
                    <span class="item-card__title">{{ provider.name }}</span>
                    <span class="item-card__badge">{{ providerTypeLabel(provider) }}</span>
                  </div>
                  <div class="item-card__meta">{{ provider.baseUrl }}</div>
                  <div v-if="provider.description" class="item-card__desc">
                    {{ provider.description }}
                  </div>
                  <div class="item-card__status">
                    <span
                      v-if="presetRequiresApiKey(provider.providerPreset)"
                      class="key-badge"
                      :class="{ ok: providerKeyStatus[provider.id] }"
                    >
                      {{
                        providerKeyStatus[provider.id]
                          ? t('settings.aiKeyConfigured')
                          : t('settings.aiKeyNotConfigured')
                      }}
                    </span>
                  </div>
                </div>
                <div class="item-card__actions">
                  <ZqButton
                    size="small"
                    variant="default"
                    :disabled="testingProviderId === provider.id"
                    @click="onTestProvider(provider)"
                  >
                    {{ t('settings.aiTestConnection') }}
                  </ZqButton>
                  <ZqButton size="small" variant="default" @click="openEditProvider(provider)">
                    <Pencil :size="14" />
                  </ZqButton>
                  <ZqButton size="small" variant="default" @click="onDeleteProvider(provider)">
                    <Trash2 :size="14" />
                  </ZqButton>
                </div>
              </article>
            </div>
          </section>

          <section v-else class="ai-section">
            <div class="ai-section__header">
              <div>
                <h3 class="ai-section__title">{{ t('settings.aiSubnavModels') }}</h3>
                <p class="ai-section__desc">{{ t('settings.aiModelsSectionDesc') }}</p>
              </div>
              <ZqButton size="small" @click="openAddModel">
                <Plus :size="14" />
                {{ t('settings.aiAddModel') }}
              </ZqButton>
            </div>

            <div v-if="managedModels.length > 0" class="active-model-row">
              <span class="active-model-row__label">{{ t('settings.aiActiveModel') }}</span>
              <select
                class="active-model-select"
                :value="aiSettings.aiDefaultModelId"
                @change="onActiveModelChange(($event.target as HTMLSelectElement).value)"
              >
                <option
                  v-for="option in activeModelOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </option>
              </select>
            </div>

            <div v-if="managedModels.length === 0" class="empty-state">
              {{ t('settings.aiNoManagedModels') }}
            </div>

            <div v-else class="item-list">
              <article
                v-for="model in managedModels"
                :key="model.id"
                class="item-card"
                :class="{ default: model.id === aiSettings.aiDefaultModelId }"
              >
                <div class="item-card__main">
                  <div class="item-card__title-row">
                    <span class="item-card__title">
                      {{ model.label?.trim() || model.model }}
                    </span>
                    <span
                      v-if="model.id === aiSettings.aiDefaultModelId"
                      class="item-card__badge default"
                    >
                      {{ t('settings.aiDefaultBadge') }}
                    </span>
                  </div>
                  <div class="item-card__meta">
                    {{ model.model }} · {{ modelProviderName(model) }}
                  </div>
                </div>
                <div class="item-card__actions">
                  <ZqButton
                    v-if="model.id !== aiSettings.aiDefaultModelId"
                    size="small"
                    variant="default"
                    @click="onSetDefaultModel(model)"
                  >
                    <Star :size="14" />
                  </ZqButton>
                  <ZqButton size="small" variant="default" @click="openEditModel(model)">
                    <Pencil :size="14" />
                  </ZqButton>
                  <ZqButton size="small" variant="default" @click="onDeleteModel(model)">
                    <Trash2 :size="14" />
                  </ZqButton>
                </div>
              </article>
            </div>
          </section>

          <details class="advanced-section">
            <summary>{{ t('settings.aiAdvanced') }}</summary>
            <div class="advanced-body">
              <div class="setting-group">
                <div class="setting-label">
                  <span class="label-text">{{ t('settings.aiTemperature') }}</span>
                  <span class="label-desc">
                    {{ t('settings.aiTemperatureDesc') }} ({{ aiSettings.aiTemperature }})
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.1"
                  :value="aiSettings.aiTemperature"
                  @input="onTemperatureChange(Number(($event.target as HTMLInputElement).value))"
                />
              </div>

              <div class="setting-group">
                <div class="setting-label">
                  <span class="label-text">{{ t('settings.aiMaxTokens') }}</span>
                  <span class="label-desc">{{ t('settings.aiMaxTokensDesc') }}</span>
                </div>
                <ZqInput
                  type="number"
                  :model-value="String(aiSettings.aiMaxTokens)"
                  @update:model-value="onMaxTokensChange(Number($event) || 4096)"
                />
              </div>

              <div class="setting-row setting-group">
                <div class="setting-label">
                  <span class="label-text">{{ t('settings.aiIncludeDocContext') }}</span>
                  <span class="label-desc">{{ t('settings.aiIncludeDocContextDesc') }}</span>
                </div>
                <ZqSwitch
                  :model-value="aiSettings.aiIncludeDocContext"
                  @update:model-value="onIncludeContextChange"
                />
              </div>

              <div class="setting-group">
                <div class="setting-label">
                  <span class="label-text">{{ t('settings.aiDocContextMaxChars') }}</span>
                  <span class="label-desc">{{ t('settings.aiDocContextMaxCharsDesc') }}</span>
                </div>
                <ZqInput
                  type="number"
                  :model-value="String(aiSettings.aiDocContextMaxChars)"
                  @update:model-value="onContextMaxChange(Number($event) || 8000)"
                />
              </div>

              <div class="setting-row setting-group">
                <div class="setting-label">
                  <span class="label-text">{{ t('settings.aiSendSelection') }}</span>
                  <span class="label-desc">{{ t('settings.aiSendSelectionDesc') }}</span>
                </div>
                <ZqSwitch
                  :model-value="aiSettings.aiSendSelectionByDefault"
                  @update:model-value="onSendSelectionChange"
                />
              </div>

              <div class="setting-row setting-group">
                <div class="setting-label">
                  <span class="label-text">{{ t('settings.aiCoWriteEnabled') }}</span>
                  <span class="label-desc">{{ t('settings.aiCoWriteEnabledDesc') }}</span>
                </div>
                <ZqSwitch
                  :model-value="aiSettings.aiCoWriteEnabled"
                  @update:model-value="onCoWriteEnabledChange"
                />
              </div>

              <div class="setting-row setting-group">
                <div class="setting-label">
                  <span class="label-text">{{ t('settings.aiDoubleCtrlShortcut') }}</span>
                  <span class="label-desc">{{ t('settings.aiDoubleCtrlShortcutDesc') }}</span>
                </div>
                <ZqSwitch
                  :model-value="aiSettings.aiDoubleCtrlShortcut"
                  @update:model-value="onDoubleCtrlChange"
                />
              </div>
            </div>
          </details>

          <p class="hint privacy">{{ t('settings.aiPrivacyNotice') }}</p>
          <p v-if="isWebPlatform" class="hint warn">{{ t('settings.aiWebCorsWarning') }}</p>
      </div>
    </template>

    <AiProviderDialog
      :visible="providerDialogOpen"
      :provider="editingProvider"
      :has-api-key="editingProvider ? providerKeyStatus[editingProvider.id] ?? false : false"
      :is-web-platform="isWebPlatform"
      @close="providerDialogOpen = false"
      @save="onProviderDialogSave"
    />

    <AiModelDialog
      :visible="modelDialogOpen"
      :model="editingModel"
      :providers="providers"
      @close="modelDialogOpen = false"
      @save="onModelDialogSave"
    />
  </div>
</template>

<style scoped>
.settings-ai {
  max-width: none;
}

.section-title {
  font-size: 1rem;
  font-weight: 600;
  margin: 0 0 0.75rem;
}

.setting-group {
  margin-bottom: 1rem;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.setting-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.label-text {
  font-size: 0.875rem;
  font-weight: 500;
}

.label-desc {
  font-size: 0.75rem;
  color: var(--text-secondary, #8e8e93);
}

.settings-ai-tabs {
  margin-bottom: 14px;
}

.settings-ai-content {
  min-width: 0;
}

.ai-section__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.ai-section__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.ai-section__desc {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.active-model-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
}

.active-model-row__label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
}

.active-model-select {
  width: 100%;
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 14px;
  font-family: inherit;
  outline: none;
}

.active-model-select:focus {
  border-color: var(--accent-color);
  box-shadow: 0 0 0 2px var(--accent-shadow);
}

.empty-state {
  padding: 16px;
  border: 1px dashed var(--border-color);
  border-radius: 10px;
  font-size: 13px;
  color: var(--text-secondary);
  text-align: center;
}

.item-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.item-card {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-sidebar);
}

.item-card.default {
  border-color: color-mix(in srgb, var(--accent-color) 35%, var(--border-color));
}

.item-card__main {
  min-width: 0;
  flex: 1;
}

.item-card__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.item-card__title {
  font-size: 14px;
  font-weight: 600;
}

.item-card__badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-editor);
  color: var(--text-secondary);
}

.item-card__badge.default {
  background: color-mix(in srgb, var(--accent-color) 15%, transparent);
  color: var(--accent-color);
}

.item-card__meta {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-secondary);
  word-break: break-all;
}

.item-card__desc {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}

.item-card__status {
  margin-top: 8px;
}

.key-badge {
  font-size: 11px;
  color: #dc2626;
}

.key-badge.ok {
  color: #16a34a;
}

.item-card__actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.advanced-section {
  margin: 1rem 0 0;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  overflow: hidden;
}

.advanced-section summary {
  padding: 10px 12px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  background: var(--bg-sidebar);
  user-select: none;
}

.advanced-body {
  padding: 12px;
  border-top: 1px solid var(--border-color);
}

.hint {
  font-size: 0.75rem;
  color: var(--text-secondary);
  line-height: 1.5;
  margin: 8px 0 0;
}

.hint.warn {
  color: #d97706;
}

.hint.privacy {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--bg-sidebar);
  border: 1px solid var(--border-color);
}
</style>
