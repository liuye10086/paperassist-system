import PagedList from '../../shared/components/PagedList'
import { useState } from 'react'
import ModuleViews, { ModuleView } from '../../shared/components/ModuleViews'
import ProjectDownloadLink from '../../shared/components/ProjectDownloadLink'
import { useI18n } from '../../shared/i18n'
import { deliveryMemberContainsPdf } from '../../shared/pdfDelivery'
import useDraftLeaveGuard, { type RegisterLeaveGuard } from '../projects/useDraftLeaveGuard'
import { OperationStatus } from '../research-results/ResearchShared'
import useResearchDraft from '../research-results/useResearchDraft'
import { useDocumentVisible } from '../tasks/useDocumentVisible'
import { intakeRequest } from './api'
import {
  deliveryBase, deliveryStageLabels, stageName, type AcceptanceEvent, type AcceptanceWrite,
  type DeliveryPackage, type DeliverySnapshot,
} from './deliveryPackageContracts'
import useDeliveryOperation from './useDeliveryOperation'
import useDeliveryRead from './useDeliveryRead'

const zipStageLabels: Record<string, string> = {
  ...deliveryStageLabels, publishing: '正在保存 ZIP', published: 'ZIP 已生成',
}

type Props = {
  projectId: string
  deliveryId: string
  snapshot: DeliverySnapshot
  active: boolean
  registerLeaveGuard?: RegisterLeaveGuard
}

function useSnapshotZip(props: Props, reload: number) {
  const { projectId, deliveryId, snapshot, active } = props
  const base = deliveryBase(projectId, deliveryId) + '/snapshots/' + encodeURIComponent(snapshot.id)
  const visible = useDocumentVisible()
  const [revision, setRevision] = useState(0)
  const operation = useDeliveryOperation<DeliveryPackage>(projectId, deliveryId, 'package:' + snapshot.id,
    () => setRevision(v => v + 1))
  const reading = active && visible && operation.valid
  const status = useDeliveryRead(reading ? JSON.stringify([base, reload, revision]) : null,
    signal => intakeRequest<DeliveryPackage>(base + '/package', { signal }),
    '封包或接受历史读取失败，请重试。', value => !!value.task && ['queued', 'running'].includes(value.task.status))
  return { projectId, snapshot, base, status, operation, reading }
}

function ZipControls({ zip, analyst }: { zip: ReturnType<typeof useSnapshotZip>; analyst: boolean }) {
  const { t } = useI18n()
  const { snapshot, projectId, status, operation, reading, base } = zip
  const pack = status.data
  const task = pack?.task
  const progress = pack?.progress
  const containsPdf = snapshot.members.some(deliveryMemberContainsPdf)
  const time = new Date(snapshot.created_at)
  const filename = !analyst ? 'delivery-' + snapshot.id + '.zip' : snapshot.mode === 'complete' ? undefined
    : `${t('分析交付')} - ${t(stageName(snapshot.stage))} - ${time.toLocaleDateString('sv-SE')} ${time.toLocaleTimeString('sv-SE').replaceAll(':','-')}.zip`
  return <>
    {task ? <>
      <p role="status">{analyst && task.status === 'succeeded' ? t('ZIP 已生成') : <>
        {t(task.status === 'succeeded' ? '已完成' : task.status === 'failed' ? '执行失败'
          : task.status === 'queued' ? '待执行' : '运行中')} · {t(progress?.stage ? zipStageLabels[progress.stage] ?? '阶段信息待核对' : '尚无阶段记录')}
        {progress?.stage === 'source_verification' && typeof progress.total_members === 'number' &&
          <span> {progress.completed_members ?? '—'} / {progress.total_members} {t('所选成员')}</span>}
      </>}
      </p>
      {!analyst && typeof progress?.stage_elapsed_seconds === 'number' &&
        <p>{t('此阶段已记录耗时')} {progress.stage_elapsed_seconds.toFixed(1)} {t('秒')} · {t('第几次尝试')} {progress.attempt_no ?? '—'}</p>}
      {!analyst && progress?.stages && <section aria-label={t('已记录阶段与耗时')}><ol>{progress.stages.map((p, i) =>
        <li key={i}>{t(zipStageLabels[p.stage] ?? '阶段信息待核对')} · {p.started_at} → {p.ended_at ?? t('尚未结束')} · {p.elapsed_seconds.toFixed(1)} {t('秒')}</li>)}</ol></section>}
      <a href={`#project=${encodeURIComponent(projectId)}&section=tasks&task=${encodeURIComponent(task.id)}`}>
        {t(task.status === 'failed' && !containsPdf ? '查看任务并恢复原任务' : analyst ? '查看打包任务' : '查看原封包任务')}
      </a>
    </> : !containsPdf && <button type="button" disabled={!pack || operation.busy || operation.unknown || !reading}
      onClick={() => void operation.submit('package', base + '/package', {}, base + '/package')}>
      {t(analyst ? '生成 ZIP' : '创建此快照的统一 ZIP')}
    </button>}
    {task?.status === 'succeeded' && pack?.download_url === base + '/download' && !containsPdf &&
      <ProjectDownloadLink href={pack.download_url} filename={filename}>{t(analyst ? '下载 ZIP' : '下载此固定交付 ZIP')}</ProjectDownloadLink>}
    <OperationStatus operation={{ ...operation, retryable: operation.retryable && !containsPdf }}/>
  </>
}

