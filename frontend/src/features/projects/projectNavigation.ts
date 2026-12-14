import type {ReportDelivery} from '../analyst/reportDelivery'
import {isInsightView} from '../bio-insights/state';
import type { ProjectSection, WorkspaceView } from './WorkspaceShell';
import { isTaskId } from '../tasks/taskTypes';
import type { ResourceNavigation } from './resourceViews';
import { isReviewItemId, reviewViews, taskDetailViews, type ReviewView, type TaskDetailView } from './reviewViews';
import type { LiteratureNavigation } from './literatureViews';
import { analysisEntryIntents, analysisViews, bioResultTabs, isBulkWorkflowView, supportsResultOrigin, type AnalysisNavigation, type ArtifactNavigation } from './analysisViews';
import {isBulkPanel} from '../bio-insights/bulk'
import { manuscriptViews, journalViews, schoolTemplateViews, type ManuscriptView, type JournalView, type SchoolTemplateNavigation } from './manuscriptViews';
export type OverviewView = 'tasks' | 'settings' | 'activity' | 'usage' | 'requirements' | 'deliveries' | 'design';
export type WritingSource = { kind: 'research_finding_version' | 'research_figure_version' | 'research_report_version'; id: string; setId?: string };
export type NavigationRoute = {
    workspaceView: WorkspaceView;
    projectId: string;
    section: ProjectSection;
    overviewView: OverviewView;
    taskId: string;
    taskReportReturn?: AnalysisNavigation;
    taskDetailView: TaskDetailView;
    reviewView: ReviewView;
    reviewItemId: string;
    literatureSearchId: string;
    resourceNavigation: ResourceNavigation;
    literatureNavigation: LiteratureNavigation;
    analysisNavigation: AnalysisNavigation;
    artifactNavigation: ArtifactNavigation;
    adaptationId: string;
    researchCandidateId?: string;
    writingSource?: WritingSource;
    writingDeliveryId?: string;
    deliveryId?:string;
    deliverySnapshotId?:string;
    reportDelivery?:ReportDelivery;
    manuscriptView: ManuscriptView;
    journalView: JournalView;
    schoolTemplateNavigation: SchoolTemplateNavigation;
    manuscriptLink: {
        id: string;
        revision: number;
    };
    reviewLink: {
        round: string;
        manuscript: string;
        revision: number;
        run: string;
        document: string;
    };
};
export const validId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);
function parseReportReturn(hash:string,projectId:string):AnalysisNavigation|null{
    const target=new URLSearchParams(hash.replace(/^#/,''))
    if(target.get('section')!=='analysis'||target.get('view')!=='bio-reader-report')return null
    const route=parseNavigation(hash)
    return route?.projectId===projectId&&!route.analysisNavigation.reportTaskId?route.analysisNavigation:null
}
export const homeRoute = (): NavigationRoute => ({ workspaceView: 'home', projectId: '', section: 'overview', overviewView: 'tasks', taskId: '', taskDetailView:'overview', reviewView:'list', reviewItemId:'', literatureSearchId: '', resourceNavigation: {view:'list',fileId:''}, literatureNavigation: {view:'list',referenceId:''}, analysisNavigation: {view:'overview',fileId:''}, artifactNavigation: {view:'list',artifactId:'',kind:'',page:1}, adaptationId: '', manuscriptView: 'list', journalView: 'overview', schoolTemplateNavigation: {view:'list',templateId:''}, manuscriptLink: { id: '', revision: 0 }, reviewLink: { round: '', manuscript: '', revision: 0, run: '', document: '' } });
export function parseNavigation(hash: string): NavigationRoute | null {
    const p = new URLSearchParams(hash.replace(/^#/, '')), r = homeRoute();
    if (!p.size)
        return r;
    if ([...p.keys()].some(k => p.getAll(k).length !== 1))
        return null;
    if (p.has('workspace'))
        return p.size === 1 && ['home', 'projects', 'assigned'].includes(p.get('workspace')!) ? { ...r, workspaceView: p.get('workspace') as WorkspaceView } : null;
    if (!validId(p.get('project') ?? ''))
        return null;
    r.workspaceView = 'project';
    r.projectId = p.get('project')!;
    const section = p.get('section') ?? 'overview';
    if (!['overview', 'files', 'analysis', 'artifacts', 'tasks', 'literature', 'manuscripts', 'reviews', 'school-templates', 'journals'].includes(section))
        return null;
    r.section = section as ProjectSection;
    const keys: Record<string, string[]> = { overview: ['view','delivery','snapshot','report','word','sheet','forRequirement'], analysis:['requirement','scope','intent','planId','planVersionId','runId','resultVersionId','resourceVersionId','view','file','import','dataset','version','setup','run','processed','tab','annotationSet','annotationVersion','figure','findingSet','findingVersion','bulkPanel','bulkView','from','reportContext','reportTask'], artifacts:['view','artifact','kind','page','reportReturn'], files: ['view','file','requirement','scope','quality','import','dataset','version','setup','run','processed','tab','annotationSet','annotationVersion','figure'], tasks: ['view','task','reportReturn'], literature: ['search','view','reference'], manuscripts: ['view','manuscript', 'revision','candidate','sourceKind','sourceId','sourceSet','writingDelivery'], reviews: ['view','item','round', 'reviewManuscript', 'reviewRevision', 'reviewRun', 'reviewDocument'], journals: ['view','adaptation'], 'school-templates':['view','template'] };
    if ([...p.keys()].some(k => !['project', 'section', ...(keys[section] ?? [])].includes(k)))
        return null;
    const id = (key: string) => !p.has(key) || validId(p.get(key)!);
    const revision = (key: string) => /^[1-9][0-9]*$/.test(p.get(key) ?? '') && Number.isSafeInteger(Number(p.get(key)));
    if (section === 'overview') {
        if (p.has('view') && !['tasks', 'settings', 'activity', 'usage','requirements','deliveries','design'].includes(p.get('view')!))
            return null;
        r.overviewView = (p.get('view') ?? 'tasks') as OverviewView;
        if (!id('delivery') || !id('snapshot') || (p.has('delivery') || p.has('snapshot')) && r.overviewView!=='deliveries' || p.has('snapshot')&&!p.has('delivery'))return null;
        const reportKeys = ['report','word','forRequirement'];
        if (p.has('sheet') || reportKeys.some(k => p.has(k))) {
            if (r.overviewView!=='deliveries' || p.has('delivery') || !reportKeys.every(k=>p.has(k)&&id(k))
                || !id('sheet') || p.get('sheet')===p.get('word')) return null;
            r.reportDelivery={report:p.get('report')!, word:p.get('word')!, forRequirement:p.get('forRequirement')!};
            if (p.has('sheet')) r.reportDelivery.sheet=p.get('sheet')!;
        }
        if(p.has('delivery'))r.deliveryId=p.get('delivery')!;
        if(p.has('snapshot'))r.deliverySnapshotId=p.get('snapshot')!;
    }
    if (section === 'tasks') {
        r.taskId = p.get('task') ?? '';
        const view = p.get('view') ?? 'overview';
        if (!(taskDetailViews as readonly string[]).includes(view) || view !== 'overview' && !r.taskId) return null;
        r.taskDetailView = view as TaskDetailView;
        if (p.has('task') && (!isTaskId(r.taskId) || !r.taskId.startsWith('legacy-') && !validId(r.taskId)))
            return null;
        if(p.has('reportReturn')){
            const destination=parseReportReturn(p.get('reportReturn')!,r.projectId)
            if(!validId(r.taskId)||!destination)return null
            r.taskReportReturn=destination
        }
    }
    if (section === 'literature') {
        const view = p.get('view') ?? 'list';
        if (!id('search') || !['list','search','history','detail','evidence','citations'].includes(view) || !id('reference') || (view === 'detail') !== p.has('reference'))
            return null;
        r.literatureSearchId = p.get('search') ?? '';
        r.literatureNavigation = {view:view as LiteratureNavigation['view'],referenceId:p.get('reference') ?? ''};
    }
    const requirement = p.get('requirement'), scope = p.get('scope');
    if ((requirement !== null || scope !== null) && (!requirement || !validId(requirement) ||
        !scope || scope.length > 160 || !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(scope))) return null;
    const entry = requirement && scope ? {requirementVersionId:requirement, scopeItemId:scope} : undefined;
    if (section === 'files') {
        const view = p.get('view') ?? 'list';
        if (!['list','upload','detail','preview','quality'].includes(view) || !id('file') || (view !== 'quality' && ['detail','preview'].includes(view) !== p.has('file')))
            return null;
        r.resourceNavigation = {view:view as ResourceNavigation['view'],fileId:p.get('file') ?? ''};
        if (entry) {
            if (view !== 'quality' || !p.has('file') || [...p.keys()].some(k => !['project','section','view','file','requirement','scope'].includes(k))) return null;
            r.resourceNavigation.tableEntry = entry;
        } else if (view === 'quality' && p.has('quality')) {
            const bioView = p.get('quality')!;
            if (!['bio-datasets','bio-import','bio-dataset','bio-analysis-setup','bio-analysis','bio-result','bio-annotation','bio-figure'].includes(bioView) || p.has('file')) return null;
            const nested = new URLSearchParams(p);
            nested.set('section','analysis'); nested.set('view',bioView); nested.delete('quality');
            const parsed = parseNavigation('#' + nested);
            if (!parsed) return null;
            r.resourceNavigation.bio = parsed.analysisNavigation;
        } else if ([...p.keys()].some(key => !['project','section','view','file'].includes(key))) return null;
    }
    if (section === 'analysis') {
        const view = p.get('view') ?? 'overview';
        if(p.has('intent')&&(!entry||!(analysisEntryIntents as readonly string[]).includes(p.get('intent')!)))return null;
        if (!(analysisViews as readonly string[]).includes(view) || !id('file')) return null;
        if (p.has('from') && (!supportsResultOrigin(view) || p.get('from')!=='results')) return null;
        const bulkPanel = p.get('bulkPanel')
        const bulkView = p.get('bulkView')
        const reportContext=p.get('reportContext'),reportTask=p.get('reportTask')
        const contextView=view==='bio-reader-report'
        if(!id('reportContext')||reportTask!==null&&(!contextView||!isTaskId(reportTask)))return null
        if(reportContext&&!contextView&&view!=='bio-result'&&!(view==='bio-insight-result'&&p.has('resultVersionId'))
            &&!(view==='bulk-workflow'&&bulkView==='delivery'&&p.has('resultVersionId')))return null
        if (bulkView!==null&&(!isBulkWorkflowView(bulkView)||view!=='bulk-workflow'&&!view.startsWith('bio-'))) return null
        if (bulkPanel!==null&&(!isBulkPanel(bulkPanel)||view!=='bio-insight-result'||!p.has('processed')
            ||['planId','planVersionId','runId','resultVersionId','resourceVersionId'].some(key=>p.has(key)))) return null
        if(contextView) {
            if(!reportContext||[...p.keys()].some(k=>!['project','section','view','requirement','scope','intent','processed','tab','resultVersionId','reportContext','reportTask'].includes(k))
                ||!id('processed')||!id('resultVersionId')||p.has('processed')&&p.has('resultVersionId')
                ||p.has('tab')&&(!p.has('processed')||!(bioResultTabs as readonly string[]).includes(p.get('tab')!)))return null
        } else if(view==='bulk-workflow') {
            if (!isBulkWorkflowView(bulkView)||[...p.keys()].some(k=>!['project','section','view','requirement','scope','intent','bulkView','resultVersionId','reportContext'].includes(k))||p.has('resultVersionId')&&(!['differential','delivery'].includes(bulkView)||!id('resultVersionId')))return null
        } else if (view==='bio-insight-runs') {
            if ([...p.keys()].some(k=>!['project','section','view','requirement','scope','intent','bulkView'].includes(k)))return null
        } else if(isInsightView(view)){if([...p.keys()].some(k=>!['project','section','view','requirement','scope','intent','planId','planVersionId','runId','resultVersionId','resourceVersionId','processed','bulkPanel','bulkView','reportContext'].includes(k))||!['planId','planVersionId','runId','resultVersionId','resourceVersionId','processed'].every(id))return null;} else if (view.startsWith('bio-')) {
            const identities:Record<string,string[]>={'bio-datasets':[],'bio-import':['import'],'bio-dataset':['dataset','version'],'bio-analysis-setup':['setup'],'bio-analysis':['run'],'bio-result':['processed','tab'],'bio-annotation':['annotationSet','annotationVersion'],'bio-figure':['figure']};
            const required=identities[view],entryFile=view==='bio-datasets'&&p.has('requirement')&&['bio','single_cell_import'].includes(p.get('intent')??'')?['file']:[];
            if (!required || [...p.keys()].some(k=>!['project','section','view','requirement','scope','intent','bulkView','from',...entryFile,...required,...(view==='bio-result'?['reportContext']:[])].includes(k)) || required.some(k=>!p.has(k)||!id(k))) return null;
            if(view==='bio-result'&&!(bioResultTabs as readonly string[]).includes(p.get('tab')!))return null;
        } else if (view==='research-findings') { if (['import','dataset','version','setup','run','tab','annotationSet','annotationVersion','figure'].some(k=>p.has(k))||!id('processed')||p.has('findingSet')!==p.has('findingVersion')||!id('findingSet')||!id('findingVersion')) return null; } else if (['import','dataset','version','setup','run','processed','tab','annotationSet','annotationVersion','figure'].some(k => p.has(k))) return null;
        if(view!=='research-findings'&&(p.has('findingSet')||p.has('findingVersion')))return null;
        r.analysisNavigation = {view:view as AnalysisNavigation['view'],fileId:p.get('file') ?? ''};
        if(p.has('from'))r.analysisNavigation.fromResults=true;
        if(p.has('findingSet')){r.analysisNavigation.findingSetId=p.get('findingSet')!;r.analysisNavigation.findingVersionId=p.get('findingVersion')!;}
        if(entry)r.analysisNavigation.entry=entry;
        if(p.has('intent'))r.analysisNavigation.intent=p.get('intent')! as AnalysisNavigation['intent'];
        if(isBulkPanel(bulkPanel))r.analysisNavigation.bulkPanel=bulkPanel
        if(isBulkWorkflowView(bulkView))r.analysisNavigation.bulkView=bulkView
        if(reportContext)r.analysisNavigation.reportContextId=reportContext
        if(reportTask)r.analysisNavigation.reportTaskId=reportTask
        const fields={planId:'planId',planVersionId:'planVersionId',runId:'runId',resultVersionId:'resultVersionId',resourceVersionId:'resourceVersionId',import:'importId',dataset:'datasetId',version:'versionId',setup:'setupId',run:'runId',processed:'processedId',tab:'tab',annotationSet:'annotationSetId',annotationVersion:'annotationVersionId',figure:'figureId'} as const;
        for(const [key,field] of Object.entries(fields))if(p.has(key))Object.assign(r.analysisNavigation,{[field]:p.get(key)!});
    }
    if (section === 'artifacts') {
        const view = p.get('view') ?? 'list';
        if (!['list','detail','layout','research-figures','research-reports'].includes(view) || !id('artifact') || (view === 'detail' && !p.has('artifact')) || (!['detail','research-figures','research-reports'].includes(view) && p.has('artifact')) || (view === 'detail') !== p.has('kind') || p.has('kind') && !['figure','report'].includes(p.get('kind')!) || p.has('page') && !revision('page')) return null;
        r.artifactNavigation = {view:view as ArtifactNavigation['view'],artifactId:p.get('artifact') ?? '',kind:(p.get('kind') ?? '') as ArtifactNavigation['kind'],page:Number(p.get('page') ?? 1)};
        if(p.has('reportReturn')){
            if(view!=='research-reports'||!r.artifactNavigation.artifactId)return null
            const destination=parseReportReturn(p.get('reportReturn')!,r.projectId)
            if(!destination)return null
            r.artifactNavigation.reportReturn=destination
        }
    }
    if (section === 'journals') {
        const view = p.get('view') ?? (p.has('adaptation') ? 'adaptation' : 'overview');
        if (!id('adaptation') || !(journalViews as readonly string[]).includes(view))
            return null;
        r.journalView = view as JournalView;
        r.adaptationId = p.get('adaptation') ?? '';
    }
    if (section === 'school-templates') {
        const view = p.get('view') ?? 'list';
        if (!(schoolTemplateViews as readonly string[]).includes(view) || !id('template') || ['detail','rules','confirm','binding'].includes(view) !== p.has('template')) return null;
        r.schoolTemplateNavigation = {view:view as SchoolTemplateNavigation['view'],templateId:p.get('template') ?? ''};
    }
    if (section === 'manuscripts') {
        const view = p.get('view') ?? (p.has('manuscript') ? 'body' : 'list');
        if (!(manuscriptViews as readonly string[]).includes(view)) return null;
        if (!id('candidate') || p.has('candidate') && view!=='research-candidates') return null;
        const writingKinds = ['research_finding_version','research_figure_version','research_report_version'] as const;
        if ((p.has('sourceKind') || p.has('sourceId')) && (view !== 'research-selection' || !p.has('sourceKind') || !p.has('sourceId') || !writingKinds.includes(p.get('sourceKind') as typeof writingKinds[number]) || !id('sourceId'))) return null;
        if(!id('writingDelivery')||p.has('writingDelivery')&&view!=='research-selection'||!id('sourceSet')||p.has('sourceSet')&&(!p.has('sourceId')||p.get('sourceKind')!=='research_finding_version'))return null;
        if(p.has('writingDelivery'))r.writingDeliveryId=p.get('writingDelivery')!;
        r.researchCandidateId=p.get('candidate')??'';
        if (p.has('sourceKind')) r.writingSource={kind:p.get('sourceKind') as typeof writingKinds[number],id:p.get('sourceId')!,...(p.has('sourceSet')?{setId:p.get('sourceSet')!}:{})};
        r.manuscriptView = view as ManuscriptView;
        if (p.has('manuscript') !== p.has('revision') || p.has('manuscript') && (!id('manuscript') || !revision('revision')))
            return null;
        r.manuscriptLink = { id: p.get('manuscript') ?? '', revision: Number(p.get('revision') ?? 0) };
    }
    if (section === 'reviews') {
        const view = p.get('view') ?? (p.has('reviewDocument') ? 'documents' : p.has('reviewRun') ? 'revision' : p.has('round') ? 'items' : p.has('reviewManuscript') ? 'create' : 'list');
        const itemId = p.get('item');
        if (!(reviewViews as readonly string[]).includes(view) || itemId !== null && (!isReviewItemId(itemId) || !p.has('round'))) return null;
        if (!p.has('round') && !['list','create','progress'].includes(view) || p.has('round') && view === 'create') return null;
        r.reviewView = view as ReviewView;
        r.reviewItemId = itemId ?? '';
        if (!['round', 'reviewManuscript', 'reviewRun', 'reviewDocument'].every(id) || p.has('round') && (p.has('reviewManuscript') || p.has('reviewRevision')) || p.has('reviewRun') && !p.has('round') || p.has('reviewDocument') && !p.has('reviewRun') || p.has('reviewManuscript') !== p.has('reviewRevision') || p.has('reviewRevision') && !revision('reviewRevision'))
            return null;
        r.reviewLink = { round: p.get('round') ?? '', manuscript: p.get('reviewManuscript') ?? '', revision: Number(p.get('reviewRevision') ?? 0), run: p.get('reviewRun') ?? '', document: p.get('reviewDocument') ?? '' };
    }
    return r;
}
export function serializeNavigation(r: NavigationRoute): string {
    if (r.workspaceView !== 'project')
        return '#workspace=' + r.workspaceView;
    const p = new URLSearchParams({ project: r.projectId });
    function reportReturn(target:AnalysisNavigation){
        return serializeNavigation({...homeRoute(),workspaceView:'project',projectId:r.projectId,section:'analysis',analysisNavigation:target})
    }
    if (r.section !== 'overview' || r.overviewView !== 'tasks')
        p.set('section', r.section);
    if (r.section === 'overview' && r.overviewView !== 'tasks')
        p.set('view', r.overviewView);
    if (r.section==='overview' && r.overviewView==='deliveries') {
        if (r.deliveryId) {
            p.set('delivery',r.deliveryId);
            if (r.deliverySnapshotId) p.set('snapshot',r.deliverySnapshotId);
        } else if (r.reportDelivery) {
            const {report,word,sheet,forRequirement} = r.reportDelivery;
            p.set('report',report);
            p.set('word',word);
            if (sheet) p.set('sheet',sheet);
            p.set('forRequirement',forRequirement);
        }
    }
    if (r.section === 'tasks') {
        if (r.taskId && r.taskDetailView !== 'overview') p.set('view',r.taskDetailView);
        if(r.taskId&&r.taskReportReturn)p.set('reportReturn',reportReturn(r.taskReportReturn));
        if (r.taskId) p.set('task', r.taskId);
    }
    if (r.section === 'files') {
        if (r.resourceNavigation.view !== 'list') p.set('view', r.resourceNavigation.view);
        if (['detail','preview'].includes(r.resourceNavigation.view)) p.set('file', r.resourceNavigation.fileId);
        if (r.resourceNavigation.view === 'quality') {
            if (r.resourceNavigation.bio) {
                const nested = new URLSearchParams(serializeNavigation({...homeRoute(),workspaceView:'project',projectId:r.projectId,section:'analysis',analysisNavigation:r.resourceNavigation.bio}).slice(1));
                nested.delete('project'); nested.delete('section');
                for (const [key,value] of nested) p.set(key === 'view' ? 'quality' : key, value);
            } else if (r.resourceNavigation.fileId) {
                const {fileId, tableEntry} = r.resourceNavigation;
                p.set('file', fileId);
                if (tableEntry) {
                    p.set('requirement', tableEntry.requirementVersionId);
                    p.set('scope', tableEntry.scopeItemId);
                }
            }
        }
    }
    if (r.section === 'literature') {
        if (r.literatureNavigation.view !== 'list') p.set('view', r.literatureNavigation.view);
        if (r.literatureNavigation.view === 'detail') p.set('reference', r.literatureNavigation.referenceId);
    }
    if (r.section === 'literature' && r.literatureSearchId)
        p.set('search', r.literatureSearchId);
    if (r.section === 'analysis') {
        if (r.analysisNavigation.view !== 'overview') p.set('view', r.analysisNavigation.view);
        if ((!r.analysisNavigation.view.startsWith('bio-') || r.analysisNavigation.view==='bio-datasets'&&r.analysisNavigation.entry&&['bio','single_cell_import'].includes(r.analysisNavigation.intent??'')) && r.analysisNavigation.fileId) p.set('file', r.analysisNavigation.fileId);
        if (r.analysisNavigation.view === 'bio-import' && r.analysisNavigation.importId) p.set('import',r.analysisNavigation.importId);
        if (r.analysisNavigation.view === 'bio-dataset' && r.analysisNavigation.datasetId && r.analysisNavigation.versionId) { p.set('dataset',r.analysisNavigation.datasetId); p.set('version',r.analysisNavigation.versionId); }
        const a=r.analysisNavigation;
        if(a.entry){p.set('requirement',a.entry.requirementVersionId);p.set('scope',a.entry.scopeItemId);if(a.intent)p.set('intent',a.intent);}
        if(isInsightView(a.view)){for(const key of ['planId','planVersionId','runId','resultVersionId','resourceVersionId'] as const)if(a[key])p.set(key,a[key]);if(a.processedId)p.set('processed',a.processedId);if(a.bulkPanel)p.set('bulkPanel',a.bulkPanel);}
        if(a.view==='research-findings'&&a.processedId)p.set('processed',a.processedId);
        if(a.view==='research-findings'&&a.findingSetId&&a.findingVersionId){p.set('findingSet',a.findingSetId);p.set('findingVersion',a.findingVersionId);}
        if(a.view==='bio-analysis-setup'&&a.setupId)p.set('setup',a.setupId);
        if(a.view==='bio-analysis'&&a.runId)p.set('run',a.runId);
        if(a.view==='bio-result'&&a.processedId&&a.tab){p.set('processed',a.processedId);p.set('tab',a.tab);}
        if(a.view==='bio-annotation'&&a.annotationSetId&&a.annotationVersionId){p.set('annotationSet',a.annotationSetId);p.set('annotationVersion',a.annotationVersionId);}
        if(a.view==='bio-figure'&&a.figureId)p.set('figure',a.figureId);
        if(a.fromResults&&supportsResultOrigin(a.view))p.set('from','results');
        if(a.view==='bulk-workflow'&&a.resultVersionId)p.set('resultVersionId',a.resultVersionId)
        if(a.bulkView)p.set('bulkView',a.bulkView)
        if(a.view==='bio-reader-report'){
            if(a.processedId)p.set('processed',a.processedId)
            if(a.tab)p.set('tab',a.tab)
            if(a.resultVersionId)p.set('resultVersionId',a.resultVersionId)
            if(a.reportTaskId)p.set('reportTask',a.reportTaskId)
        }
        if(a.reportContextId)p.set('reportContext',a.reportContextId)
    }
    if (r.section === 'artifacts') {
        const a = r.artifactNavigation;
        if (a.view !== 'list') p.set('view',a.view);
        if (a.view === 'detail') { p.set('artifact',a.artifactId); p.set('kind',a.kind); }
        if (['research-figures','research-reports'].includes(a.view) && a.artifactId) p.set('artifact',a.artifactId);
        if (a.page !== 1) p.set('page',String(a.page));
        if(a.reportReturn)p.set('reportReturn',reportReturn(a.reportReturn));
    }
    if (r.section === 'journals' && r.journalView !== (r.adaptationId ? 'adaptation' : 'overview')) p.set('view',r.journalView);
    if (r.section === 'school-templates') {
        if (r.schoolTemplateNavigation.view !== 'list') p.set('view',r.schoolTemplateNavigation.view);
        if (r.schoolTemplateNavigation.templateId) p.set('template',r.schoolTemplateNavigation.templateId);
    }
    if (r.section === 'manuscripts' && r.manuscriptView !== (r.manuscriptLink.id ? 'body' : 'list')) p.set('view',r.manuscriptView);
    if (r.section === 'manuscripts' && r.manuscriptView==='research-candidates' && r.researchCandidateId) p.set('candidate',r.researchCandidateId);
    if (r.section === 'manuscripts' && r.manuscriptView==='research-selection' && r.writingSource) { p.set('sourceKind',r.writingSource.kind); p.set('sourceId',r.writingSource.id); if(r.writingSource.setId)p.set('sourceSet',r.writingSource.setId); }
    if(r.section==='manuscripts'&&r.manuscriptView==='research-selection'&&r.writingDeliveryId)p.set('writingDelivery',r.writingDeliveryId);
    if (r.section === 'journals' && r.adaptationId)
        p.set('adaptation', r.adaptationId);
    if (r.section === 'manuscripts' && r.manuscriptLink.id) {
        p.set('manuscript', r.manuscriptLink.id);
        p.set('revision', String(r.manuscriptLink.revision));
    }
    if (r.section === 'reviews') {
        const l = r.reviewLink;
        const defaultView = l.document ? 'documents' : l.run ? 'revision' : l.round ? 'items' : l.manuscript ? 'create' : 'list';
        if (r.reviewView !== defaultView) p.set('view',r.reviewView);
        if (r.reviewItemId && l.round) p.set('item',r.reviewItemId);
        if (l.round) {
            p.set('round', l.round);
            if (l.run)
                p.set('reviewRun', l.run);
            if (l.document)
                p.set('reviewDocument', l.document);
        }
        else if (l.manuscript) {
            p.set('reviewManuscript', l.manuscript);
            p.set('reviewRevision', String(l.revision));
        }
    }
    return '#' + p.toString();
}

export function isFixedWritingNavigation(r:NavigationRoute):boolean {
 const s=r.writingSource;if(!s)return false;
 if(r.section==='manuscripts'&&r.manuscriptView==='research-selection')return true;
 if(s.kind==='research_finding_version')return r.section==='analysis'&&r.analysisNavigation.view==='research-findings'&&!!s.setId&&r.analysisNavigation.findingSetId===s.setId&&r.analysisNavigation.findingVersionId===s.id;
 return r.section==='artifacts'&&r.artifactNavigation.view===(s.kind==='research_figure_version'?'research-figures':'research-reports')&&r.artifactNavigation.artifactId===s.id;
}

export function analystNavigation(route: NavigationRoute, assigned = false): NavigationRoute {
    if (route.workspaceView !== 'project') return route.workspaceView === 'assigned' ? route : { ...route, workspaceView: 'assigned' };
    if (!['overview', 'files', 'analysis', 'artifacts', 'tasks'].includes(route.section)
        || route.section === 'overview' && ['activity', 'usage'].includes(route.overviewView)) {
        return { ...homeRoute(), workspaceView: 'project', projectId: route.projectId, overviewView: 'settings' };
    }
    if (route.section === 'files' && route.resourceNavigation.view === 'upload') {
        return { ...route, resourceNavigation: { view: 'list', fileId: '' } };
    }
    if (route.section === 'artifacts' && route.artifactNavigation.view === 'layout') {
        return { ...route, artifactNavigation: homeRoute().artifactNavigation };
    }
    if (assigned && route.section === 'analysis' && route.analysisNavigation.view === 'research-request') {
        return { ...route, section: 'overview', overviewView: 'design', analysisNavigation: homeRoute().analysisNavigation };
    }
    if (assigned && route.section === 'tasks' && route.taskDetailView === 'usage') {
        return { ...route, taskDetailView: 'overview' };
    }
    return route;
}
