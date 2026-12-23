import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import StoragePanel from './StoragePanel'
import {clearApiSession,setApiSession} from '../../shared/api/client'
import {setLocale,translate} from '../../shared/i18n'
export const storageFixture={usage_bytes:80,reserved_bytes:5,object_count:2,reservation_count:1,unknown_reservation_count:1,unknown_object_count:0,status:'unknown',retention_policy:'retain_all',cleanup_status:'disabled',worker_concurrency:1,reconciled_at:'2026-10-26T00:00:00Z',reconciliation_status:'current',quota:{mode:'observe_only',limit_bytes:100,revision:2,updated_at:'2026-10-26T00:00:00Z'},disk:{total_bytes:null,free_bytes:null,threshold_bytes:null,status:'unknown',measured_at:null},inventory:null,policies:[{scope_type:'user',scope_id:'safe-user',mode:'observe_only',limit_bytes:100,revision:2,updated_at:'2026-10-26T00:00:00Z'}]}
function quotaTab(){fireEvent.click(screen.getByRole('button',{name:translate('配额政策')}))}
async function findQuota(){quotaTab();return screen.findByRole('button',{name:translate('编辑配额')})}
let calls:ReturnType<typeof vi.fn>
beforeEach(()=>{setApiSession('csrf','self');calls=vi.fn(async(url:string)=>Response.json(url.endsWith('/policy-events?include_labels=true')?{items:[]}:url.endsWith('/recovery')?{status:'unavailable',synthetic_only:true,retention:'indefinite',backup:{status:'unknown',finished_at:null},restore:{status:'unknown',finished_at:null,duration_seconds:null,verification:'unknown'}}:storageFixture));vi.stubGlobal('fetch',calls)})
afterEach(()=>{cleanup();vi.unstubAllGlobals();setLocale('zh-CN')})
it('validates the quota and reason in the active language without losing the draft or sending invalid changes', async () => {
  setLocale('en')
  render(<StoragePanel admin onForbidden={vi.fn()} />)
  fireEvent.click(await findQuota())
  const modal = within(screen.getByRole('dialog'))
  const limit = modal.getByLabelText('Quota limit (bytes)')
  const reason = modal.getByLabelText('Quota change reason')
  const save = modal.getByRole('button', { name: 'Save quota' })
  fireEvent.change(reason, { target: { value: 'Keep these settings' } })
  for (const value of ['', '-1', '0.5', '9007199254740992']) {
    fireEvent.change(limit, { target: { value } })
    fireEvent.click(save)
    expect(modal.getByRole('alert').textContent).toContain('Enter a whole number of bytes')
  }
  fireEvent.change(limit, { target: { value: '0' } })
  fireEvent.change(reason, { target: { value: '  a  ' } })
  fireEvent.click(save)
  expect(modal.getByRole('alert').textContent).toContain('Enter a quota change reason of 5 to 500 characters.')
  act(() => setLocale('zh-CN'))
  expect(modal.getByRole('alert').textContent).toContain('请填写 5 至 500 字的配额变更理由。')
  expect(reason).toHaveProperty('value', '  a  ')
  expect(limit).toHaveProperty('value', '0')
  expect(calls.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
})
it('keeps the aggregate overview compact and distinguishes a deferred ledger from a verified one', async () => {
  calls.mockResolvedValueOnce(Response.json({
    ...storageFixture, quota: {mode: 'observe_only', limit_bytes: null}, reconciliation_status: 'deferred',
    disk: {status: 'sufficient', free_bytes: 2 ** 30, total_bytes: 2 ** 32, threshold_bytes: 0, measured_at: null},
  }))
  render(<StoragePanel admin onForbidden={vi.fn()} />)
  const overview = within(await screen.findByRole('region', {name: '存储概览'}))
  expect(screen.queryByRole('heading', {name: '存储治理'})).toBeNull()
  expect(overview.getByText('1 GiB')).toBeTruthy()
  expect(overview.getByRole('progressbar')).toHaveProperty('value', 3 * 2 ** 30)
  expect(overview.getByText('未核对')).toBeTruthy()
  expect(overview.queryByText('账本核对时间')).toBeNull()
  expect(overview.queryByText(/数据库正文不计入资产配额/)).toBeNull()
  fireEvent.click(overview.getByRole('button', {name: '统计口径与范围'}))
  const dialog = within(screen.getByRole('dialog', {name: '统计口径与范围'}))
  expect(dialog.getByText(/数据库正文不计入资产配额/)).toBeTruthy()
  expect(dialog.getByText(/不自动删除/)).toBeTruthy()
  fireEvent.click(dialog.getByRole('button', {name: '关闭详情'}))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps the separate storage and quota views while switching and shows a scan receipt', async () => {
  render(<StoragePanel admin onForbidden={vi.fn()} />)
  await screen.findByRole('region', {name: '存储概览'})
  await findQuota()
  fireEvent.click(screen.getByRole('button', {name: '资产盘点'}))
  expect(screen.queryByText('正在读取运营信息……')).toBeNull()
  calls.mockResolvedValueOnce(Response.json({inventory: {status:'complete', scanned_at:storageFixture.reconciled_at, coverage:'asset_files'}}))
  fireEvent.click(screen.getByRole('button', {name: '盘点资产（不删除）'}))
  expect((await screen.findByText('资产盘点已完成。')).closest('.action-toast')).toBeTruthy()
  quotaTab()
  expect(screen.getByRole('button', {name: '编辑配额'})).toBeTruthy()
  fireEvent.click(screen.getByRole('button', {name: '存储概览'}))
  expect(screen.getByRole('region', {name: '存储概览'})).toBeTruthy()
})

it('filters quotas locally, copies the selected scope and submits its edit without exposing internal IDs', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const project = {...storageFixture.policies[0], scope_type: 'project', scope_id: 'private-project',
    project_name: 'Alpha 指南', user_email: 'owner@example.test', revision: 9}
  const users = Array.from({length: 10}, (_, index) => ({...storageFixture.policies[0], scope_id: 'private-user-' + index,
    user_email: 'member-' + index + '@example.test'}))
  calls.mockImplementation(async () => Response.json({...storageFixture, policies: [...users, project]}))
  render(<StoragePanel admin onForbidden={vi.fn()} />)
  quotaTab()
  fireEvent.click(await screen.findByRole('button', {name: '下一页'}))
  expect(screen.getByRole('button', {name: '复制项目标识'})).toBeTruthy()
  expect(screen.queryByRole('columnheader', {name: '版本'})).toBeNull()
  const search = (value: string) => {
    fireEvent.change(screen.getByRole('searchbox', {name: '项目名称或邮箱'}), {target: {value}})
    fireEvent.click(screen.getByRole('button', {name: '搜索'}))
    expect(screen.getAllByRole('button', {name: '编辑配额'})).toHaveLength(1)
  }
  search('  MEMBER-5@example.test  ')
  expect(screen.getByText(users[5].user_email)).toBeTruthy()
  search('alpha 指南')
  expect(screen.getByText(project.project_name)).toBeTruthy()
  expect(screen.getByText(project.user_email)).toBeTruthy()
  fireEvent.change(screen.getByRole('combobox', {name: '范围'}), {target: {value: 'project'}})
  search('private-project')
  expect(screen.getByRole('button', {name: '上一页'})).toHaveProperty('disabled', true)
  expect(calls.mock.calls.map(([url]) => url)).toEqual(['/api/v1/admin/storage', '/api/v1/admin/storage?include_labels=true'])
  fireEvent.click(screen.getByRole('button', {name: '编辑配额'}))
  const dialog = within(screen.getByRole('dialog', {name: '编辑配额'}))
  expect(dialog.getByText(project.project_name)).toBeTruthy()
  expect(dialog.getByText(project.user_email)).toBeTruthy()
  expect(dialog.getByText(/降低配额不删除已有资料/)).toBeTruthy()
  expect(document.body.textContent).not.toContain('private-project')
  fireEvent.click(dialog.getByRole('button', {name: '复制项目标识'}))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(project.scope_id))
  fireEvent.change(dialog.getByLabelText('配额变更理由'), {target: {value: '  Explicit policy update  '}})
  fireEvent.change(dialog.getByLabelText('配额上限（字节）'), {target: {value: '200'}})
  fireEvent.change(dialog.getByLabelText('配额模式'), {target: {value: 'enforced'}})
  fireEvent.click(dialog.getByRole('button', {name: '关闭详情'}))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', {name: '继续编辑'}))
  fireEvent.click(screen.getByRole('button', {name: '保存配额'}))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByText('配额已保存。').closest('.action-toast')).toBeTruthy()
  const writes = calls.mock.calls.filter(([, init]) => init?.method === 'PUT')
  expect(writes).toHaveLength(1)
  expect(writes[0][0]).toBe('/api/v1/admin/storage/policies/project/private-project')
  expect(JSON.parse(writes[0][1].body)).toEqual({
    limit_bytes: 200, mode: 'enforced', expected_revision: 9, reason: 'Explicit policy update',
  })
  fireEvent.click(screen.getByRole('button', {name: '清除筛选'}))
  expect(await screen.findAllByRole('button', {name: '复制用户标识'})).toHaveLength(10)
})

