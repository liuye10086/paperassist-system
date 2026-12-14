import type {ReactNode} from 'react'
import DetailDialog from '../../shared/components/DetailDialog'
import {useI18n} from '../../shared/i18n'

type Step = readonly [title: string, description: string]
type Props = {
  name: string
  title: string
  steps: readonly Step[]
  actions: ReactNode
  children?: ReactNode
}

export default function AssayGuide({name, title, steps, actions, children}: Props) {
  const {t} = useI18n()
  return <article className="rna-execution-guide" aria-label={name}>
    <header>
      <svg viewBox="0 0 40 40" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M10 6c0 19 20 9 20 28M30 6c0 19-20 9-20 28M14 9h12M17 14h6m-6 12h6m-9 5h12"/>
      </svg>
      <h3>{title}</h3>
      <DetailDialog title={title} trigger={t('查看步骤说明')}>
        <ol className="assay-step-details">{steps.map(([label, detail]) =>
          <li key={label}><strong>{t(label)}</strong><p>{detail}</p></li>
        )}</ol>
      </DetailDialog>
    </header>
    <ol className="assay-path">{steps.map(([label])=><li key={label}><h4>{t(label)}</h4></li>)}</ol>
    <div className="assay-actions">{actions}</div>
    {children}
  </article>
}
