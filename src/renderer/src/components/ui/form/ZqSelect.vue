<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, ChevronDown } from '@/components/icons'

export interface ZqSelectOption {
  value: string
  label?: string
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    options?: string[] | ZqSelectOption[]
    placeholder?: string
    loading?: boolean
    disabled?: boolean
    allowCustom?: boolean
    emptyText?: string
  }>(),
  {
    options: () => [],
    placeholder: '',
    loading: false,
    disabled: false,
    allowCustom: true,
    emptyText: '',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const rootRef = ref<HTMLElement>()
const open = ref(false)
const query = ref('')
let blurTimer: ReturnType<typeof setTimeout> | null = null

const normalizedOptions = computed<ZqSelectOption[]>(() =>
  (props.options ?? []).map((item) =>
    typeof item === 'string' ? { value: item, label: item } : item,
  ),
)

function clearBlurTimer() {
  if (blurTimer != null) {
    clearTimeout(blurTimer)
    blurTimer = null
  }
}

function blurInput() {
  const input = rootRef.value?.querySelector('input')
  input?.blur()
}

const selectedOption = computed(() =>
  normalizedOptions.value.find((opt) => opt.value === props.modelValue),
)

const selectedLabel = computed(() => selectedOption.value?.label ?? '')

const displayValue = computed(() =>
  props.allowCustom ? query.value : selectedLabel.value,
)

const filteredOptions = computed(() => {
  if (!props.allowCustom) return normalizedOptions.value
  const q = query.value.trim().toLowerCase()
  if (!q) return normalizedOptions.value
  return normalizedOptions.value.filter((opt) => {
    const label = (opt.label ?? opt.value).toLowerCase()
    return label.includes(q) || opt.value.toLowerCase().includes(q)
  })
})

const showCreateHint = computed(
  () =>
    props.allowCustom &&
    query.value.trim() &&
    !normalizedOptions.value.some((opt) => opt.value === query.value.trim()),
)

watch(
  () => props.modelValue,
  (value) => {
    if (props.allowCustom) {
      query.value = value
    }
  },
)

watch(
  () => [props.modelValue, normalizedOptions.value] as const,
  () => {
    if (!props.allowCustom) {
      query.value = selectedLabel.value
    }
  },
  { immediate: true },
)

function toggleOpen() {
  if (props.disabled) return
  clearBlurTimer()
  open.value = !open.value
}

function close() {
  open.value = false
}

function selectOption(value: string) {
  clearBlurTimer()
  const opt = normalizedOptions.value.find((item) => item.value === value)
  query.value = props.allowCustom ? value : (opt?.label ?? value)
  emit('update:modelValue', value)
  close()
  // Release focus so the next click on the control fires focus/click reliably
  blurInput()
}

function onInput(e: Event) {
  if (!props.allowCustom) return
  const value = (e.target as HTMLInputElement).value
  query.value = value
  emit('update:modelValue', value)
}

function onFocus() {
  if (props.disabled) return
  if (!props.allowCustom) {
    query.value = selectedLabel.value
  }
  open.value = true
}

/** Readonly selects stay focused after pick; click must reopen without a new focus event. */
function onInputClick() {
  if (props.disabled || props.allowCustom) return
  open.value = true
}

function onBlur() {
  clearBlurTimer()
  blurTimer = window.setTimeout(() => {
    blurTimer = null
    if (props.allowCustom) {
      emit('update:modelValue', query.value.trim())
    } else {
      query.value = selectedLabel.value
    }
    close()
  }, 120)
}

function handleClickOutside(e: MouseEvent) {
  if (rootRef.value && !rootRef.value.contains(e.target as Node)) {
    close()
  }
}

watch(open, (isOpen) => {
  if (isOpen) {
    setTimeout(() => document.addEventListener('mousedown', handleClickOutside), 0)
  } else {
    document.removeEventListener('mousedown', handleClickOutside)
  }
})

onBeforeUnmount(() => {
  clearBlurTimer()
  document.removeEventListener('mousedown', handleClickOutside)
})
</script>

<template>
  <div ref="rootRef" class="zq-select" :class="{ open, disabled, readonly: !allowCustom }">
    <div class="zq-select__control" @mousedown="!allowCustom && clearBlurTimer()">
      <input
        class="zq-select__input"
        :value="displayValue"
        :placeholder="placeholder"
        :disabled="disabled"
        :readonly="!allowCustom"
        @input="onInput"
        @focus="onFocus"
        @click="onInputClick"
        @blur="onBlur"
      />
      <button
        type="button"
        class="zq-select__trigger"
        :disabled="disabled"
        tabindex="-1"
        @mousedown.prevent="clearBlurTimer()"
        @click="toggleOpen"
      >
        <ChevronDown :size="14" :stroke-width="2" class="zq-select__chevron" />
      </button>
    </div>

    <Transition name="zq-select-dropdown">
      <div v-if="open" class="zq-select__dropdown">
        <div v-if="loading" class="zq-select__empty">{{ emptyText || '...' }}</div>
        <template v-else>
          <button
            v-for="opt in filteredOptions"
            :key="opt.value"
            type="button"
            class="zq-select__option"
            :class="{ selected: opt.value === modelValue }"
            @mousedown.prevent
            @click="selectOption(opt.value)"
          >
            <span class="zq-select__option-label">{{ opt.label ?? opt.value }}</span>
            <Check
              v-if="opt.value === modelValue"
              :size="14"
              :stroke-width="2.5"
              class="zq-select__option-check"
            />
          </button>
          <div v-if="showCreateHint" class="zq-select__hint">
            {{ query.trim() }}
          </div>
          <div v-if="!filteredOptions.length && !showCreateHint" class="zq-select__empty">
            {{ emptyText || '—' }}
          </div>
        </template>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.zq-select {
  position: relative;
  width: 100%;
}

.zq-select.disabled {
  opacity: 0.6;
}

.zq-select.readonly .zq-select__input {
  cursor: pointer;
  caret-color: transparent;
}

.zq-select__control {
  display: flex;
  align-items: center;
  height: 36px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-input);
  transition: border-color 0.15s, box-shadow 0.15s;
}

.zq-select.open .zq-select__control,
.zq-select__control:focus-within {
  border-color: var(--accent-color);
  box-shadow: 0 0 0 2px var(--accent-shadow);
}

.zq-select__input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0 0 0 12px;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 14px;
  font-family: inherit;
  outline: none;
}

.zq-select__trigger {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
}

.zq-select__trigger:disabled {
  cursor: not-allowed;
}

.zq-select__chevron {
  transition: transform 0.2s ease;
}

.zq-select.open .zq-select__chevron {
  transform: rotate(180deg);
}

.zq-select__dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 20;
  max-height: 240px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-editor);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
}

.zq-select__option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 8px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.zq-select__option:hover {
  background: var(--bg-hover);
}

.zq-select__option.selected {
  background: var(--accent-shadow);
  color: var(--accent-color);
  font-weight: 500;
}

.zq-select__option-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zq-select__option-check {
  flex-shrink: 0;
  color: var(--accent-color);
}

.zq-select__hint,
.zq-select__empty {
  padding: 8px 10px;
  font-size: 12px;
  color: var(--text-secondary);
}

.zq-select__hint {
  border-top: 1px dashed var(--border-color);
  color: var(--text-primary);
}

.zq-select-dropdown-enter-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.zq-select-dropdown-leave-active {
  transition: opacity 0.08s ease, transform 0.08s ease;
}

.zq-select-dropdown-enter-from,
.zq-select-dropdown-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