it('retains exact byte values and safely renders change reasons in the audit dialog', async () => {
  const event = {id: 'event-key', scope_type: 'user', scope_id: 'scope-key', revision: 2, actor_user_id: 'actor-key',
    user_email: 'member@example.test', actor_email: 'staff@example.test',
    reason: '<b>review</b>', created_at: '2026-10-26T00:00:00Z', before_limit_bytes: 4096, after_limit_bytes: 4097,
    before_mode: 'observe_only', after_mode: 'enforced'}
  const project = {...event, id: 'event-project', scope_type: 'project', scope_id: 'project-key',
    project_name: 'Beta 指南', user_email: 'owner@example.test'}
  calls.mockImplementation(async (url: string) => Response.json(url.endsWith('/policy-events?include_labels=true') ? {items: [event, project]} : storageFixture))
  render(<StoragePanel admin onForbidden={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', {name: '配额审计'}))
  expect(await screen.findByText(project.project_name)).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox', {name: '项目名称或邮箱'}), {target: {value: 'member@example.test'}})
  fireEvent.click(screen.getByRole('button', {name: '搜索'}))
  expect(screen.queryByText(project.project_name)).toBeNull()
  const view = await screen.findByRole('button', {name: '查看详情'})
  fireEvent.click(view)
  const dialog = within(screen.getByRole('dialog', {name: '配额变更详情'}))
  expect(dialog.getByText(event.user_email)).toBeTruthy()
  expect(dialog.getByText(event.actor_email)).toBeTruthy()
  expect(dialog.getByText('4096 字节')).toBeTruthy()
  expect(dialog.getByText('4097 字节')).toBeTruthy()
  expect(dialog.getByText(event.reason)).toBeTruthy()
  expect(dialog.getByRole('button', {name: '复制操作者账号标识'})).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/event-key|scope-key|actor-key/)
  fireEvent.click(dialog.getByRole('button', {name: '关闭详情'}))
  expect(document.activeElement).toBe(view)
})

it('keeps English storage reports readable and synthetic recovery references private', async () => {
  setLocale('en')
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const receipt = {
    status: 'available', synthetic_only: true, source_schema: 'private_schema_name',
    backup: {status: 'complete', consistency_id: 'private-backup-key', manifest_sha256: 'a'.repeat(64)},
    restore: {status: 'complete', verification: 'passed', duration_seconds: 0},
  }
  calls.mockImplementation(async (url: string) => Response.json(url.endsWith('/recovery') ? receipt : storageFixture))
  render(<StoragePanel admin onForbidden={vi.fn()} />)
  await screen.findByText('85 bytes / 100 bytes')
  expect(document.body.textContent).not.toMatch(/[\u4e00-\u9fff]/)
  fireEvent.click(await findQuota())
  expect(screen.getByRole('dialog', {name: 'Edit quota'}).textContent).not.toMatch(/[\u4e00-\u9fff]/)
  fireEvent.click(screen.getByRole('button', {name: 'Close details'}))
  fireEvent.click(screen.getByRole('button', {name: 'Recovery receipt'}))
  await screen.findByText('Synthetic fixture verification only')
  expect(document.body.textContent).not.toMatch(/private_schema_name|private-backup-key|a{64}/)
  fireEvent.click(screen.getByRole('button', {name: 'Copy Backup record'}))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(receipt.backup.consistency_id))
})
it('retains a not-started safe scan receipt when aggregate GET fails, with truthful unknown totals until access revocation',async()=>{
 setLocale('en');let scanned=false,revoked=false;const denied=vi.fn(),stamp='2026-10-26T10:10:00Z'
 calls.mockImplementation(async(url:string,init?:RequestInit)=>{if(url.endsWith('/scan')&&init?.method==='POST'){scanned=true;return Response.json({...storageFixture,inventory:{scanned_at:stamp,status:'unknown',coverage:'not_started',error_code:'storage_control_directory_unsafe',physical_bytes:null,physical_object_count:null,unknown_bytes:null,unknown_count:1,scan_failure_count:1}})}if(url==='/api/v1/admin/storage'&&scanned)return Response.json({detail:{code:revoked?'permission_denied':'storage_accounting_unknown'}},{status:revoked?403:409});return Response.json(url.endsWith('/policy-events?include_labels=true')?{items:[]}:url.endsWith('/recovery')?{status:'unavailable',backup:{status:'unknown'},restore:{status:'unknown'}}:storageFixture)})
 render(<StoragePanel admin onForbidden={denied}/>);await findQuota();fireEvent.click(screen.getByRole('button',{name:'Asset inventory'}));fireEvent.click(screen.getByRole('button',{name:'Scan assets (no deletion)'}));await screen.findByRole('alert');const inventory=await screen.findByRole('region',{name:'Asset inventory'});expect(within(inventory).getByText('Coverage: scan not started.')).toBeTruthy();expect(within(inventory).getByText(new Date(stamp).toLocaleString('en'))).toBeTruthy();expect(within(inventory).getAllByRole('definition').map(field=>field.textContent)).toEqual(['Unknown','Unknown','1','Unknown','1']);expect(within(inventory).getByText('The control directory is unsafe; the scan did not start.')).toBeTruthy();expect(within(inventory).queryByText('Coverage: asset files; database content excluded.')).toBeNull();expect(screen.getByRole('alert').textContent).toContain('Storage accounting is unresolved');revoked=true;fireEvent.click(screen.getByRole('button',{name:'Refresh'}));await waitFor(()=>expect(denied).toHaveBeenCalled());expect(screen.queryByRole('region',{name:'Asset inventory'})).toBeNull()
})
it('shows own reservations/unknown and honest scope without privileged reads',async()=>{
 render(<StoragePanel admin={false} onForbidden={()=>{}}/>);await screen.findByText('85 bytes / 100 bytes');expect(screen.getByText('仅观察，不强制拒绝')).toBeTruthy();expect(screen.getByText(/数据库正文不计入资产配额/)).toBeTruthy();expect(screen.getByText('未知预留：1；未知对象：0')).toBeTruthy();expect(calls.mock.calls.every(([url])=>!String(url).includes('/admin/'))).toBe(true)
})
it('retains policy draft across hide and definitive CAS conflict, then uses refreshed revision on explicit submit',async()=>{
 let revision=2;calls.mockImplementation(async(url:string,init?:RequestInit)=>{if(init?.method==='PUT'){revision=3;return Response.json({detail:{code:'storage_policy_revision_conflict'}},{status:409})}return Response.json(url.endsWith('/policy-events?include_labels=true')?{items:[]}:url.endsWith('/recovery')?{status:'unavailable',backup:{status:'unknown'},restore:{status:'unknown'}}:{...storageFixture,policies:[{...storageFixture.policies[0],revision,limit_bytes:revision===3?150:100}]})})
 const view=render(<StoragePanel admin onForbidden={()=>{}}/>);await findQuota();fireEvent.click(screen.getByRole('button',{name:'编辑配额'}));fireEvent.change(screen.getByLabelText('配额上限（字节）'),{target:{value:'200'}});fireEvent.change(screen.getByLabelText('配额变更理由'),{target:{value:'Explicit policy change'}})
 view.rerender(<StoragePanel admin active={false} onForbidden={()=>{}}/>);view.rerender(<StoragePanel admin active onForbidden={()=>{}}/>);fireEvent.click(screen.getByRole('button',{name:'保存配额'}));await screen.findByText('配额版本已变化；草稿保留，请核对最新版本后重新提交。');expect(await screen.findByLabelText('配额变更理由')).toHaveProperty('value','Explicit policy change');await within(screen.getByRole('dialog')).findByText('150 字节');fireEvent.click(screen.getByRole('button',{name:'保存配额'}));await waitFor(()=>expect(calls.mock.calls.filter(([,init])=>init?.method==='PUT')).toHaveLength(2));expect(JSON.parse(calls.mock.calls.filter(([,init])=>init?.method==='PUT')[1][1].body).expected_revision).toBe(3)
})
it('clears privileged content and drafts after session loss',async()=>{render(<StoragePanel admin onForbidden={()=>{}}/>);fireEvent.click(await findQuota());fireEvent.change(screen.getByLabelText('配额变更理由'),{target:{value:'Private draft'}});clearApiSession();await waitFor(()=>expect(screen.queryByRole('region',{name:'存储治理'})).toBeNull());expect(screen.queryByDisplayValue('Private draft')).toBeNull()})
it('shows unavailable recovery honestly in English without execution controls',async()=>{setLocale('en');render(<StoragePanel admin onForbidden={()=>{}}/>);fireEvent.click(screen.getByRole('button',{name:'Recovery receipt'}));await screen.findByText('Recovery receipt unavailable');expect(screen.getByText('Backups are retained indefinitely.')).toBeTruthy();expect(screen.queryByRole('button',{name:/restore|upload|import/i})).toBeNull()})
it('shows the dated backup and the scope of its verified isolated restore', async () => {
 const backupTime = '2026-11-30T01:09:00Z'
 const restoreTime = '2026-11-30T01:17:00Z'
 calls.mockImplementation(async (url: string) => Response.json(url.endsWith('/recovery') ? {
  status: 'available', synthetic_only: false, source_schema: 'paperassist',
  backup: {status: 'complete', finished_at: backupTime, table_count: 204, sequence_count: 8, asset_count: 0},
  restore: {status: 'complete', finished_at: restoreTime, verification: 'passed', duration_seconds: null},
 } : storageFixture))
 render(<StoragePanel admin onForbidden={() => {}}/>)
 fireEvent.click(screen.getByRole('button', {name: '恢复回执'}))
 expect(await screen.findByText('核验范围（备份时点）：204 张表、8 个序列、0 个附件文件。')).toBeTruthy()
 expect(screen.getByText(new Date(backupTime).toLocaleString('zh-CN'))).toBeTruthy()
 expect(screen.getByText(new Date(restoreTime).toLocaleString('zh-CN'))).toBeTruthy()
 expect(screen.getByText(/隔离恢复核验/)).toBeTruthy()
 expect(screen.queryByText(/耗时（秒）/)).toBeNull()
})
it('never automatically repeats an unknown quota mutation and requires fresh policy/audit reconciliation',async()=>{calls.mockImplementation(async(url:string,init?:RequestInit)=>{if(init?.method==='PUT')throw new TypeError('lost acknowledgement');return Response.json(url.endsWith('/policy-events?include_labels=true')?{items:[]}:url.endsWith('/recovery')?{status:'unavailable',backup:{status:'unknown'},restore:{status:'unknown'}}:storageFixture)});render(<StoragePanel admin onForbidden={()=>{}}/>);fireEvent.click(await findQuota());fireEvent.change(screen.getByLabelText('配额变更理由'),{target:{value:'Retained unknown result'}});fireEvent.click(screen.getByRole('button',{name:'保存配额'}));await screen.findByText('配额提交结果未知；请先刷新政策和审计核对，不自动重发。');await waitFor(()=>expect(screen.getByRole('button',{name:'已核对政策与审计，继续编辑'}).hasAttribute('disabled')).toBe(false));expect(calls.mock.calls.filter(([,init])=>init?.method==='PUT')).toHaveLength(1);expect(screen.getByLabelText('配额变更理由')).toHaveProperty('value','Retained unknown result');expect(screen.getByRole('button',{name:'保存配额'}).hasAttribute('disabled')).toBe(true)})
it('clears all privileged storage drafts on a read-time 403',async()=>{const denied=vi.fn();render(<StoragePanel admin onForbidden={denied}/>);fireEvent.click(await findQuota());fireEvent.change(screen.getByLabelText('配额变更理由'),{target:{value:'Privileged draft'}});calls.mockImplementation(async()=>Response.json({detail:{code:'permission_denied'}},{status:403}));fireEvent.click(screen.getByRole('button',{name:'刷新'}));await waitFor(()=>expect(denied).toHaveBeenCalled());expect(screen.queryByDisplayValue('Privileged draft')).toBeNull();expect(screen.queryByRole('region',{name:'存储治理'})).toBeNull()})
