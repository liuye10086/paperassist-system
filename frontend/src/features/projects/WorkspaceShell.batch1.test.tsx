import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { useState } from 'react'
import { readFileSync } from 'node:fs'
import WorkspaceShell, { WorkspaceFrame, type ProjectSection } from './WorkspaceShell'
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
function Harness({ type = 'sci' }: {type?: 'sci' | 'thesis'}) {
 const [section,setSection]=useState<ProjectSection>('overview')
 return <WorkspaceShell view="project" onNavigate={vi.fn()} onCreate={vi.fn()} projectName="测试研究" projectType={type} section={section} onSectionChange={setSection} onCurrentProject={vi.fn()}><p>body</p></WorkspaceShell>
}
test('groups enter first task and expose every applicable task',async()=>{
 const user=userEvent.setup(); render(<Harness/>); const nav=within(screen.getByRole('navigation',{name:'项目导航'}))
 expect(nav.queryByRole('button',{name:'项目文件'})).toBeNull()
 await user.click(nav.getByRole('button',{name:'材料准备'})); expect(nav.getByRole('button',{name:'项目文件'}).getAttribute('aria-current')).toBe('page')
 await user.click(nav.getByRole('button',{name:'文献'})); expect(nav.getByRole('button',{name:'文献'}).getAttribute('aria-current')).toBe('page')
 await user.click(nav.getByRole('button',{name:'分析与成果'})); expect(nav.queryByRole('button',{name:'文献'})).toBeNull(); expect(nav.getByRole('button',{name:'图表与报告'})).toBeTruthy()
 await user.click(nav.getByRole('button',{name:'稿件写作'})); expect(nav.getByRole('button',{name:'期刊建议'})).toBeTruthy(); expect(nav.queryByRole('button',{name:'学校模板'})).toBeNull()
 await user.click(nav.getByRole('button',{name:'评审与修改'})); expect(nav.getByRole('button',{name:'项目任务'})).toBeTruthy()
 expect(nav.queryByRole('button',{name:'项目概览'})).toBeNull(); await user.click(nav.getByRole('button',{name:'材料准备'})); expect(nav.queryByRole('button',{name:'项目任务'})).toBeNull()
})
test('thesis writing and mobile Escape keep navigation usable',async()=>{
 const user=userEvent.setup();render(<Harness type="thesis"/>);const nav=within(screen.getByRole('navigation',{name:'项目导航'}));await user.click(nav.getByRole('button',{name:'稿件写作'}));expect(nav.getByRole('button',{name:'毕业论文写作'})).toBeTruthy();expect(nav.getByRole('button',{name:'学校模板'})).toBeTruthy()
 const menu=screen.getByRole('button',{name:'导航'});await user.click(menu);expect(menu.getAttribute('aria-expanded')).toBe('true');await user.keyboard('{Escape}');expect(menu.getAttribute('aria-expanded')).toBe('false');expect(document.activeElement).toBe(menu)
})

test('leaving the mobile breakpoint closes the navigation dialog', async () => {
 const breakpoint = new EventTarget()
 vi.stubGlobal('matchMedia', () => breakpoint)
 const user = userEvent.setup()
 render(<Harness />)
 const menu = screen.getByRole('button', { name: '导航' })
 await user.click(menu)
 expect(screen.getByRole('dialog', { name: '主要导航' })).toBeTruthy()
 const resize = Object.assign(new Event('change'), { matches: true })
 act(() => { breakpoint.dispatchEvent(resize) })
 expect(screen.queryByRole('dialog', { name: '主要导航' })).toBeNull()
 expect(menu.getAttribute('aria-expanded')).toBe('false')
})

test('the sidebar home button uses the same icon as the browser tab', async () => {
 const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html')
 const favicon = page.querySelector('link[rel="icon"]')!.getAttribute('href')
 const onHome = vi.fn()
 render(<WorkspaceFrame homeLabel="返回我的项目" onHome={onHome} navigation={() => null}><p>Content</p></WorkspaceFrame>)
 const logo = screen.getByRole('button', { name: '返回我的项目' }).querySelector('img')
 expect(logo?.getAttribute('src')).toBe(favicon)
 expect(logo?.alt).toBe('')
 await userEvent.setup().click(logo!)
 expect(onHome).toHaveBeenCalledOnce()
})

const shellCss = ['auth/auth.css', 'projects/workspace.css', 'operations/operations.css']
  .map(path => readFileSync('src/features/' + path, 'utf8')).join('\n')

test.each(['admin-workbench', 'customer-workbench', ''])('keeps navigation and both desktop offsets in lockstep for "%s"', async className => {
 const user = userEvent.setup()
 const { container } = render(<div className="authenticated-app">
   <style>{shellCss}</style>
   <header className="auth-topbar" />
   <WorkspaceFrame className={className} onHome={vi.fn()} navigation={() => null}><p>Content</p></WorkspaceFrame>
 </div>)
 const sidebar = container.querySelector('.workspace-sidebar')!
 const header = container.querySelector('.auth-topbar')!
 const main = screen.getByRole('main')
 const toggle = container.querySelector('.sidebar-toggle')!
 const aligned = () => {
   const width = getComputedStyle(sidebar).width
   expect(width).toBeTruthy()
   for (const region of [header, main]) {
     const style = getComputedStyle(region)
     expect(style.marginInlineStart).toBe(width)
     // A separate offset animation can begin at zero while a fixed sidebar is already visible.
     expect(style.transition).not.toMatch(/margin|\ball\b/)
   }
   expect(getComputedStyle(sidebar).transition).not.toMatch(/\bwidth\b|\ball\b/)
 }
 aligned()
 await user.click(toggle)
 expect(toggle.getAttribute('aria-expanded')).toBe('false')
 aligned()
 await user.click(toggle)
 expect(toggle.getAttribute('aria-expanded')).toBe('true')
 aligned()
})