export function AnalystZip(props: Props) {
  const { t } = useI18n()
  const [reload, setReload] = useState(0)
  const zip = useSnapshotZip(props, reload)
  const { status, operation } = zip
  useDraftLeaveGuard(props.registerLeaveGuard, false, operation.busy || operation.unknown)
  if (!operation.valid) return null
  return <div role="group" aria-label={t('生成和下载 ZIP')} className="analyst-delivery-actions">
    {status.error && <p role="alert">{t(status.error)}</p>}
    {!status.denied && <ZipControls zip={zip} analyst/>}
    {status.error && <button type="button" disabled={operation.busy || !props.active}
      onClick={() => setReload(v => v + 1)}>{t('刷新 ZIP 状态')}</button>}
  </div>
}

export function PackageAndAcceptance(props: Props) {
 const {projectId,deliveryId,snapshot:s,active,registerLeaveGuard}=props
 const {t,locale}=useI18n()
 const [reload,setReload]=useState(0)
 const zip=useSnapshotZip(props,reload)
 const {base,operation:packageOp,status}=zip
 const initial:AcceptanceWrite={snapshot_sha256:s.sha256,kind:'accept',scope:'',reservations:'',comment:'',customer_reply:null,corrects_event_id:null}
 const [draft,setAccept]=useResearchDraft<AcceptanceWrite>(projectId,`delivery-acceptance:${deliveryId}:${s.id}`,()=>initial)
 const accept=draft.snapshot_sha256===s.sha256?draft:initial
 const acceptOp=useDeliveryOperation<AcceptanceEvent>(projectId,deliveryId,'acceptance:'+s.id,()=>setAccept(initial))
 const valid=packageOp.valid&&acceptOp.valid
 const reading=zip.reading&&valid
 const history=useDeliveryRead(reading?JSON.stringify([base,reload]):null,async signal=>{
  const result=await intakeRequest<{items:AcceptanceEvent[]}>(base+'/acceptances',{signal})
  if(result.items.some(item=>item.snapshot_id&&item.snapshot_id!==s.id||item.snapshot_sha256&&item.snapshot_sha256!==s.sha256))
   throw Error('Acceptance snapshot mismatch')
  return result.items
 },'封包或接受历史读取失败，请重试。')
 const pending=packageOp.busy||packageOp.unknown||acceptOp.busy||acceptOp.unknown
 const dirty=!!(accept.scope||accept.comment||accept.reservations||accept.customer_reply||accept.corrects_event_id||accept.kind!=='accept')
 useDraftLeaveGuard(registerLeaveGuard,dirty,pending)
 if(!valid)return null
 const error=status.error||history.error
 const refresh=<button type="button" disabled={packageOp.busy||acceptOp.busy||!active} onClick={()=>setReload(r=>r+1)}>{t('读回原封包与接受记录')}</button>
 if(status.denied||history.denied)return <><p role="alert">{t(error)}</p>{refresh}</>
 const events=history.data??[]
 const receipt=acceptOp.value
 const showReceipt=receipt&&(!receipt.snapshot_id||receipt.snapshot_id===s.id)&&receipt.snapshot_sha256===s.sha256
 const records=showReceipt&&!events.some(event=>event.id===receipt.id)?[...events,receipt]:events
 return <>{error&&<p role="alert">{t(error)}</p>}{refresh}
  <ModuleViews label={t('封包与接受')}><ModuleView id="download" title={t('封包与鉴权下载')}>
   <ZipControls zip={zip} analyst={false}/>
  </ModuleView><ModuleView id="history" title={t('接受记录')}><h4>{t('独立接受事件（追加保存）')}</h4><p>{t('由当前有权用户记录；客户回复为所提供文本，不代表客户本人登录。')}</p><PagedList items={records} pageSize={8}>{rows=><ul>{rows.map(e=><li key={e.id}>{t(e.kind==='accept'?'接受记录':'纠正记录')} · {t('当前有权用户记录')} · {new Date(e.created_at).toLocaleString(locale)}<p>{e.scope}</p><p>{e.reservations}</p><p>{e.comment}</p>{e.customer_reply&&<blockquote>{e.customer_reply}</blockquote>}<p>{t('已绑定此交付版本')}{e.corrects_event_id&&' · '+t('包含对原接受事件的纠正')}</p></li>)}</ul>}</PagedList>
  </ModuleView><ModuleView id="acceptance" title={t('追加接受或纠正记录')}><fieldset disabled={acceptOp.busy||acceptOp.unknown||!active||!history.data}><legend>{t('追加接受或纠正记录')}</legend><label>{t('记录类型')}<select value={accept.kind} onChange={e=>setAccept({...accept,kind:e.target.value as AcceptanceWrite['kind'],corrects_event_id:null})}><option value="accept">{t('接受明确范围')}</option><option value="correction">{t('追加纠正说明')}</option></select></label>{accept.kind==='correction'&&<label>{t('纠正的原事件')}<select value={accept.corrects_event_id??''} onChange={e=>setAccept({...accept,corrects_event_id:e.target.value||null})}><option value="">{t('请选择原接受事件')}</option>{records.map(e=><option key={e.id} value={e.id}>{new Date(e.created_at).toLocaleString(locale)} · {e.scope}</option>)}</select></label>}
   <label>{t('明确接受范围')}<textarea value={accept.scope} maxLength={8000} onChange={e=>setAccept({...accept,scope:e.target.value})}/></label><label>{t('保留项')}<textarea value={accept.reservations} maxLength={8000} onChange={e=>setAccept({...accept,reservations:e.target.value})}/></label><label>{t('接受或纠正意见')}<textarea value={accept.comment} maxLength={8000} onChange={e=>setAccept({...accept,comment:e.target.value})}/></label><label>{t('所提供的客户回复（可空）')}<textarea value={accept.customer_reply??''} maxLength={16000} onChange={e=>setAccept({...accept,customer_reply:e.target.value||null})}/></label><p>{t('本次记录绑定当前查看的固定交付版本')} {s.revision}</p><button type="button" disabled={!accept.scope.trim()||!accept.comment.trim()||accept.kind==='correction'&&!accept.corrects_event_id} onClick={()=>void acceptOp.submit('acceptance',base+'/acceptances',{...accept,snapshot_sha256:s.sha256},base+'/acceptances')}>{t('追加本次记录')}</button>
  </fieldset></ModuleView></ModuleViews><OperationStatus operation={acceptOp}/></>
}
