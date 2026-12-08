<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ZqDialog from '@/components/ui/ZqDialog.vue'
import ZqButton from '@/components/ui/ZqButton.vue'
import { ZqFormItem, ZqInput, ZqSelect } from '@/components/ui/form'
import { AI_PROVIDER_PRESETS, applyProviderPreset, presetRequiresApiKey } from '../../../../../shared/ai/providers'
import type { AiProviderPresetId, AiProviderProfile } from '../../../../../shared/ai/types'

const props = defineProps<{
  visible: boolean
  provider?: AiProviderProfile | null
  hasApiKey?: boolean
  isWebPlatform?: boolean
}>()

const emit = defineEmits<{
  close: []
  save: [
    payload: {
      name: string
      providerPreset: AiProviderPresetId
      baseUrl: string
      description?: string
      apiKey?: string
      clearApiKey?: boolean
    },
  ]
}>()

const { t } = useI18n()

const name = ref('')
const providerPreset = ref<AiProviderPresetId>('openai')
const baseUrl = ref('')
const description = ref('')
const apiKeyDraft = ref('')
const clearKey = ref(false)

const presetOptions = computed(() =>
  AI_PROVIDER_PRESETS.map((preset) => ({
    value: preset.id,
    label: t(`settings.aiPresets.${preset.id}`),
  })),
)

const showApiKey = computed(() => presetRequiresApiKey(providerPreset.value))
const dialogTitle = computed(() =>
  props.provider ? t('settings.aiEditProvider') : t('settings.aiAddProvider'),
)

watch(
  () => props.visible,
  (open) => {
    if (!open) return
    clearKey.value = false
    apiKeyDraft.value = ''
    if (props.provider) {
      name.value = props.provider.name
      providerPreset.value = props.provider.providerPreset
      baseUrl.value = props.provider.baseUrl
      description.value = props.provider.description ?? ''
    } else {
      const applied = applyProviderPreset('openai')
      name.value = ''
      providerPreset.value = 'openai'
      baseUrl.value = applied.aiBaseUrl
      description.value = ''
    }
  },
)

watch(providerPreset, (preset) => {
  if (!props.visible) return
  if (props.provider && props.provider.providerPreset === preset) {
    baseUrl.value = props.provider.baseUrl
    return
  }
  baseUrl.value = applyProviderPreset(preset).aiBaseUrl
})

function onSave() {
  if (!name.value.trim() || !baseUrl.value.trim()) return
  emit('save', {
    name: name.value.trim(),
    providerPreset: providerPreset.value,
    baseUrl: baseUrl.value.trim(),
    description: description.value.trim() || undefined,
    apiKey: apiKeyDraft.value.trim() || undefined,
    clearApiKey: clearKey.value,
  })
}

function onClearKey() {
  clearKey.value = true
  apiKeyDraft.value = ''
}
</script>

<template>
  <ZqDialog :visible="visible" :title="dialogTitle" width="480px" @close="emit('close')">
    <div class="provider-dialog-form">
      <ZqFormItem :label="t('settings.aiProviderName')" required>
        <ZqInput v-model="name" :placeholder="t('settings.aiProviderNamePlaceholder')" />
      </ZqFormItem>

      <ZqFormItem :label="t('settings.aiProviderType')" required>
        <ZqSelect
          v-model="providerPreset"
          :options="presetOptions"
          :allow-custom="false"
        />
      </ZqFormItem>

      <ZqFormItem :label="t('settings.aiBaseUrl')" required>
        <ZqInput
          v-model="baseUrl"
          :placeholder="t('settings.aiBaseUrlPlaceholder')"
        />
      </ZqFormItem>

      <ZqFormItem v-if="showApiKey" :label="t('settings.aiApiKey')">
        <ZqInput
          v-model="apiKeyDraft"
          type="password"
          :placeholder="hasApiKey && !clearKey ? '••••••••' : t('settings.aiApiKeyPlaceholder')"
        />
        <div class="provider-dialog-form__key-actions">
          <span
            class="key-status"
            :class="{ configured: hasApiKey && !clearKey }"
          >
            {{ hasApiKey && !clearKey ? t('settings.aiKeyConfigured') : t('settings.aiKeyNotConfigured') }}
          </span>
          <ZqButton
            v-if="hasApiKey && !clearKey"
            size="small"
            variant="default"
            @click="onClearKey"
          >
            {{ t('settings.aiClearApiKey') }}
          </ZqButton>
        </div>
        <p v-if="isWebPlatform" class="hint warn">{{ t('settings.aiWebKeyWarning') }}</p>
      </ZqFormItem>

      <ZqFormItem :label="t('settings.aiProviderDescription')">
        <ZqInput
          v-model="description"
          :placeholder="t('settings.aiProviderDescriptionPlaceholder')"
        />
      </ZqFormItem>
    </div>

    <template #footer>
      <ZqButton @click="emit('close')">{{ t('dialog.cancel') }}</ZqButton>
      <ZqButton variant="primary" @click="onSave">{{ t('dialog.confirm') }}</ZqButton>
    </template>
  </ZqDialog>
</template>

<style scoped>
.provider-dialog-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.provider-dialog-form__key-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
}

.key-status {
  font-size: 12px;
  color: var(--text-secondary);
}

.key-status.configured {
  color: #16a34a;
}

.hint {
  font-size: 12px;
  color: var(--text-secondary);
  margin: 6px 0 0;
}

.hint.warn {
  color: #d97706;
}
</style>
