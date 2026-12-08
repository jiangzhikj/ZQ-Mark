import type { AiActionId, AiPolishStyleId } from './types'

export interface AiActionMeta {
  id: AiActionId
  icon: string
  group?: 'edit' | 'write' | 'continue'
}

export const AI_POLISH_STYLES: AiPolishStyleId[] = ['formal', 'casual', 'academic', 'concise']

export const AI_ACTIONS: AiActionMeta[] = [
  { id: 'polish', icon: 'Sparkles', group: 'edit' },
  { id: 'rewrite', icon: 'Pencil', group: 'edit' },
  { id: 'translate', icon: 'Languages', group: 'edit' },
  { id: 'fixGrammar', icon: 'ScanSearch', group: 'edit' },
  { id: 'expand', icon: 'Maximize2', group: 'write' },
  { id: 'shorten', icon: 'Minimize2', group: 'write' },
  { id: 'continue', icon: 'ArrowRight', group: 'continue' },
]

export const DEFAULT_AI_ACTION: AiActionId = 'polish'

export function getAiActionMeta(id: AiActionId): AiActionMeta | undefined {
  return AI_ACTIONS.find((a) => a.id === id)
}

export function actionRequiresSelection(id: AiActionId): boolean {
  return id !== 'continue'
}
