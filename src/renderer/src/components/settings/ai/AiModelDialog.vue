<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ZqDialog from '@/components/ui/ZqDialog.vue'
import ZqButton from '@/components/ui/ZqButton.vue'
import { ZqFormItem, ZqInput, ZqSelect, ZqSwitch } from '@/components/ui/form'
import type { AiManagedModel, AiProviderProfile } from '../../../../../shared/ai/types'

const props = defineProps<{
  visible: boolean
  model?: AiManagedModel | null
  providers: AiProviderProfile[]
}>()

const emit = defineEmits<{
  close: []
  save: [
    payload: {
      providerId: string
      model: string
      label?: string
      setAsDefault: boolean
    },
  ]
}>()

const { t } = useI18n()

const providerId = ref('')
const model = ref('')
const label = ref('')
const setAsDefault = ref(true)

const providerOptions = computed(() =>
  props.providers.map((provider) => ({
    value: provider.id,
    label: provider.name,
  })),
)

const dialogTitle = computed(() =>
  props.model ? t('settings.aiEditModel') : t('settings.aiAddModel'),
)

watch(
  providerOptions,
  (options) => {
    if (!options.some((opt) => opt.value === providerId.value)) {
      providerId.value = options[0]?.value ?? ''
    }
  },
  { immediate: true },
)

watch(
  () => props.visible,
  (open) => {
    if (!open) return
    if (props.model) {
      providerId.value = props.model.providerId
      model.value = props.model.model
      label.value = props.model.label ?? ''
      setAsDefault.value = false
    } else {
      providerId.value = props.providers[0]?.id ?? ''
      model.value = ''
      label.value = ''
      setAsDefault.value = true
    }
  },
)
</script>

<template>
  <ZqDialog :visible="visible" :title="dialogTitle" width="480px" @close="emit('close')">
    <div class="model-dialog-form">
      <ZqFormItem :label="t('settings.aiModelProvider')" required>
        <ZqSelect
          v-model="providerId"
          :options="providerOptions"
          :allow-custom="false"
          :disabled="providers.length === 0"
          :placeholder="t('settings.aiAddProviderFirst')"
        />
      </ZqFormItem>

      <ZqFormItem :label="t('settings.aiModelName')">
        <ZqInput
          v-model="label"
          :placeholder="t('settings.aiModelNamePlaceholder')"
        />
      </ZqFormItem>

      <ZqFormItem :label="t('settings.aiModelId')" required>
        <ZqInput
          v-model="model"
          :placeholder="t('settings.aiModelPlaceholder')"
        />
      </ZqFormItem>

      <div v-if="!props.model" class="model-dialog-form__default">
        <div class="model-dialog-form__default-label">
          <span>{{ t('settings.aiSetDefault') }}</span>
          <span class="desc">{{ t('settings.aiActiveModelDesc') }}</span>
        </div>
        <ZqSwitch v-model="setAsDefault" />
      </div>
    </div>

    <template #footer>
      <ZqButton @click="emit('close')">{{ t('dialog.cancel') }}</ZqButton>
      <ZqButton
        variant="primary"
        :disabled="!providerId || !model.trim()"
        @click="
          emit('save', {
            providerId,
            model: model.trim(),
            label: label.trim() || undefined,
            setAsDefault,
          })
        "
      >
        {{ t('dialog.confirm') }}
      </ZqButton>
    </template>
  </ZqDialog>
</template>

<style scoped>
.model-dialog-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.model-dialog-form__default {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 4px;
}

.model-dialog-form__default-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.model-dialog-form__default-label span:first-child {
  font-size: 14px;
  font-weight: 500;
}

.model-dialog-form__default-label .desc {
  font-size: 12px;
  color: var(--text-secondary);
}
</style>
