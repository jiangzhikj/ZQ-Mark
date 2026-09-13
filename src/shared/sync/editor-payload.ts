/** Editor content collected from the parent window for sync */

export interface SyncEditorPayload {
  html: string
  fileName: string
  docPath?: string | null
}
