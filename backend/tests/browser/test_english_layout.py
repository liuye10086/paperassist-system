"""Opt in with PAPERASSIST_RUN_BILLING_BROWSER=1 and a local SPA build."""

from tests.browser import test_billing_browser as billing
from tests.api.test_excel import workbook_bytes
from tests.helpers.billing import A, ANALYSIS, P
from tests.test_project_billing import SCI, THESIS

from playwright.sync_api import expect, sync_playwright

local_site = billing.local_site
WIDTHS = (1440, 1366, 1200, 1100, 1024, 900, 768, 540, 390, 360)
ADMIN_WIDTHS = WIDTHS + (320,)


def change_language(page, language):
    page.locator('.auth-topbar .language-control select').select_option(language)
    expect(page.locator('html')).to_have_attribute('lang', language)


def seed_projects(admin, buyer, url):
    user = buyer.request.get(url + '/api/v1/auth/me').json()['user']
    response = admin.request.put(
        f"{url}{A}/users/{user['id']}", headers=billing.headers(admin, url),
        data={'exempt': True, 'expected_exempt': False, 'reason': 'Local layout test'},
    )
    assert response.ok, response.status
    headers = billing.headers(buyer, url)
    for i, project in enumerate((ANALYSIS, SCI, THESIS) * 2):
        response = buyer.request.post(
            url + P, headers=headers | {'Idempotency-Key': f'layout-{i}'},
            data=project | {'name': f'Example project {i} for testing the English interface'},
        )
        assert response.status == 201, response.status
    buyer.reload()


def project_layout(page, count):
    projects = page.locator('.customer-project-list')
    expect(projects.locator('.research-project-card')).to_have_count(count)
    expect(projects).to_have_attribute('aria-busy', 'false')
    layouts = {}
    for width in WIDTHS:
        page.set_viewport_size({'width': width, 'height': 850})
        layouts[width] = projects.evaluate("""async list => {
            await document.fonts.ready;
            const bounds = list.getBoundingClientRect();
            if (bounds.left < -1 || bounds.right > innerWidth + 1) throw Error('Project list exceeds viewport');
            const result = {};
            for (const selector of ['.admin-filter-options', '.admin-filter-options button', '.admin-search-fields input',
                '.admin-search-fields button', '.research-project-card', '.project-pagination']) {
                const items = list.querySelectorAll(selector);
                if (!items.length) throw Error('Missing ' + selector);
                result[selector] = [...items].map(item => {
                    const {left, top, right, width, height} = item.getBoundingClientRect();
                    if (!width || !height || left < bounds.left - 1 || right > bounds.right + 1)
                        throw Error('Outside project list: ' + selector);
                    return [left, top, width, height].map(Math.round);
                });
            }
            return result;
        }""")
    return layouts


def check_account_actions(page):
    page.evaluate("location.hash = 'admin=accounts'")
    actions = page.locator('.admin-account-list .admin-account-actions')
    expect(actions.locator('.admin-account-assist-button').first).to_be_visible()
    for width in WIDTHS:
        page.set_viewport_size({'width': width, 'height': 850})
        overflow = actions.locator('button').evaluate_all("""buttons => buttons.filter(button => {
            const cell = button.closest('td').getBoundingClientRect();
            const box = button.getBoundingClientRect();
            return !box.width || !box.height || box.left < Math.max(0, cell.left) - 1
                || box.right > Math.min(innerWidth, cell.right) + 1
                || box.top < cell.top - 1 || box.bottom > cell.bottom + 1
                || button.scrollWidth > button.clientWidth + 1;
        }).map(button => button.innerText)""")
        assert not overflow, (width, overflow)

    for action in ('assist', 'delete'):
        actions.locator(f'.admin-account-{action}-button').first.click()
        dialog = page.get_by_role('dialog')
        expect(dialog).to_be_visible()
        untranslated = dialog.evaluate(r"""dialog => [
            dialog.innerText, ...Array.from(dialog.querySelectorAll('[aria-label], [placeholder], [title]'),
                el => [el.ariaLabel, el.placeholder, el.title].join(' '))
        ].filter(text => /\p{Script=Han}/u.test(text))""")
        assert not untranslated, (action, untranslated)
        page.keyboard.press('Escape')
        expect(dialog).to_be_hidden()


def check_task_and_audit_tables(page):
    page.evaluate("location.hash = 'admin=tasks'")
    tasks = page.locator('.admin-task-list .operations-table-scroll')
    expect(tasks).to_be_visible()
    for width in WIDTHS:
        page.set_viewport_size({'width': width, 'height': 850})
        assert tasks.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), width

    page.evaluate("location.hash = 'admin=logs'")
    page.locator('.admin-logs-panel .usage-navigation button').nth(1).click()
    reason = page.locator('.audit-records .operations-reason').first
    expect(reason).to_be_visible()
    for width in WIDTHS:
        page.set_viewport_size({'width': width, 'height': 850})
        assert reason.evaluate('el => el.clientWidth >= 64'), width


