import { lazy, Suspense, type ComponentType } from 'react'
import { OnFirstVisit } from './OnFirstVisit'
import DelayedStatus from './DelayedStatus'
import { useI18n } from '../i18n/auth'

export function lazyPanel<P extends object>(
  load: () => Promise<{default: ComponentType<P>}>,
  isActive?: (props: P) => boolean,
) {
  function LoadError(props: P) {
    const {t} = useI18n()
    if (isActive && !isActive(props)) return null
    return <p role="alert">{t('此功能加载失败。请先保存其他页面的修改，再刷新重试。')}</p>
  }

  return lazy(() => load().catch(() => ({default: LoadError})))
}

// Scope suspense to the requested panel so the shell and any open drafts stay available.
export function deferredPanel<P extends object>(
  load: () => Promise<{default: ComponentType<P>}>,
  isActive?: (props: P) => boolean,
) {
  const Panel = lazyPanel(load, isActive)
  return function DeferredPanel(props: P) {
    const {t} = useI18n()
    const active = isActive?.(props) ?? true
    return <OnFirstVisit active={active}>
      <Suspense fallback={active && <DelayedStatus>{t('正在加载工作台……')}</DelayedStatus>}>
        <Panel {...props} />
      </Suspense>
    </OnFirstVisit>
  }
}
