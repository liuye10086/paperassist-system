// Transform the real modules during test collection. The normal UI assertions
// should measure React updates, not Vitest's first compilation of a workspace.
// WorkspaceLoading.test.tsx separately checks the lazy import boundary.
export { default as OperationsWorkspace } from '../features/operations/OperationsWorkspace'
export { default as AnalystWorkspace } from '../app/AnalystWorkspace'
export { default as CustomerWorkspace } from '../features/customer/CustomerWorkspace'