def test_english_layout(local_site):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge', headless=True, args=['--disable-background-networking'])
        try:
            admin = billing.login(browser, local_site, 'admin')
            buyer = billing.login(browser, local_site, 'buyer1')
            seed_projects(admin, buyer, local_site)
            original = project_layout(buyer, 6)
            change_language(buyer, 'en')
            assert project_layout(buyer, 6) == original
            billing.btn(buyer, 'Analysis project').click()
            filtered = project_layout(buyer, 2)
            change_language(buyer, 'zh-CN')
            expect(billing.btn(buyer, '分析项目')).to_have_attribute('aria-pressed', 'true')
            assert project_layout(buyer, 2) == filtered
            change_language(admin, 'en')
            check_account_actions(admin)
            check_task_and_audit_tables(admin)
        finally:
            browser.close()


def admin_layout(page, selector, english):
    workspace = page.locator('.operations-workspace:visible')
    expect(workspace.locator(selector).first).to_be_visible()
    positions = {}
    for width in ADMIN_WIDTHS:
        page.set_viewport_size({'width': width, 'height': 850})
        positions[width] = workspace.evaluate(r"""async (root, {selector, english}) => {
            await document.fonts.ready;
            const visible = el => el.offsetWidth && el.offsetHeight && !el.closest('[hidden]');
            const fields = [...root.querySelectorAll('input,select,textarea,button,dialog')].filter(visible);
            if (english) {
                const texts = [root.innerText, ...fields.flatMap(el =>
                    [el.ariaLabel, el.title, el.placeholder, ...Array.from(el.options || [], o => o.text)])];
                const untranslated = texts.filter(s => s && /\p{Script=Han}/u.test(s));
                if (untranslated.length) throw Error(untranslated.join(' '));
            }
            for (const field of fields) {
                const rect = field.getBoundingClientRect();
                const form = field.closest('form');
                const container = (form?.offsetWidth ? form : field.closest('dialog, .operations-workspace')).getBoundingClientRect();
                if (rect.left < Math.max(container.left, 0) - 1 || rect.right > Math.min(container.right, innerWidth) + 1)
                    throw Error('Out of bounds at ' + innerWidth + ': ' + field.outerHTML.slice(0, 170));
            }
            return [...root.querySelectorAll(selector)].filter(visible).map(el => {
                const {left, top, width, height} = el.getBoundingClientRect();
                return [left, top + scrollY, width, height].map(Math.round);
            });
        }""", {'selector': selector, 'english': english})
    return positions


def test_admin_layout(local_site):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge', headless=True, args=['--disable-background-networking'])
        try:
            page = billing.login(browser, local_site, 'admin')
            for key, selector in {
                'accounts': '.admin-account-list .admin-account-toolbar, .admin-account-list .operations-filters input, .admin-account-list .operations-filters select',
                'reviews': '.registration-list .admin-account-toolbar, .registration-list .admin-status-filters button',
                'permissions': '.project-assignments .admin-account-toolbar, .project-assignments .admin-status-filters button',
                'tasks': '.admin-task-filters .admin-account-toolbar, .admin-task-list .admin-account-pager, .admin-task-filters select, .admin-task-filters input',
                'billing': '.admin-billing-tabs',
                'usage': '.admin-usage-panel .usage-view-tabs, .admin-usage-panel .usage-filters select',
                'logs': '.admin-logs-panel .usage-view-tabs',
                'storage': '.storage-governance .usage-view-tabs',
                'configurations': '.configuration-layered .usage-view-tabs',
                'mail': '.mail-panel .admin-status-filters',
                'runtime': '.runtime-toolbar',
            }.items():
                page.set_viewport_size({'width': 1366, 'height': 850})
                page.evaluate('name => { location.hash = "admin=" + name }', key)
                expect(page.locator('.operations-workspace:visible ' + selector.split(',')[0]).first).to_be_visible()
                if key == 'tasks':
                    page.locator('.admin-task-filters .admin-more-filters').click()
                    page.locator('.admin-task-filters [name=task_type]').select_option('bio_insight_figure')
                    page.locator('.admin-task-filters [name=status]').select_option('waiting_confirmation')
                if key == 'billing':
                    page.locator('.admin-billing .admin-more-filters').click()
                    page.locator('.admin-billing [name=payment_status]').select_option(index=1)
                original = admin_layout(page, selector, False)
                change_language(page, 'en')
                english = admin_layout(page, selector, True)
                assert english == original, (key, {w: (original[w], english[w]) for w in ADMIN_WIDTHS if english[w] != original[w]})
                change_language(page, 'zh-CN')
            change_language(page, 'en')
            page.evaluate("location.hash = 'admin=accounts'")
            page.locator('.admin-account-assist-button').first.click()
            email = page.get_by_role('dialog').locator('input[type=email]')
            assert not email.evaluate('el => el.reportValidity()')
            expect(page.locator('.action-toast:visible')).to_contain_text('Please fill out this field')
            email.fill('invalid')
            expect(email).to_have_value('invalid')
            assert not email.evaluate('el => el.reportValidity()')
            expect(page.locator('.action-toast:visible')).to_contain_text('email address')
            email.fill('valid@example.com')
            expect(email).to_have_value('valid@example.com')
            expect(page.locator('.action-toast:visible')).to_have_count(0)
            assert email.evaluate('el => el.reportValidity()')
        finally:
            browser.close()


