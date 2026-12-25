import { create } from 'zustand'

export interface PwaUpdate {
  apply: () => void
  dismiss: () => void
}

/** The new version that waits to be used, if any. */
export const usePwaUpdate = create<{ update: PwaUpdate | null }>(() => ({ update: null }))
