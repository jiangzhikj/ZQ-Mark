<script setup lang="ts">
import { computed, inject } from 'vue'
import type { ZqTabsContext } from './ZqTabs.vue'

const props = withDefaults(
  defineProps<{
    value: string
    label?: string
    disabled?: boolean
  }>(),
  {
    label: '',
    disabled: false,
  },
)

const tabs = inject<ZqTabsContext>('zqTabs')
if (!tabs) {
  throw new Error('ZqTab must be used inside ZqTabs')
}

const isActive = computed(() => tabs.active.value === props.value)
const sizeClass = computed(() => `zq-tab--${tabs.size.value}`)

function onClick() {
  if (props.disabled) return
  tabs.select(props.value)
}
</script>

<template>
  <button
    type="button"
    role="tab"
    class="zq-tab"
    :class="[sizeClass, { active: isActive, disabled }]"
    :aria-selected="isActive"
    :disabled="disabled"
    @click="onClick"
  >
    <slot>{{ label }}</slot>
  </button>
</template>

<style scoped>
.zq-tab {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, box-shadow 0.15s;
  white-space: nowrap;
}

.zq-tab--medium {
  min-height: 30px;
  padding: 0 14px;
  border-radius: 7px;
  font-size: 13px;
}

.zq-tab--small {
  min-height: 26px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 12px;
}

.zq-tab:hover:not(.disabled):not(.active) {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.zq-tab.active {
  background: var(--bg-editor);
  color: var(--accent-color);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.zq-tab.disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
