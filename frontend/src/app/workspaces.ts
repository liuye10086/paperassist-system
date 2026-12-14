import { lazyPanel } from '../shared/components/deferredPanel'

export const CustomerWorkspace = lazyPanel(() => import('../features/customer/CustomerWorkspace'))
export const OperationsWorkspace = lazyPanel(() => import('../features/operations/OperationsWorkspace'))
export const AnalystWorkspace = lazyPanel(() => import('./AnalystWorkspace'))
