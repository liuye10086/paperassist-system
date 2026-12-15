import {useI18n} from '../../shared/i18n'
import {useCanViewModelUsage} from '../auth/AuthIdentityContext'
import type {SavedModelCall} from './assistanceApi'
const names:Record<string,string>={reserved:'调用已预留',submitting:'正在提交',submitted:'已提交，等待结果',submission_unknown:'提交状态未知',completed:'调用已完成',failed:'调用失败',released:'预留已释放'}
const sources={openai_live:'OpenAI真实调用',synthetic_fixture:'合成调用替身',not_recorded:'历史记录：来源未标注'}
export default function ModelCallHistory({calls}:{calls?:SavedModelCall[]}){
 const {t,locale}=useI18n()
 if(!useCanViewModelUsage())return <section aria-label={t('生成记录')}>
  {!calls && <p>{t('此历史响应未提供调用记录。')}</p>}
  {calls?.length === 0 && <p>{t('尚无已保存模型调用。')}</p>}
  {calls?.some(call=>call.provenance==='not_recorded') && <p>{t('来源未单独记录；不能据模型名确认真实调用。')}</p>}
  {calls?.map((call,index)=><p key={index}>{t(names[call.status]??'调用状态需核对')} · {new Date(call.created_at).toLocaleString(locale)}</p>)}
 </section>
 return <section aria-label={t('已保存模型调用')}><h5>{t('已保存模型调用')}</h5>{calls?.some(call=>call.provenance==='not_recorded')&&<p className="muted">{t('来源未单独记录；不能据模型名确认真实调用。')}</p>}{calls===undefined?<p>{t('此历史响应未提供调用记录。')}</p>:calls.length===0?<p>{t('尚无已保存模型调用。')}</p>:<ol>{calls.map((call,i)=><li key={i}><strong>{call.model}</strong><p>{t(sources[call.provenance])}</p><p>{t(names[call.status]??'调用状态需核对')} · {new Date(call.created_at).toLocaleString(locale)}</p>{call.error_code&&<p className="warning-panel">{t('调用失败或结果未确认，请查看任务状态并核对费用。')}</p>}{call.usage?<dl className="task-facts">{(['input_tokens','cached_input_tokens','output_tokens','total_tokens'] as const).map(key=><div key={key}><dt>{t(({input_tokens:'输入 tokens',cached_input_tokens:'缓存输入 tokens',output_tokens:'输出 tokens',total_tokens:'总 tokens'})[key])}</dt><dd>{call.usage![key]??t('未记录')}</dd></div>)}</dl>:<p>{t('用量未记录或尚未返回。')}</p>}<p>{call.estimated_cost_micro_usd==null?t('费用未知，待核对'):t('估算费用：USD {amount}（待账单核对）',{amount:(call.estimated_cost_micro_usd/1000000).toFixed(6)})}</p>{call.usage_status==='pending'&&<p className="muted">{t('费用状态待核对；不是最终账单。')}</p>}</li>)}</ol>}</section>
}
