import { useState, type ReactNode } from 'react'

// Defer expensive reads until a user opens this part of a workflow. Once
// opened, keep local drafts and in-flight requests alive across stage changes.
export function OnFirstVisit({ active, children }: { active: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active)
  if (active && !visited) setVisited(true)
  return active || visited ? children : null
}
