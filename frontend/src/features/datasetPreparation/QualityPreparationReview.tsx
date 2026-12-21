import ActionToast from '../../shared/components/ActionToast'
import useDraftLeaveGuard, {type RegisterLeaveGuard} from '../projects/useDraftLeaveGuard'
import { useState } from 'react'
import { useI18n } from '../../shared/i18n'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import SourceSummary from '../analysis/SourceSummary'
import { sameSource } from '../analysis/datasetSource'
import PreparedAnalysisAction from './PreparedAnalysisAction'
import { statusNames } from '../tasks/taskTypes'
import { isQualityRecipe, type QualityReview, type QualityRecipe } from './qualityApi'
import QualityEditor from './QualityEditor'
import QualityImpacts from './QualityImpacts'
import QualitySummary, { independentPlanMessage, QualityPolicyView } from './QualitySummary'

export default function QualityPreparationReview({ projectId, review, blocked, busy, error, onReload, registerLeaveGuard, unchanged, canFollow, onDecision }: {
 projectId: string; review: QualityReview; blocked: boolean; busy: boolean; error: string
 onReload: () => void; registerLeaveGuard?: RegisterLeaveGuard
 unchanged: boolean; canFollow: boolean; onDecision: (recipe: QualityRecipe | null) => void
}) {
 const { t } = useI18n()
 const [draft, setDraft] = useState(review.recipe)
 const [editing, setEditing] = useState(false)
 useDraftLeaveGuard(registerLeaveGuard, editing && JSON.stringify(draft) !== JSON.stringify(review.recipe), busy)
 const waiting = !blocked && review.task.status === 'waiting_confirmation' &&
   review.wait?.status === 'open' && review.wait.task_revision === review.task.revision
 const rules = <>
  <QualityPolicyView recipe={review.recipe} />
  {review.preview && <QualitySummary summary={review.preview} baseVersion={review.source.dataset_version} />}
 </>
 return <section className="preparation-panel" aria-label={t('质量预览与确认')} aria-busy={busy}><h4>{t('质量预览与确认')}</h4><button type="button" disabled={busy} onClick={onReload}>{t('重新读取整理任务')}</button>
 <SourceSummary source={review.source} /><p role="status">{t(statusNames[review.task.status])}</p><p>{t('锁定直接父版本 v{version}，不会自动切换最新版本。', { version: review.source.dataset_version })}</p>{error && <ActionToast tone="error">{t(error)}</ActionToast>}
 {editing ? <><p className="warning-panel">{t('规则已进入编辑；原预览不可确认，重新生成完整预览后再确认。')}</p><QualityEditor projectId={projectId} source={review.source} recipe={draft} onChange={setDraft} disabled={busy || blocked} /></> :
  unchanged && review.preview?.impact_count === 0 ? <>
    <p>{t('未发现缺失、空行、重复或异常候选。未改值，未排除记录。')}</p>
    <details className="preparation-details"><summary>{t('查看质量指标和完整规则')}</summary>{rules}</details>
    {review.impact_download_url && <ProjectDownloadLink href={review.impact_download_url} filename="quality-receipt.json">{t('下载完整质量回执')}</ProjectDownloadLink>}
  </> : <>
    {rules}
    {review.impact_url && review.impact_download_url && <QualityImpacts projectId={projectId} source={review.source} url={review.impact_url} downloadUrl={review.impact_download_url} checkpointId={review.checkpoint_id} />}
  </>}
 {waiting && !editing && canFollow && review.preview && <p>{t('保留全部 {count} 行原值。确认后打开分析配置，不会运行分析。', { count: review.preview.retained_record_count })}</p>}
 {waiting && <div className="structure-actions">{editing ? <button type="button" className="button-primary" disabled={busy || !isQualityRecipe(draft)} onClick={() => onDecision(draft)}>{t('重新生成预览')}</button> : <>
   <button type="button" className="button-primary" disabled={busy || !review.preview?.retained_record_count || !review.impact_url || !review.impact_download_url} onClick={() => onDecision(null)}>{t(canFollow ? '确认质控并进入分析' : '确认并发布')}</button>
   <button type="button" disabled={busy} onClick={() => setEditing(true)}>{t('修改规则')}</button>
 </>}</div>}
 {['waiting_confirmation', 'waiting_input'].includes(review.task.status) && <p className="muted">{t('离开页面后任务仍等待确认，可在任务中心继续。')}</p>}<p>{t(independentPlanMessage)}</p>{review.result && <p>{t('已发布：原始数据 v{raw} · 整理数据 v{prepared}', { raw: review.result.parent_dataset_version, prepared: review.result.version })}</p>}
 {review.task.status === 'succeeded' && !busy && !blocked && review.result?.task_id === review.task.id &&
   sameSource(review.result.base_source, review.source) && <PreparedAnalysisAction version={review.result}/>}
 </section>
}
