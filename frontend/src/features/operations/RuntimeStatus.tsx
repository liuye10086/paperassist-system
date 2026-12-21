import type { ReactNode } from 'react'
import DelayedStatus from '../../shared/components/DelayedStatus'
import { useI18n } from '../../shared/i18n'
import { DateValue } from './OperationsCommon'
import { freshRuntimeStamp, type AdminRuntime, type RuntimeHealth } from './runtimeTypes'
import useRuntimeStatus from './useRuntimeStatus'
import './runtime.css'

const serviceNames = { worker: 'Worker', dispatcher: '调度器', broker: '消息代理', database: '数据库' }
const healthNames = { healthy: '健康', unavailable: '不可用', unknown: '未知' }

function capacity(bytes: number, locale: string) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
  let index = 0
  while (bytes >= 1024 && index < units.length - 1) {
    bytes /= 1024
    index++
  }
  return `${bytes.toLocaleString(locale, { maximumFractionDigits: 1 })} ${units[index]}`
}

function duration(seconds: number, locale: string) {
  const [unit, scale] = seconds >= 3600 ? ['hour', 3600] as const
    : seconds >= 60 ? ['minute', 60] as const : ['second', 1] as const
  return (seconds / scale).toLocaleString(locale, { style: 'unit', unit, maximumFractionDigits: 1 })
}

export default function RuntimeStatus({ onForbidden, active = true }: { onForbidden: () => void; active?: boolean }) {
  const { t, locale } = useI18n()
  const result = useRuntimeStatus(true, active, onForbidden)
  if (result.forbidden || !result.valid) {
    return <p role="status" className="error-panel">
      {t(result.forbidden ? '运行状态需要有效管理员权限。' : '会话已变化，运行状态已清除。')}
    </p>
  }
  const data = result.data as AdminRuntime | null
  const { now, receivedAt, error } = result
  const waiting = !data && !error
  const sampleTime = data?.coverage.observed_at ?? null
  const stale = sampleTime !== null && !freshRuntimeStamp(sampleTime, now)
  const fresh = !error && data?.coverage.status === 'observed' && sampleTime !== null && !stale
  const message = stale ? '采样已过期。'
    : error ? '运行状态读取失败，请刷新重试。'
    : !fresh && !waiting ? '暂无有效采样。' : null
  const unknown = t('未知')
  const health = (service?: RuntimeHealth): RuntimeHealth['status'] =>
    fresh && service && freshRuntimeStamp(service.observed_at, now) ? service.status : 'unknown'
  const queue = fresh ? data.queue : null
  const failures = fresh ? data.failures : null
  const disk = fresh ? data.disk : null
  const freeRatio = disk && disk.total_bytes > 0 ? disk.free_bytes / disk.total_bytes : null
  const limits = fresh && data.external_limits && freshRuntimeStamp(data.external_limits.observed_at, now)
    ? data.external_limits : null
  // The desired configuration is read directly. Only a recent healthy Worker proves the effective value.
  const concurrency = !error && receivedAt !== null && now - receivedAt <= 45_000
    ? data?.concurrency : null
  const effective = health(data?.services.worker) === 'healthy' ? concurrency?.effective : null
  const restart = effective != null ? concurrency?.pending_restart : null
  const metric = (label: string, value: ReactNode) =>
    <div><dt>{t(label)}</dt><dd>{value ?? unknown}</dd></div>

  return <section className="runtime-panel" aria-label={t('运行状态')}>
    <div className="runtime-toolbar">
      <div>
        <div className="runtime-sample"><span>{t('最近采样')}</span><strong>{!waiting && <DateValue value={sampleTime} />}</strong></div>
        <small>{t('每 15 秒刷新')}</small>
      </div>
      <button type="button" disabled={result.refreshing || !active} onClick={result.refresh}>{t('刷新')}</button>
    </div>
    {waiting ? <DelayedStatus>{t('正在读取运营信息……')}</DelayedStatus> : <>
    {message && <p className="runtime-warning" role="status">{t(message)}</p>}
    <section aria-label={t('依赖健康')}>
      <dl className="runtime-services">
        {(['worker', 'dispatcher', 'broker', 'database'] as const).map(name => {
          const service = name === 'database' ? data?.database : data?.services[name]
          const state = health(service)
          return <div key={name}>
            <dt>{t(serviceNames[name])}</dt>
            <dd><span className="status-badge" data-health={state}>{t(healthNames[state])}</span></dd>
            {service?.observed_at && <dd><small><DateValue value={service.observed_at} /></small></dd>}
          </div>
        })}
      </dl>
    </section>
    {fresh && <div className="runtime-grid">
      <section aria-label={t('任务队列')}>
        <h3>{t('任务队列')}</h3>
        <dl>
          {metric('排队任务数', queue?.queued_count.toLocaleString(locale))}
          {metric('最长等待', queue?.queued_count === 0 ? t('无排队任务')
            : queue?.oldest_pending_age_seconds == null ? unknown : duration(queue.oldest_pending_age_seconds, locale))}
        </dl>
      </section>
      <section aria-label={t('数据盘空间')}>
        <h3>{t('数据盘空间')}
          {freeRatio !== null && <small>{t('可用 {percent}', {
            percent: freeRatio.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 2 }),
          })}</small>}
        </h3>
        <dl>
          {metric('可用空间', disk && capacity(disk.free_bytes, locale))}
          {metric('总容量', disk && capacity(disk.total_bytes, locale))}
        </dl>
        {freeRatio !== null && <div className="runtime-capacity" aria-hidden="true">
          <span style={{ width: `${freeRatio * 100}%` }} />
        </div>}
      </section>
      <section aria-label={t('任务失败覆盖')}>
        <h3>{t('失败任务')}{failures && <small>{duration(failures.window_seconds, locale)}</small>}</h3>
        <dl>
          {metric('失败数 / 终态任务数', failures && `${failures.failed} / ${failures.denominator}`)}
          {metric('失败比例', failures?.ratio == null ? unknown : `${(failures.ratio * 100).toFixed(2)}%`)}
        </dl>
        <small>{t('按终态任务的最后更新时间统计。')}</small>
        {failures && <small><DateValue value={failures.window_start} /> – <DateValue value={failures.window_end} /></small>}
      </section>
      <section aria-label={t('外部限流观测')}>
        <h3>{t('外部限流观测')}</h3>
        <dl>
          {metric('限流次数 / 响应数', limits && `${limits.observed_429} / ${limits.observed_calls}`)}
          {metric('统计时长', limits && duration(limits.window_seconds, locale))}
        </dl>
        <small>{t('仅统计有记录的供应商响应。')}</small>
        {limits && <small>{t('外部响应采样时间')} <DateValue value={limits.observed_at} /></small>}
      </section>
    </div>}
    <section className="runtime-concurrency" aria-label={t('Worker 并发与配置')}>
      <h3>{t('Worker 并发与配置')}</h3>
      <dl>
        {metric('期望并发数', concurrency?.desired)}
        {metric('实际并发数', effective)}
        {metric('部署并发上限', concurrency?.deployment_ceiling)}
        {metric('重启状态', restart == null ? unknown :
          <span className="status-badge" data-health={restart ? 'pending' : 'healthy'}>
            {t(restart ? '等待显式重启' : '与启动配置一致')}
          </span>)}
      </dl>
      {concurrency && concurrency.desired > concurrency.deployment_ceiling
        ? <p className="runtime-warning">{t('期望值超过部署许可上限；仅重启不能提高并发。')}</p>
        : restart && <small>{t('请在维护时段重启 Worker，再核对实际并发数。')}</small>}
    </section>
    </>}
  </section>
}
