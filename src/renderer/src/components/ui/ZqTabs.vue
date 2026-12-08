<script setup lang="ts">
import { computed, provide, type ComputedRef } from 'vue'

export interface ZqTabsContext {
  active: ComputedRef<string>
  select: (value: string) => void
  size: ComputedRef<'small' | 'medium'>
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    size?: 'small' | 'medium'
    block?: boolean
  }>(),
  {
    size: 'medium',
    block: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

function select(value: string) {
  if (value !== props.modelValue) {
    emit('update:modelValue', value)
  }
}

provide<ZqTabsContext>('zqTabs', {
  active: computed(() => props.modelValue),
  select,
  size: computed(() => props.size),
})
</script>

<template>
  <div
    class="zq-tabs"
    role="tablist"
    :class="[`zq-tabs--${size}`, { 'zq-tabs--block': block }]"
  >
    <slot />
  </div>
</template>

<style scoped>
.zq-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-sidebar);
}

.zq-tabs--block {
  display: flex;
  width: 100%;
}

.zq-tabs--block :deep(.zq-tab) {
  flex: 1;
}
</style>
