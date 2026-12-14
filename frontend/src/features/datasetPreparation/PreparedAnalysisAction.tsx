import { useContext } from 'react'
import { useI18n } from '../../shared/i18n'
import { PreparedAnalysisContext } from './preparedAnalysisContext'
import type { PreparedVersion } from './preparationApi'

export default function PreparedAnalysisAction({ version }: { version: PreparedVersion }) {
  const open = useContext(PreparedAnalysisContext)
  const { t } = useI18n()
  if (!open || version.quality_confirmed !== true) return null
  return <button type="button" className="button-primary" onClick={() => open(version.source)}>{t('使用此版本分析')}</button>
}
