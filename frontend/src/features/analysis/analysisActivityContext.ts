import { createContext, useContext } from 'react'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'

export const AnalysisActivityContext = createContext<{ register?: RegisterLeaveGuard; canLeave: () => boolean }>({ canLeave: () => true })
export function useAnalysisRegisterLeaveGuard() { return useContext(AnalysisActivityContext).register }
export function useAnalysisCanLeave() { return useContext(AnalysisActivityContext).canLeave }
export function useAnalysisLeaveGuard(dirty: boolean | (() => boolean), pending: boolean | (() => boolean)) {
  // Analysis controls can hold local edits that are not restored on re-entry.
  useDraftLeaveGuard(useAnalysisRegisterLeaveGuard(), dirty, pending, false)
}