def seed_analyst_projects(admin, buyer, analyst, url):
    user = buyer.request.get(url + '/api/v1/auth/me').json()['user']
    analyst_id = analyst.request.get(url + '/api/v1/auth/me').json()['user']['id']
    response = admin.request.put(
        f"{url}{A}/users/{user['id']}", headers=billing.headers(admin, url),
        data={'exempt': True, 'expected_exempt': False, 'reason': 'Local layout test'},
    )
    assert response.ok, response.status
    for i in range(6):
        response = buyer.request.post(
            url + P, headers=billing.headers(buyer, url) | {'Idempotency-Key': f'analyst-layout-{i}'},
            data=ANALYSIS | {'name': f'Project {i} for checking the analyst interface on a narrow display'},
        )
        assert response.status == 201, response.text()[:210]
        pid = response.json()['id']
        base = url + P + '/' + pid
        if i == 5:
            response = buyer.request.post(
                base + '/files', headers=billing.headers(buyer, url),
                multipart={'file': {'name': 'Example-synthetic-workbook-for-review.xlsx', 'mimeType': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'buffer': workbook_bytes()}},
            )
            assert response.status == 201, response.text()[:210]
            file_id = response.json()['file']['id']
            response = buyer.request.post(
                base + '/requirements', headers=billing.headers(buyer, url) | {'Idempotency-Key': 'en-confirm'},
                data={'expected_revision': 1, 'operation': 'confirm',
                      'content': {'schema_version': 1, 'services': ['analysis'], 'notes': 'Synthetic project for testing the assigned project workspace.',
                                  'scope_items': [{'id':'customer.type.excel_statistics','title':'Excel statistics','delivery_kind':'analysis','status':'planned'}]}},
            )
            assert response.status == 201, response.text()[:250]
        response = admin.request.patch(
            url + '/api/v1/admin/project-assignments/' + pid, headers=billing.headers(admin, url),
            data={'analyst_id': analyst_id, 'expected_revision': 0, 'reason': 'Synthetic UI assignment'},
        )
        assert response.ok, response.text()[:200]
    analyst.reload()
    expect(analyst.locator('.assigned-project-list .assigned-open')).to_have_count(5)
    return pid, file_id


def analyst_positions(page, selectors):
    result = {}
    for width in WIDTHS:
        page.set_viewport_size({'width': width, 'height': 850})
        result[width] = page.evaluate("""async selectors => {
            await document.fonts.ready
            const positions = {}
            for (const selector of selectors) {
                const elements = [...document.querySelectorAll(selector)].filter(el => el.offsetWidth)
                if (!elements.length) throw Error('Missing ' + selector)
                positions[selector] = elements.map(el => {
                    const {left, top, right, width, height} = el.getBoundingClientRect()
                    if (left < -1 || right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2)
                        throw Error('Overflow at ' + innerWidth + ' in ' + selector)
                    return [left, top, width, height].map(Math.round)
                })
            }
            return positions
        }""", selectors)
    return result


def test_analyst_english_layout(local_site):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge', headless=True, args=['--disable-background-networking'])
        try:
            admin = billing.login(browser, local_site, 'admin')
            buyer = billing.login(browser, local_site, 'buyer1')
            page = billing.login(browser, local_site, 'analyst')
            pid, _ = seed_analyst_projects(admin, buyer, page, local_site)
            listing = ['.assigned-project-list ' + s for s in (
                '.admin-filter-options button', '.admin-search-fields input', '.admin-search-fields button',
                '.project-table-scroll', '.assigned-open', '.project-pagination', '.project-pagination button',
            )]
            original = analyst_positions(page, listing)
            change_language(page, 'en')
            assert analyst_positions(page, listing) == original
            billing.btn(page, 'Research project').click()
            expect(page.locator('.assigned-project-list[aria-busy=false]')).to_be_visible()
            filtered = analyst_positions(page, listing)
            change_language(page, 'zh-CN')
            assert analyst_positions(page, listing) == filtered
            page.goto(f'{local_site}/#project={pid}&section=overview&view=settings')
            progress = page.locator('.analyst-progress .analyst-form')
            expect(progress).to_be_visible()
            progress.locator('select').select_option('needs_materials')
            progress.locator('textarea').fill('Check the sample information')
            detail = ['.project-steps', '.project-steps button', '.analyst-progress .analyst-form select',
                      '.analyst-progress .analyst-form textarea', '.analyst-progress .analyst-form button']
            before = analyst_positions(page, detail)
            change_language(page, 'en')
            expect(progress.locator('textarea')).to_have_value('Check the sample information')
            expect(progress.locator('select')).to_have_value('needs_materials')
            assert analyst_positions(page, detail) == before
            page.locator('.project-steps button').last.click()
            expect(page.locator('.analyst-delivery-candidate-row')).to_be_visible()
            analyst_positions(page, ['.analyst-delivery-panel > .module-views > nav',
                                     '.analyst-delivery-candidate-row', '.analyst-delivery-footer button'])
        finally:
            browser.close()
