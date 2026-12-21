import { useContext } from 'react'
import { ReadPreviews, useReadPreview } from '../../shared/hooks/useReadPreview'
import { useResearchRead } from '../research-results/api'

export function useStepRead<T>(url: string, active: boolean, poll?: (value: T) => boolean, refreshKey = 0) {
  const previews = useContext(ReadPreviews)
  const read = useResearchRead<T>(url, active, poll, refreshKey)
  const preview = useReadPreview(url, read.data, read.valid && !read.error)
  function refresh(): void
  function refresh(mode: 'invalidate'): void
  function refresh(mode?: 'invalidate') {
    if (mode === 'invalidate') {
      previews?.delete(url)
      read.refresh(mode)
    } else read.refresh()
  }
  return { ...read, preview: active ? preview : null, refresh }
}
