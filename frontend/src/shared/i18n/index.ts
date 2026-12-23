import { bioinformaticsUiMessages } from './bioinformaticsUiMessages'
import { customerWritingUiMessages } from './customerWritingUiMessages'
import { bioInsightsMZMessages } from './bioInsightsMZMessages'
import { bioInsightsALMessages } from './bioInsightsALMessages'
import { projectWorkflowMessages } from './projectWorkflowMessages'
import { researchWorkflowMessages } from './researchWorkflowMessages'
import { analystAnalysisMessages } from './analystAnalysisMessages'
import { analystResultsMessages } from './analystResultsMessages'
import { cloudWorkspaceMessages } from './cloudWorkspaceMessages'
import {platformBatch4Messages} from './platformBatch4Messages'
import {platformJourneyMessages} from './platformJourneyMessages'
import {singleCellBatch7Messages} from './singleCellBatch7Messages'
import {resultSequentialMessages} from './resultSequentialMessages'
import {analysisSequentialMessages} from './analysisSequentialMessages'
import {analysisEntryMessages} from './analysisEntryMessages'
import {presentationMessages} from './presentationMessages'
import {quantitativeMessages} from './quantitativeMessages'
import {bulkB05Messages} from './bulkB05Messages'
import {bulkB06Messages} from './bulkB06Messages'
import {bulkB07Messages} from './bulkB07Messages'
import {tabularMessages} from './tabularMessages'
import {waitPolicyMessages} from './waitPolicyMessages'
import {researchResultsMessages} from './researchResultsMessages'
import {clientRequirementsMessages} from './clientRequirementsMessages'
import {systemCheckMessages} from './systemCheckMessages'
import {batch02Messages} from './batch02Messages'
import {runtimeMessages} from './runtimeMessages'
import { operationsViewsMessages } from './operationsViewsMessages'
import { configurationViewsMessages } from './configurationViewsMessages'
import { usageViewsMessages } from './usageViewsMessages'
import {storageMessages} from './storageMessages'
import {taskViewsMessages} from './taskViewsMessages'
import {reviewViewsMessages} from './reviewViewsMessages'
import {schoolTemplateViewsMessages} from './schoolTemplateViewsMessages'
import {manuscriptViewsMessages} from './manuscriptViewsMessages'
import {journalViewsMessages} from './journalViewsMessages'
import { analysisOutputsMessages } from './analysisOutputsMessages'
import { analysisViewsMessages } from './analysisViewsMessages'
import { analysisWorkspaceMessages } from './analysisWorkspaceMessages'
import { materialViewsMessages } from './materialViewsMessages'
import { requirementUiMessages } from './requirementUiMessages'
import { literatureViewsMessages } from './literatureViewsMessages'
import { operationsMessages } from './operationsMessages'
import { adminReportsMessages } from './adminReportsMessages'
import { adminConfigMessages } from './adminConfigMessages'
import { operationsConfigurationMessages } from './operationsConfigurationMessages'
import {reviewContinuationMessages} from './reviewContinuationMessages'
import {reviewRevisionMessages} from './reviewRevisionMessages'
import {reviewRoundMessages} from './reviewRoundMessages'
import {journalMessages} from './journalMessages'
import {schoolChangeMessages} from './schoolChangeMessages'
import {schoolExportMessages} from './schoolExportMessages'
import {thesisManuscriptMessages} from './thesisManuscriptMessages'
import {schoolTemplateMessages} from './schoolTemplateMessages'
import {writingLiveMessages} from './writingLiveMessages'
import {layoutExportMessages} from './layoutExportMessages'
import {pdfExportMessages} from './pdfExportMessages'
import {manuscriptReviewMessages} from './manuscriptReviewMessages'
import {manuscriptMessages} from './manuscriptMessages'
import {manuscriptReferenceMessages} from './manuscriptReferenceMessages'
import {literatureBatch06Messages} from './literatureBatch06Messages'
import {literatureCheckMessages} from './literatureCheckMessages'
import {literatureEvidenceMessages} from './literatureEvidenceMessages'
import {literatureCitationMessages} from './literatureCitationMessages'
import {literatureMessages} from './literatureMessages'
import {batch10StatisticsMessages} from './batch10StatisticsMessages'
import {batch10SourceMessages} from './batch10SourceMessages'
import {batch10ObservationMessages} from './batch10ObservationMessages'
import {batch09Messages} from './batch09Messages'
import {modelingMessages} from './modelingMessages'
import { qualityMessages } from './qualityMessages'
import {figureWorkbenchMessages} from './figureWorkbenchMessages'
import { documentMessages } from './documentMessages'
import { comparisonMessages } from './comparisonMessages'
import { ocrReviewMessages } from './ocrReviewMessages'
import { evidenceMessages } from '../../features/parsedEvidence/evidenceMessages'
import { fileLifecycleMessages } from './fileLifecycleMessages'
import { rootMessages } from './rootMessages'
import { workflowMessages as originalWorkflowMessages } from './workflowMessages'
import { customerWorkspaceMessages } from './customerWorkspaceMessages'
import { billingMessages } from './billingMessages'
import { deliveryPackageMessages } from './deliveryPackageMessages'
import { analystWorkspaceMessages } from '../../features/analyst/analystWorkspaceMessages'
import { customerRequirementMessages } from '../../features/customer/customerRequirementMessages'
import { readableDetailsMessages } from './readableDetailsMessages'
import {correlationMessages} from './correlationMessages'
import { authUiMessages } from './authUiMessages'
import { workspaceMessages } from './workspaceMessages'
import { projectContentMessages } from './projectContentMessages'
import { analysisUiMessages } from './analysisUiMessages'
import { artifactUiMessages } from './artifactUiMessages'
import { summaryUiMessages } from './summaryUiMessages'
import { modelUsageMessages } from './modelUsageMessages'
import { taskMessages } from './taskMessages'
import { fileLibraryMessages } from './fileLibraryMessages'
import { preparationMessages } from './preparationMessages'
import { analysisPlanMessages } from './analysisPlanMessages'
import { profileMessages } from './profileMessages'
import { createI18n, interpolate, type Locale, type Params } from './core'
export { apiError, isLocale, message, setLocale, type Locale, type Params } from './core'

