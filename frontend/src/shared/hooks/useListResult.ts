import { useState } from 'react'

// Keep one successful result for display while a filter or page request is pending.
// Use the current read directly for actions and for validating the new page.
export function useListResult<T>(read: { data: T | null; valid: boolean; error: string }, active: boolean, scope = '') {
  const [previous, setPrevious] = useState<{ scope: string; data: T } | null>(null)
  const visible = active && read.valid && !read.error
  const data = visible ? read.data ?? (previous?.scope === scope ? previous.data : null) : null
  if (data === null) {
    if (previous) setPrevious(null)
  } else if (previous?.scope !== scope || previous.data !== data) {
    setPrevious({ scope, data })
  }
  return data
}
