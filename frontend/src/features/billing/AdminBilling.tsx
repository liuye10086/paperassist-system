import { useState } from 'react'
import { useI18n } from '../../shared/i18n'
import AdminOrders from './AdminOrders'
import AdminProjects from './AdminProjects'
import AdminSettings from './AdminSettings'
import AdminStats from './AdminStats'
import type { AdminProps } from './adminContracts'
import './billing.css'
import './adminBilling.css'

const tabs = { orders: '订单与核销', settings: '套餐与收款设置', projects: '用户与项目', stats: '经营统计' } as const
type Tab = keyof typeof tabs

export default function AdminBilling(props: AdminProps) {
  const { t } = useI18n()
  const [current, setCurrent] = useState<Tab>('orders')
  const [visited, setVisited] = useState<Tab[]>(['orders'])
  return <section className="admin-billing" aria-label={t('付费管理')}>
    <nav className="operations-tabs" aria-label={t('付费管理导航')}>
      {(Object.keys(tabs) as Tab[]).map(tab => <button type="button" key={tab}
        aria-pressed={current === tab} onClick={() => {
          setCurrent(tab)
          setVisited(values => values.includes(tab) ? values : [...values, tab])
        }}>{t(tabs[tab])}</button>)}
    </nav>
    {visited.map(tab => {
      const Panel = { orders: AdminOrders, settings: AdminSettings, projects: AdminProjects, stats: AdminStats }[tab]
      return <div key={tab} hidden={current !== tab}>
        <Panel {...props} active={current === tab && props.active} />
      </div>
    })}
  </section>
}