const messages: Record<string, string> = {
  ...cloudWorkspaceMessages,
  ...projectWorkflowMessages,
  ...researchWorkflowMessages,
  ...analystAnalysisMessages,
  ...analystResultsMessages,
  ...bioInsightsALMessages,
  ...customerWritingUiMessages,
  ...bioInsightsMZMessages,
  ...bioinformaticsUiMessages,
  ...readableDetailsMessages,
  ...analystWorkspaceMessages,
  ...customerWorkspaceMessages,
  ...billingMessages,
  ...customerRequirementMessages,
  ...platformBatch4Messages,
  ...platformJourneyMessages,
  ...singleCellBatch7Messages,
  ...analysisSequentialMessages,
  ...resultSequentialMessages,
  ...requirementUiMessages,
  ...analysisEntryMessages,
  ...presentationMessages,
  ...quantitativeMessages,
  ...tabularMessages,
  ...bulkB05Messages,
  ...bulkB06Messages,
  ...bulkB07Messages,
  ...waitPolicyMessages,
  ...researchResultsMessages,
  ...clientRequirementsMessages,
  ...runtimeMessages,
  ...operationsViewsMessages,
  ...configurationViewsMessages,
  ...usageViewsMessages,
  ...storageMessages,
  ...taskViewsMessages,
  ...reviewViewsMessages,
  ...schoolTemplateViewsMessages,
  ...manuscriptViewsMessages,
  ...journalViewsMessages,
  ...analysisOutputsMessages,
  ...analysisViewsMessages,
  ...analysisWorkspaceMessages,
  ...materialViewsMessages,
  ...literatureViewsMessages,
  ...operationsConfigurationMessages,
  ...operationsMessages,
  ...adminReportsMessages,
  ...adminConfigMessages,
  ...reviewContinuationMessages,
  ...reviewRevisionMessages,
  ...reviewRoundMessages,
  ...journalMessages,
  ...schoolChangeMessages,
  ...schoolExportMessages,
  ...thesisManuscriptMessages,
  ...schoolTemplateMessages,
  ...writingLiveMessages,
  ...layoutExportMessages,
  ...manuscriptReviewMessages,
  ...pdfExportMessages,
  ...manuscriptMessages,
  ...manuscriptReferenceMessages,
  ...literatureBatch06Messages,
  ...literatureCheckMessages,
  ...literatureCitationMessages,
  ...literatureEvidenceMessages,
  ...literatureMessages,
  ...batch10StatisticsMessages,
  ...batch10SourceMessages,
  ...batch10ObservationMessages,
  ...batch09Messages,
  ...figureWorkbenchMessages,
  ...originalWorkflowMessages,
  ...documentMessages,
  ...ocrReviewMessages,
  ...evidenceMessages,
  ...fileLifecycleMessages,
  ...comparisonMessages,
  ...modelingMessages,
  ...qualityMessages,
  ...batch02Messages,
  ...systemCheckMessages,
  ...deliveryPackageMessages,
  ...correlationMessages,
  ...profileMessages,
  ...preparationMessages,
  ...analysisPlanMessages,
  ...authUiMessages,
  ...workspaceMessages,
  ...projectContentMessages,
  ...analysisUiMessages,
  ...artifactUiMessages,
  ...summaryUiMessages,
  ...modelUsageMessages,
  ...taskMessages,
  ...fileLibraryMessages,
  ...rootMessages,
}

export const {safeError, translate, useI18n} = createI18n(messages)
export function fileCountLabel(count: number) {
  return translate(count === 1 ? '1 个文件' : '{count} 个文件', { count })
}

/** Translate a saved artifact explanation without mutating the active UI locale. */
export function translateForLocale(source: string, outputLocale: Locale, params: Params = {}): string {
 const translated = outputLocale === 'en'
  ? Object.hasOwn(literatureCheckMessages, source) ? literatureCheckMessages[source]
   : Object.hasOwn(messages, source) ? messages[source] : source
  : source
 return interpolate(translated, params)
}
