import {useEffect,useId,useState} from 'react'
import {useI18n} from '../../shared/i18n'
import VersionLabel from '../../shared/VersionLabel'
import type {ManuscriptVersion} from './manuscriptTypes'
import WritingBundlePreview from './WritingBundlePreview'
import SciLengthTarget from '../customer/SciLengthTarget'
import ThesisLengthTarget from '../customer/ThesisLengthTarget'
import {intactBundle,materialsChanged} from './useCustomerWritingSubmit'
import type {Bundle,WritingCapabilities} from './writingLiveTypes'
import WritingNotice from './WritingNotice'

type Props={
 bundle:Bundle|null;version:ManuscriptVersion;capabilities:WritingCapabilities|null;customerThesis:boolean
 /** This version already has a writing request: the page warns about the new fee. */
 generated:boolean
 /** A request of this version is still queued or running: generating again waits until it ends. */
 generating?:boolean
 edited:boolean
 staff?:boolean
 /** An authorization or writing request has an unknown result. */
 unknown:boolean
 /** A writing preview request has an unknown result; it costs nothing and may be resent. */
 previewUnknown:boolean
 busy:boolean
 onPreview?:()=>void;onSubmit:()=>Promise<void>;onCheckResult?:()=>void
}
const articleNames:Record<string,string>={research:'研究型论文',brief:'简报',narrative_review:'综述',methods:'方法论文'}
export default function CustomerWritingConfirm({bundle,version,capabilities,customerThesis,generated,generating=false,staff,edited,unknown,previewUnknown,busy,onPreview,onSubmit,onCheckResult}:Props){
 const {t}=useI18n(),[check,setCheck]=useState<'checking'|'ok'|'failed'>('checking'),[sending,setSending]=useState(false)
 const termsId=useId()
 // oxlint-disable-next-line react/set-state-in-effect
 useEffect(()=>{setCheck('checking');if(!bundle)return;let current=true;void intactBundle(bundle).then(ok=>{if(current)setCheck(ok?'ok':'failed')});return()=>{current=false}},[bundle])
 const enabled=!!capabilities?.real_calls_enabled
 const lengthTarget=bundle?.local_manifest.thesis_work_draft ? undefined
  : bundle?.execution_contract?.school_draft_length ?? version.snapshot.thesis_context?.length_target
 const sciLength=version.snapshot.paper_plan?.length_requirement
 const request=bundle?.request_json,articleType=request?.schema_version===4?request.article_type:undefined
 const canSubmit=(!bundle||check==='ok')&&enabled&&!busy&&!unknown&&!sending&&!generating
 async function submit(){
  if(!canSubmit)return
  setSending(true)
  try{await onSubmit()}finally{setSending(false)}
 }
 const action=t('生成正文')
 const reserved=bundle?.reserved_micro_usd
 const estimate=reserved == null ? capabilities?.writing_call_estimate_micro_usd : reserved>0 ? reserved : null
 return <section className="customer-writing-confirm" aria-label={t('生成正文确认')}>
  <p className="muted"><VersionLabel revision={version.revision} savedAt={version.created_at}/>{articleType&&<> · {t(articleNames[articleType]??'研究型论文')}</>}{request&&<> · {t(request.output_language==='zh-CN'?'中文':'英文')}</>}</p>
  {!enabled&&capabilities&&<p role="status">{t('写作服务暂未开启，暂时不能生成正文。')}</p>}
  {unknown?<>
   <p role="alert" className="warning-panel">{t('暂时无法确定这次提交是否成功。请先查看提交结果。')}</p>
   <div className="actions"><button type="button" disabled>{action}</button>{onCheckResult&&<button type="button" disabled={busy} onClick={onCheckResult}>{t('查看提交结果')}</button>}</div>
  </>:<>
   {check==='failed'&&bundle&&<p role="alert">{t(materialsChanged)}</p>}
   {edited&&<p role="status">{t('写作材料已修改，生成时将使用当前选择。')}</p>}
   {generated&&<p className="warning-panel">{t('这一版已经生成过正文。再次生成会产生新的写作费用，之前的生成结果仍可查看。')}</p>}
   {bundle?.school_chapter_resume && <p>{t('沿用上次完成的 {count} 步',{count:bundle.school_chapter_resume.completed_steps})}</p>}
   <WritingNotice id={termsId} action="draft" provider={capabilities?.provider??null} estimate={estimate} split={customerThesis} total={!!bundle?.school_chapter_posts}>
    {customerThesis && lengthTarget && <ThesisLengthTarget target={lengthTarget}/>}
    {!customerThesis && sciLength && <p>{t('本次稿件篇幅要求')} · <SciLengthTarget target={sciLength}/></p>}
    {!staff&&bundle&&<>
     <h4>{t('本次将使用以下材料生成正文')}</h4>
     <WritingBundlePreview bundle={bundle} customerThesis={customerThesis} readableSnapshot={version.snapshot} materialsOnly savedAt={version.created_at}/>
    </>}
    {!staff&&!bundle&&onPreview&&<button type="button" disabled={busy} onClick={onPreview}>{t(previewUnknown?'重新准备写作材料预览':'更新写作材料预览')}</button>}
   </WritingNotice>
   <div className="actions"><button type="button" className="button-primary" aria-describedby={termsId} disabled={!canSubmit} onClick={()=>void submit()}>{action}</button></div>
  </>}
 </section>
}
