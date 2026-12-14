import {useI18n} from '../../shared/i18n'
import {WorkflowStage} from '../analysis/AnalysisWorkflow'
import {useWorkflowNavigation} from '../analysis/analysisWorkflowContext'

export default function IllustratedReportStep({next}:{next:'figure'|'explanation'}) {
  const {t}=useI18n()
  const navigation=useWorkflowNavigation()
  return <WorkflowStage stage="report">
    <section className="word-report artifact-panel">
      <div className="section-heading"><h3>{t('含图表和解释的 Word 报告')}</h3></div>
      <p>{t('此报告使用已保存的图表和分析解释。')}</p>
      {navigation && <button type="button" onClick={()=>navigation.setStage(next)}>
        {t(next==='figure'?'前往图表':'前往分析解释')}
      </button>}
    </section>
  </WorkflowStage>
}
