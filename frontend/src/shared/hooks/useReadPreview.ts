import { createContext, useContext, useLayoutEffect } from 'react'

// Only the open project's step container owns these previews. Never use one
// to authorize a change or decide which version to submit.
export const ReadPreviews = createContext<Map<string, unknown> | null>(null)

export function useReadPreview<T>(url: string, data: T | null, valid: boolean) {
  const previews = useContext(ReadPreviews)
  useLayoutEffect(() => {
    if (!url || !previews) return
    if (!valid) previews.delete(url)
    else if (data !== null) previews.set(url, data)
  }, [url, data, valid, previews])
  return valid && url && data === null ? (previews?.get(url) as T | undefined) ?? null : null
}
