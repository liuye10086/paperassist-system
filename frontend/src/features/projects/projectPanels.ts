import { deferredPanel } from '../../shared/components/deferredPanel'

export const ProjectResources = deferredPanel(() => import('./ProjectResources'), p =>
  p.active !== false && (p.section === 'files' || p.section === 'analysis'))
export const ResearchWorkspace = deferredPanel(() => import('../research-results/ResearchWorkspace'), p =>
  p.active && (
    p.section === 'analysis' && p.analysis.view === 'research-findings' ||
    p.section === 'artifacts' && p.artifact.view.startsWith('research-') ||
    !p.analysisOnly && p.projectType === 'research' && (p.section === 'manuscripts' || p.section === 'school-templates')
  ))
export const AnalysisSetup = deferredPanel(() => import('../analysis/AnalysisSetup'), p => !!p.active)
export const BioImports = deferredPanel(() => import('../bioinformatics/BioImports'), p => p.active)
export const BioInsightsWorkspace = deferredPanel(() => import('../bio-insights/BioInsightsWorkspace'), p => p.active)
export const ProjectLiterature = deferredPanel(() => import('../literature/ProjectLiterature'), p => p.active)
export const AnalystDelivery = deferredPanel(() => import('../analyst/AnalystDelivery'), p => p.active)
export const ProjectRequirements = deferredPanel(() => import('../analysisPlan/ProjectRequirements'))
export const CustomerSciWorkflow = deferredPanel(() => import('../customer/CustomerSciWorkflow'))
export const SchoolTemplates = deferredPanel(() => import('../school-templates/SchoolTemplates'))
