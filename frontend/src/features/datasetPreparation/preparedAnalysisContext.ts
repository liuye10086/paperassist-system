import { createContext } from 'react'
import type { PreparedDatasetAnalysisSource } from '../analysis/datasetSource'

export const PreparedAnalysisContext = createContext<((source: PreparedDatasetAnalysisSource) => void) | null>(null)
