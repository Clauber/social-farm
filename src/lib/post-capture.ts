export interface PostCapture {
  id: number
  personaId: number
  accountId: number
  url: string
  caption: string
  comments: string[]
  screenshot: string
  capturedAt: number
}

export interface DryRunResult {
  id: number
  draftId: number
  revision: number
  createdAt: number
  captionReadback: string | null
  aiLabel: { offered: boolean; checked: boolean; screenshot?: string } | null
  stopScreen: string | null
  screenshot: string | null
  stopReason: string | null
  cleanup: { discarded: boolean; mediaDeleted: boolean; closed: boolean }
}
