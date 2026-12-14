import OperationsWorkspace from '../features/operations/OperationsWorkspace'
import ProjectWorkspace from '../features/projects/ProjectWorkspace'

export default function AnalystWorkspace() {
  return <OperationsWorkspace><ProjectWorkspace analysisOnly /></OperationsWorkspace>
}
