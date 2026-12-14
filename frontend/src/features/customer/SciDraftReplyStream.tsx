import {useEffect, useEffectEvent, useLayoutEffect, useMemo, useState} from 'react'
import type {DraftReplyPart, Section} from './useSciDraftRead'

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {granularity: 'grapheme'}) : null
const maxRevealMs = 900
const msPerCharacter = 36

function characterStarts(text: string) {
  if (segmenter) return Array.from(segmenter.segment(text), ({index}) => index)
  const starts: number[] = []
  let index = 0
  for (const character of text) {
    starts.push(index)
    index += character.length
  }
  return starts
}

function measureReply(parts: DraftReplyPart[]) {
  const chunks = []
  let total = 0
  for (const part of parts) {
    const starts = characterStarts(part.text)
    chunks.push({...part, offset: total, starts})
    total += starts.length
  }
  return {chunks, total}
}

type Props = {
  parts: DraftReplyPart[]
  sections: Pick<Section, 'id' | 'heading'>[]
  onReveal?: () => void
}

export default function SciDraftReplyStream(props: Props) {
  return <Reply key={props.parts[0]?.section_id ?? 'advice'} {...props}/>
}

function Reply({parts, sections, onReveal}: Props) {
  const {chunks, total} = useMemo(() => measureReply(parts), [parts])
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  const [count, setCount] = useState(0)
  const visible = reducedMotion ? total : Math.min(count, total)
  const readVisible = useEffectEvent(() => visible)
  const reveal = useEffectEvent(() => onReveal?.())

  useEffect(() => {
    const start = readVisible()
    const pending = total - start
    if (reducedMotion || pending === 0) return
    const duration = Math.min(maxRevealMs, pending * msPerCharacter)
    let firstFrame: number | undefined
    let frame: number
    function advance(now: number) {
      firstFrame ??= now
      const next = start + Math.min(pending, Math.max(1, Math.floor(pending * (now - firstFrame) / duration)))
      setCount(next)
      if (next < total) frame = requestAnimationFrame(advance)
    }
    frame = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(frame)
  }, [total, reducedMotion])

  const displayed = chunks.flatMap(part => {
    const length = visible - part.offset
    if (length <= 0 || !part.text) return []
    const heading = chunks.length > 1 ? sections.find(section => section.id === part.section_id)?.heading : undefined
    return [{section: part.section_id, heading, text: part.text.slice(0, part.starts[length])}]
  })
  // Polling may replace a reply with different prose of the same length.
  const signature = displayed.length ? JSON.stringify(displayed) : ''
  useLayoutEffect(() => {
    if (signature) reveal()
  }, [signature])

  if (!displayed.length) return null
  return <div className="sci-revision-preview-reply" aria-live="off">
    {displayed.map(part => <div key={part.section ?? 'advice'}>
      {part.heading && <strong>{part.heading}</strong>}
      <p>{part.text}</p>
    </div>)}
  </div>
}
