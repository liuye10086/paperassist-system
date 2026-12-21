import {useI18n} from '../../shared/i18n'
export type JournalSource={id:string;verified_on?:string|null;verification_scope?:string;official_verification?:string}
const names:Record<string,string>={official_local:'官方本地材料',open_local:'开放本地材料',user_provided:'用户提供材料',synthetic:'合成材料'}
export default function JournalSourceVerification({sources}:{sources?:JournalSource[]}){
 const {t}=useI18n()
 if(!sources?.length)return <p>{t('来源目录不可用，核实状态未知。')}</p>
 return <details>
  <summary>{t('期刊来源核实目录')}</summary>
  <p>{t('仅有本地记录，尚未通过官方在线核实。')}</p>
  <dl className="operations-facts">{sources.map(source=><div key={source.id}>
   <dt>{t(names[source.id]??'未知')}</dt>
   <dd>{t(source.verification_scope==='synthetic_material_only'?'仅合成材料':source.verification_scope==='local_source_record_only'?'仅本地来源记录':'未知')}</dd>
   <dd>{source.verified_on?<>{t('核实日期')} <time dateTime={source.verified_on}>{source.verified_on}</time></>:t('核实日期未知')}</dd>
  </div>)}</dl>
 </details>
}
