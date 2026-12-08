import { ref } from 'vue'

const aiEnabledState = ref(false)

export function setSlashAiAvailable(enabled: boolean): void {
  aiEnabledState.value = enabled
}

export function isSlashAiAvailable(): boolean {
  return aiEnabledState.value
}
