"""Opt-in Edge + built SPA + real FastAPI + isolated PostgreSQL. No external payment navigation."""

import base64
import hashlib
import io
import os
from pathlib import Path
import re
import socket
from threading import Thread
import time
from urllib.parse import parse_qs, urlsplit

import pytest
import uvicorn
from openpyxl import Workbook
from starlette.staticfiles import StaticFiles

from app.adapters import payment_gateways as gateway
from app.auth.service import create_user
from app.db.database import database_connection
from app.main import app
from tests.auth.test_account_roles import PASSWORD

if os.environ.get('PAPERASSIST_RUN_BILLING_BROWSER') != '1':
    pytest.skip('Opt in after building the SPA and installing Playwright and Edge.', allow_module_level=True)

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[3]
CASES = [
    ('buyer1', 'research', 'basic', 'stripe', 1366),
    ('buyer2', 'research', 'pro', 'alipay', 375),
    ('buyer3', 'sci', 'basic', 'alipay', 390),
    ('buyer4', 'sci', 'pro', 'stripe', 1366),
    ('buyer5', 'thesis', 'basic', 'stripe', 1366),
    ('buyer6', 'thesis', 'pro', 'alipay', 390),
]


def create_billing_user(name, role):
    # Billing workflows exercise saved Chinese preferences after the English sign-in screen.
    user = create_user(name + '@billing.example', PASSWORD, role=role)
    assert user['ui_language'] == 'en'
    with database_connection(write=True) as db:
        db.execute("UPDATE users SET ui_language = 'zh-CN' WHERE id = %s", (user['id'],))


@pytest.fixture()
def local_site(postgres_schema, monkeypatch, tmp_path):
    assert postgres_schema.environment == 'test' and postgres_schema.url.database == 'paperassist_system_test'
    dist = Path(os.environ.get('PAPERASSIST_BILLING_WEB_DIR', ROOT / 'frontend' / 'dist')).resolve()
    assert (dist / 'index.html').is_file(), 'Build the local frontend first.'
    static = StaticFiles(directory=dist, html=True)

    async def site(scope, receive, send):
        api = scope['type'] != 'http' or scope['path'].startswith('/api/')
        await (app if api else static)(scope, receive, send)

    monkeypatch.setenv('PAPERASSIST_BILLING_WORKER_ENABLED', '0')
    for name in ('TMP', 'TEMP', 'TMPDIR'):
        monkeypatch.setenv(name, str(tmp_path))
    for role in ('admin', 'analyst'):
        create_billing_user(role, role)
    for name, *_ in CASES:
        create_billing_user(name, 'customer')
    monkeypatch.setattr(gateway, 'gateway_configured', lambda *args: False)
    server = uvicorn.Server(uvicorn.Config(site, log_level='warning', access_log=False))
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        url = 'http://127.0.0.1:' + str(sock.getsockname()[1])
        monkeypatch.setenv('PAPERASSIST_AUTH_TRUSTED_ORIGINS', url)
        thread = Thread(target=server.run, kwargs={'sockets': [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(200):
                if server.started:
                    break
                assert thread.is_alive()
                time.sleep(0.05)
            assert server.started
            yield url
        finally:
            server.should_exit = True
            thread.join(timeout=15)
            assert not thread.is_alive()


def btn(page, label):
    return page.get_by_role('button', name=label, exact=True)


def login(browser, url, role, width=1366):
    page = browser.new_page(viewport={'width': width, 'height': 900 if width > 420 else 844}, locale='zh-CN')
    page.set_default_timeout(20000)
    page.route(
        '**/*', lambda route: route.continue_() if route.request.url.startswith(url + '/') else route.abort()
    )
    page.goto(url)
    expect(page.locator('.auth-language select')).to_have_value('en')
    expect(page.locator('html')).to_have_attribute('lang', 'en')
    btn(page, 'Password').click()
    page.locator('input[name=email]').fill(role + '@billing.example')
    page.locator('input[name=password]').fill(PASSWORD)
    page.locator('input[name=password]').press('Enter')
    expect(page.locator('input[name=password]')).to_have_count(0, timeout=20000)
    expect(page.locator('.auth-topbar .language-control select')).to_have_value('zh-CN')
    expect(page.locator('html')).to_have_attribute('lang', 'zh-CN')
    if role.startswith('buyer'):
        expect(page.locator('.customer-workbench')).to_be_visible(timeout=20000)
    return page


def capture(p, name):
    p.bring_to_front()
    # Keep the fixed mobile header at the top of the full-page evidence.
    p.evaluate("() => window.scrollTo({top:0,left:0,behavior:'instant'})")
    p.mouse.move(p.viewport_size['width'] - 8, 80)
    p.wait_for_timeout(400)
    assert p.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth+1")
    if p.viewport_size['width'] >= 1024 and p.locator('.workspace-sidebar:visible').count():
        frame = sidebar_frames(p, name, 2)[-1]
        assert frame['left'] >= frame['sidebar'] - 1 and frame['scroll'] == 0, frame
    numbers = p.locator('.admin-order-identity:visible > strong')
    if numbers.count():
        lines = numbers.evaluate_all("""elements => elements.map(e => {
            const range = document.createRange(); range.selectNodeContents(e);
            return range.getClientRects().length;
        })""")
        assert all(length == 1 for length in lines), (name, lines)
    if path := os.environ.get('PAPERASSIST_BILLING_EVIDENCE'):
        directory = Path(path).resolve()
        assert (ROOT / 'script' / '.runtime').resolve() in directory.parents
        directory.mkdir(parents=True, exist_ok=True)
        p.screenshot(path=directory / (name + '.png'), full_page=True)
    print('viewport', name, p.viewport_size['width'])


def project_id(address):
    return parse_qs(urlsplit(address).fragment)['customer-project'][0]


def headers(p, url):
    me = p.request.get(url + '/api/v1/auth/me').json()
    return {'Origin': url, 'X-PaperAssist-Client': 'web', 'X-CSRF-Token': me['csrf_token']}


def create(p, kind, title):
    p.get_by_role('button', name='新建项目').first.click()
    form = p.locator('.customer-project-form')
    form.locator('select').first.select_option(kind)
    form.locator('input').first.fill(title)
    form.locator('textarea').first.fill('对照合成数据，描述样本分布与结果。')
    if kind == 'sci':
        form.locator('.sci-settings-fields select').first.select_option('research')
        form.locator('.sci-settings-title input').fill('A descriptive study of synthetic observations')
        form.locator('.sci-journal-options input[type=radio]').first.check()
    if kind == 'thesis':
        form.locator('input[type=checkbox]').check()
        form.locator('.thesis-basics-fields select').first.select_option('硕士')
        form.locator('.thesis-basics-fields select').nth(2).select_option('zh-CN')
        form.locator('.thesis-school-field input').fill('示例大学')
        form.locator('.thesis-basics-fields input').nth(1).fill('样本分布与模型比较')
    if kind != 'research':
        for word in ('合成数据', '样本分布', '统计', '比较'):
            field = form.locator('.paper-keywords input').first
            field.fill(word)
            field.press('Enter')
    form.locator('button[type=submit]').click()
    rec = 'pro' if kind == 'research' else 'basic'
    expect(p.locator('.billing-plan-' + rec + ' input')).to_be_checked(timeout=10000)
    expect(p.locator('.billing-plan-' + rec)).to_contain_text('推荐')
    return form


def method(p, channel, plan):
    p.locator('.billing-method', has_text='Stripe' if channel == 'stripe' else '支付宝').click()
    price = {'basic': (19, 149), 'pro': (29, 249), 'topup': (10, 79)}[plan][channel == 'alipay']
    value = ('$' if channel == 'stripe' else '¥') + str(price)
    expect(p.get_by_test_id('billing-total')).to_contain_text(value)
    return value


def pay(p, channel, plan, tag):
    method(p, channel, plan)
    btn(p, '继续支付').click()
    expect(btn(p, '我已付款')).to_be_visible(timeout=10000)
    expect(p.locator('body')).to_contain_text('测试占位图，不可扫码')
    assert not p.locator('.billing-pay-link').count()
    capture(p, 'bill-' + tag)
    return parse_qs(urlsplit(p.url).fragment)['id'][0]


def declare(p):
    btn(p, '我已付款').click()
    bal = p.locator('.billing-balance')
    expect(bal).to_contain_text('项目已可用，付款核对中', timeout=15000)
    expect(bal).to_contain_text('100%')
    return p.url


def lost_declaration(page, url, number):
    """The bank transfer already happened. Lose the response, then restore the same order."""
    order_url = url + '/api/v1/billing/orders/' + number
    granted = []

    def drop_response(route):
        response = route.fetch()
        assert response.ok
        granted.append(response.json()['project_id'])
        route.abort('connectionreset')

    page.route(order_url + '/declare', drop_response, times=1)
    page.route(order_url, lambda route: route.abort('internetdisconnected'))
    btn(page, '我已付款').click()
    expect(btn(page, '重试')).to_be_visible(timeout=15000)
    expect(page.get_by_text('操作结果待确认，请重查原订单。请勿重复付款。')).to_be_visible()
    expect(page.locator('.billing-pay-link,.billing-qr,.billing-placeholder')).to_have_count(0)
    expect(btn(page, '尚未付款，取消订单')).to_have_count(0)
    capture(page, 'manual-declare-offline')
    page.unroute(order_url)
    btn(page, '重试').click()
    expect(page.locator('.billing-balance')).to_contain_text('项目已可用，付款核对中', timeout=15000)
    expect(page.locator('.billing-balance')).to_contain_text('100%')
    assert granted == [project_id(page.url)]
    assert len(page.request.get(url + '/api/v1/projects').json()) == 1
    return page.url


def purchase(b, url, role, kind, plan, channel, width):
    p = login(b, url, role, width=width)
    title = (
        {'sci': 'SCI 研究方法与指标对照', 'research': '样本分布与数据分析', 'thesis': '毕业论文项目'}[kind]
        + ' · '
        + plan.title()
    )
    tag = kind + '-' + plan
    try:
        form = create(p, kind, title)
        p.reload()
        btn(p, '返回修改').click()
        expect(form.locator('input').first).to_have_value(title)
        if kind == 'sci':
            expect(form.locator('.sci-settings-title input')).to_have_value(
                'A descriptive study of synthetic observations'
            )
            expect(form.locator('.sci-journal-options input').first).to_be_checked()
        if kind == 'thesis':
            expect(form.locator('.thesis-school-field input')).to_have_value('示例大学')
            expect(form.locator('.thesis-basics-fields select').first).to_have_value('硕士')
        if kind != 'research':
            expect(form).to_contain_text('样本分布')
        form.locator('button[type=submit]').click()
        p.locator('.billing-plan-' + plan).click()
        for ch in ['stripe', 'alipay']:
            method(p, ch, plan)
        capture(p, 'choice-' + tag)
        price = method(p, channel, plan)
        p.locator('select').first.select_option('en')
        expect(p.locator('html')).to_have_attribute('lang', 'en')
        expect(p.get_by_test_id('billing-total')).to_contain_text(price)
        capture(p, 'en-' + tag)
        p.locator('select').first.select_option('zh-CN')
        expect(btn(p, '继续支付')).to_be_enabled(timeout=8000)
        num = pay(p, channel, plan, tag)
        if role == 'buyer1':
            p.context.close()
            p = login(b, url, role, width=width)
            btn(p, '我的订单').click()
            btn(p, '查看订单 ' + num).click()
        p.reload()
        expect(btn(p, '我已付款')).to_be_visible(timeout=10000)
        address = lost_declaration(p, url, num) if role == 'buyer2' else declare(p)
        capture(p, 'project-' + tag)
        print('granted', tag, channel, num, address)
        btn(p, '追加额度').click()
        expect(p.locator('.billing-target')).to_contain_text(title)
        other = 'stripe' if channel == 'alipay' else 'alipay'
        extra = pay(p, other, 'topup', 'topup-' + tag)
        pid = project_id(address)
        assert project_id(declare(p)) == pid
        receipts = p.request.get(url + '/api/v1/billing/orders').json()['items']
        selected = [k for k in receipts if k['id'] in (num, extra)]
        assert len(selected) == 2 and all(
            k['project_id'] == pid and k['grant_status'] == 'granted' and k['payment_status'] == 'pending'
            for k in selected
        )
        btn(p, '追加额度').click()
        expect(btn(p, '继续支付')).to_be_disabled()
        expect(p.locator('body')).to_contain_text('有订单正在核对，人工支付暂不可用。')
        capture(p, 'limit-' + tag)
        print('passed', role, kind, plan, channel, width, num, extra)
        return next(row for row in selected if row['id'] == num)
    finally:
        p.context.close()


def freeze_cycle(p, c, item, url):
    A = url + '/api/v1/admin/billing'
    B = url + '/api/v1/billing'
    num = item['id']
    pid = item['project_id']
    c.goto(url + '/#billing=order&id=' + num)
    c.reload()
    expect(c.locator('body')).to_contain_text(num, timeout=15000)
    c.get_by_label('渠道交易号').fill('LOCAL-' + num)
    btn(c, '补充交易号').click()
    expect(c.locator('.billing-facts').first).to_contain_text('LOCAL-' + num)
    capture(c, 'customer-reference')
    btn(c, '进入项目').click()
    expect(c.locator('.billing-balance')).to_contain_text('项目已可用，付款核对中')
    receipt = 'LOCAL-' + num
    p.locator('.admin-billing input[name=q]').fill(receipt)
    with p.expect_response(lambda r: urlsplit(r.url).path.endswith('/billing/orders/search')) as matched:
        btn(p, '筛选订单').click()
    request = matched.value.request
    assert matched.value.ok and request.method == 'POST' and request.post_data_json == {'q': receipt}
    assert receipt not in request.url and 'q' not in parse_qs(urlsplit(request.url).query)
    expect(p.locator('.admin-billing-item')).to_have_count(1, timeout=15000)
    btn(p, '核对订单 ' + num).click()
    expect(p.get_by_label('渠道交易号', exact=True)).to_have_value('LOCAL-' + num)
    capture(p, 'admin-match')
    for reason, op, state in [
        ('对账中', '暂未匹配', 'pending'),
        ('测试判定', '确认未付款并冻结项目', 'rejected'),
        ('测试更正', '纠正误判并恢复待核销', 'pending'),
        ('', '核实到账', 'verified'),
    ]:
        if reason:
            p.get_by_label('操作原因', exact=True).fill(reason)
        with p.expect_response(
            lambda r: r.request.method == 'POST' and r.url.startswith(A + '/orders/' + num + '/')
        ) as result:
            btn(p, op).click()
        assert result.value.ok and result.value.json()['payment_status'] == state
        print('admin', op, state)
        p.wait_for_timeout(800)
        c.reload()
        if state == 'rejected':
            expect(c.locator('.billing-balance')).to_contain_text('已冻结')
            expect(btn(c, '追加额度')).to_have_count(0)
            capture(c, 'customer-frozen')
        else:
            expect(c.locator('.billing-balance')).to_contain_text('100%')
            expect(btn(c, '追加额度')).to_be_enabled()
    assert len(p.request.get(A + '/projects/' + pid + '/ledger').json()['items']) == 2
    assert c.request.get(B + '/catalog').json()['pending_count'] == 1
    btn(c, '追加额度').click()
    expect(btn(c, '继续支付')).to_be_enabled()
    capture(c, 'customer-released')
    capture(p, 'admin-verified')
    print('matching, freeze, restore, no duplicate grant, slot released')


def admin_tabs(p):
    for title, key in (
        ('用户与项目', 'projects'),
        ('套餐与收款设置', 'settings'),
        ('经营统计', 'stats'),
        ('订单与核销', 'orders'),
    ):
        btn(p, title).click()
        p.wait_for_timeout(850)
        capture(p, 'admin-' + key)
        p.set_viewport_size({'width': 390, 'height': 844})
        capture(p, 'mobile-admin-' + key)
        if key == 'stats':
            expect(p.get_by_text('待人工核查金额', exact=True)).to_have_count(2)
            locale = p.locator('select').filter(has=p.locator('option[value="zh-CN"]')).first
            locale.select_option('en')
            expect(p.get_by_text('Awaiting manual review', exact=True)).to_have_count(2)
            capture(p, 'mobile-admin-stats-en')
            locale.select_option('zh-CN')
            expect(p.get_by_text('待人工核查金额', exact=True)).to_have_count(2)
        p.set_viewport_size({'width': 1366, 'height': 900})
        print('tab', title)


def download_at_zero(b, url, admin, c, item):
    API = url + '/api/v1'
    B = API + '/billing'
    A = API + '/admin/billing'
    pid = item['project_id']
    analyst = login(b, url, 'analyst')
    try:
        route = url + '/#customer-project=' + pid + '&step=upload'
        c.goto(route)
        proj = admin.request.get(A + '/projects', params={'q': pid}).json()['items'][0]
        if proj['balance_micro_usd']:
            response = admin.request.post(
                A + '/projects/' + pid + '/adjust',
                headers={**headers(admin, url), "Idempotency-Key": "zero"},
                data={'reason': '合成数据测试零余额下载', 'delta_micro_usd': -proj['balance_micro_usd']},
            )
            assert response.ok, response.status
        c.reload()
        expect(c.locator('.billing-balance')).to_contain_text('付费任务已暂停', timeout=15000)
        expect(c.locator('.billing-balance')).to_contain_text('剩余额度 0%')
        # Synthetic only. Download the exact object through the browser.
        wb = Workbook()
        for row in [['group', 'total'], ['A', 2], ['B', 5], ['C', 7]]:
            wb.active.append(row)
        buf = io.BytesIO()
        wb.save(buf)
        file = buf.getvalue()
        name = 'billing-example-' + hashlib.sha256(file).hexdigest()[:8] + '.xlsx'
        c.locator('input[type=file]').first.set_input_files(
            dict(
                name=name,
                mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                buffer=file,
            )
        )
        btn(c, '开始上传').click()
        link = c.get_by_role('link', name='下载 ' + name, exact=True).first
        expect(link).to_be_visible(timeout=30000)
        with c.expect_download() as dl:
            link.click()
        download = dl.value
        assert download.suggested_filename == name and download.path().read_bytes() == file
        print('download OK, zero balance,', len(file), 'bytes', hashlib.sha256(file).hexdigest())
        capture(c, 'customer-download')
        assert not c.request.get(API + '/projects/' + pid + '/model-usage').ok
        assigned = admin.request.patch(
            API + '/admin/project-assignments/' + pid,
            headers=headers(admin, url),
            data=dict(
                analyst_id=analyst.request.get(API + '/auth/me').json()['user']['id'],
                expected_revision=0,
                reason='合成数据测试',
            ),
        )
        print('assign', assigned.status)
        assert assigned.status == 200
        analyst.reload()
        expect(analyst.locator('body')).to_contain_text(item['project_name'], timeout=15000)
        analyst.get_by_text(item['project_name'], exact=True).first.click()
        analyst.wait_for_timeout(900)
        capture(analyst, 'analyst-project')
        assert analyst.request.get(A + '/orders').status == 403
        assert analyst.request.get(B + '/orders/' + item['id']).status in (403, 404)
        assert analyst.request.get(API + '/projects/' + pid + '/model-usage').status in (403, 404)
        assert not re.search(
            r'微美元|Token|micro_usd|单次费用|费用明细|预算确认', analyst.locator('body').inner_text(), re.I
        )
        print('analyst selected owner project, restricted cost and orders OK')
        btn(c, '追加额度').click()
        oid = pay(c, 'stripe', 'topup', 'from-zero')
        assert project_id(declare(c)) == pid
        row = admin.request.get(A + '/projects', params={'q': pid}).json()['items'][0]
        assert row['balance_micro_usd'] == 5000000
        print('top-up from 0 to $5, same project', oid)
    finally:
        analyst.context.close()


def automatic_return(browser, url, admin, monkeypatch):
    # No actual link, QR code, credential or outbound request. A return URL alone is insufficient.
    path = url + '/api/v1/admin/billing/settings'
    config = admin.request.get(path).json()
    assert all(c['test'] for c in config['channels'])
    for channel in config['channels']:
        channel['mode'] = 'automatic'
    monkeypatch.setattr(gateway, 'gateway_configured', lambda channel, env: env == 'test')
    monkeypatch.setattr(
        gateway,
        'create_checkout',
        lambda item: dict(provider_order_id='local-' + item['id'], payment_url='', qr_code=''),
    )
    assert admin.request.put(path, data=config, headers=headers(admin, url)).ok
    for i, channel in enumerate(('alipay', 'stripe')):
        paid = False
        offline = False

        trade = '1234567890' if channel == 'alipay' else 'pi_Offline'

        def query(item):
            if offline:
                raise gateway.GatewayError('payment_gateway_unavailable')
            return gateway.PaymentResult(
                item['id'],
                item['channel'],
                'test',
                item['provider_order_id'],
                trade if paid else '',
                item['amount_minor'],
                item['currency'],
                'paid' if paid else ('processing' if channel == 'stripe' else 'pending'),
            )

        monkeypatch.setattr(gateway, 'query_payment', query)
        buyer = login(browser, url, CASES[i + 1][0])
        create(buyer, 'research', '自动支付本地验证 ' + channel.title())
        method(buyer, channel, 'pro')
        btn(buyer, '继续支付').click()
        expect(btn(buyer, '查询支付结果')).to_be_visible(timeout=15000)
        expect(btn(buyer, '我已付款')).to_have_count(0)
        num = parse_qs(urlsplit(buyer.url).fragment)['id'][0]
        redirect = (url + '/api/v1/billing/return/alipay/' + num + '?trade_no=123456&sign=local'
                    if channel == 'alipay' else url + '/?billing_order=' + num + '&success=1')
        if channel == 'alipay':
            offline = True
            buyer.goto(redirect)
            expect(btn(buyer, '查询支付结果')).to_be_enabled(timeout=15000)
            held = buyer.request.get(url + '/api/v1/billing/orders/' + num).json()
            assert held['verification_pending'] and not held['can_pay']
            expect(btn(buyer, '尚未付款，取消订单')).to_have_count(0)
            expect(buyer.locator('.billing-pay-link,.billing-qr')).to_have_count(0)
            assert urlsplit(buyer.url).query == ''
            capture(buyer, 'automatic-query-unavailable')
            offline = False
        buyer.goto(redirect)
        expect(btn(buyer, '查询支付结果')).to_be_enabled(timeout=15000)
        assert urlsplit(buyer.url).query == ''
        waiting = buyer.request.get(url + '/api/v1/billing/orders/' + num).json()
        assert waiting['project_id'] is None
        if channel == 'stripe':
            assert waiting['payment_status'] == 'processing' and not waiting['can_pay']
            expect(buyer.get_by_text('付款已提交，正在等待支付平台确认。请勿重复付款。')).to_be_visible()
            expect(btn(buyer, '尚未付款，取消订单')).to_have_count(0)
            expect(btn(buyer, '重新选择支付方式')).to_have_count(0)
        capture(buyer, 'automatic-return-' + channel)
        paid = True
        buyer.goto(redirect)
        expect(buyer.locator('.billing-balance')).to_contain_text('100%', timeout=15000)
        final = buyer.request.get(url + '/api/v1/billing/orders/' + num).json()
        assert project_id(buyer.url) == final['project_id'] and final['payment_status'] == 'verified'
        print('local automatic return OK', channel)
        if channel == 'stripe':
            # A second order with the first receipt must stop for review. Resolve
            # only by querying the original session after the channel corrects it.
            buyer_orders = url + '/api/v1/billing/orders'
            topup = buyer.request.post(
                buyer_orders,
                headers={**headers(buyer, url), 'Idempotency-Key': 'conflict-review'},
                data={'project_id': final['project_id'], 'product': 'topup', 'channel': channel},
            ).json()['id']
            held = buyer.request.post(
                f'{buyer_orders}/{topup}/query', data={}, headers=headers(buyer, url)
            ).json()
            assert held['payment_status'] == 'processing' and not held['can_pay']
            assert 'reason' not in held and held['grant_status'] == 'waiting'
            admin.locator('.admin-billing input[name=q]').fill(trade)
            admin.locator('.admin-billing select[name=payment_status]').select_option('processing')
            btn(admin, '筛选订单').click()
            expect(admin.get_by_text('交易号冲突，须人工核查', exact=True)).to_be_visible(timeout=15000)
            btn(admin, '核对订单 ' + topup).click()
            expect(btn(admin, '主动查单')).to_be_visible()
            expect(btn(admin, '核实到账')).to_have_count(0)
            expect(admin.get_by_text('同一渠道交易号关联了两笔订单', exact=False).first).to_be_visible()
            expect(admin.locator('body')).not_to_contain_text('payment_transaction_conflict')
            transaction = admin.locator('.admin-billing-inset .admin-audit-transaction').filter(has_text=trade)
            expect(transaction.locator('code')).to_have_text(trade)
            expect(transaction.get_by_role('button', name='复制渠道交易号', exact=True)).to_be_enabled()
            capture(admin, 'admin-conflict')
            admin.set_viewport_size({'width': 390, 'height': 844})
            capture(admin, 'mobile-admin-conflict')
            trade = 'pi_OfflineResolution'
            with admin.expect_response(lambda r: r.url.endswith(f'/orders/{topup}/query')) as checked:
                btn(admin, '主动查单').click()
            assert checked.value.json()['payment_status'] == 'verified'
            settled = buyer.request.get(f'{buyer_orders}/{topup}').json()
            assert settled['grant_status'] == 'granted' and settled['project_id'] == final['project_id']
        buyer.context.close()


def test_manual_stripe_qr_upload_and_mobile_checkout(local_site):
    """Reuse images at different prices, reload and check each customer's actual checkout."""
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel='msedge', headless=True, args=['--disable-background-networking']
        )
        try:
            admin = login(browser, local_site, 'admin')
            btn(admin, '付费管理').click()
            btn(admin, '套餐与收款设置').click()
            settings = admin.locator('.admin-billing-products')
            expect(settings.locator('input[type=file]')).to_have_count(6)
            expect(settings.locator('input[type=url]')).to_have_count(0)
            stripe = gateway.qr_data_url('https://example.invalid/offline-stripe')
            alipay = gateway.qr_data_url('https://example.invalid/offline-alipay')
            for plan in ('Basic', 'Pro', '追加额度'):
                for label, image in [('Stripe 收款图片', stripe), ('支付宝收款图片', alipay)]:
                    admin.get_by_label(f'{plan} {label}', exact=True).set_input_files({
                        'name': 'qr.png', 'mimeType': 'image/png', 'buffer': base64.b64decode(image.split(',')[1]),
                    })
                    expect(admin.get_by_alt_text(f'{plan} {label}预览')).to_have_attribute('src', image)
            with admin.expect_response(lambda r: r.request.method == 'PUT' and r.url.endswith('/billing/settings')) as saved:
                btn(admin, '保存收款设置').click()
            assert saved.value.ok
            assert 'payment_link' not in saved.value.request.post_data_json['products'][0]
            admin.reload()
            btn(admin, '付费管理').click()
            btn(admin, '套餐与收款设置').click()
            for plan in ('Basic', 'Pro', '追加额度'):
                expect(admin.get_by_alt_text(f'{plan} Stripe 收款图片预览')).to_have_attribute('src', stripe)
                expect(admin.get_by_alt_text(f'{plan} 支付宝收款图片预览')).to_have_attribute('src', alipay)
            capture(admin, 'admin-dual-qr')
            buyer = login(browser, local_site, 'buyer1', 390)
            create(buyer, 'research', '双渠道固定码验收')
            method(buyer, 'stripe', 'pro')
            btn(buyer, '继续支付').click()
            expect(buyer.get_by_alt_text('Stripe 付款二维码')).to_have_attribute('src', stripe)
            expect(buyer.locator('.billing-pay-link')).to_have_count(0)
            capture(buyer, 'mobile-stripe-qr')
            buyer.reload()
            expect(buyer.get_by_alt_text('Stripe 付款二维码')).to_have_attribute('src', stripe)
            declare(buyer)
            other = login(browser, local_site, 'buyer2')
            create(other, 'research', '支付宝固定码验收')
            method(other, 'alipay', 'pro')
            btn(other, '继续支付').click()
            expect(other.get_by_alt_text('支付宝付款二维码')).to_have_attribute('src', alipay)
            expect(other.locator('.billing-pay-link')).to_have_count(0)
            declare(other)
        finally:
            browser.close()


def test_browser_billing(local_site, monkeypatch):
    url = local_site
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel='msedge', headless=True, args=['--disable-background-networking']
        )
        print('Edge', browser.version)
        try:
            orders = [purchase(browser, url, *case) for case in CASES]
            admin = login(browser, url, 'admin')
            customer = login(browser, url, 'buyer1', 390)
            btn(admin, '付费管理').click()
            expect(btn(admin, '筛选订单')).to_be_visible(timeout=15000)
            freeze_cycle(admin, customer, orders[0], url)
            admin_tabs(admin)
            customer.context.close()
            customer = login(browser, url, 'buyer1')
            download_at_zero(browser, url, admin, customer, orders[0])
            customer.context.close()
            automatic_return(browser, url, admin, monkeypatch)
        finally:
            browser.close()


def sidebar_frames(page, name, count=8):
    frames = page.evaluate(
        """async count => {
      const visible = selector => [...document.querySelectorAll(selector)].find(el => el.getClientRects().length);
      const rect = el => el?.getBoundingClientRect();
      const active = el => el?.getAnimations().map(anim => anim.transitionProperty || anim.animationName);
      const result = [];
      for (let i=0; i<count; i++) {
        const sidebar = visible('.workbench-shell > .workspace-sidebar');
        const main = visible('.workbench-shell > main.workbench-content');
        const section = visible('.admin-billing') || visible('.billing-page') || visible('.customer-workspace')
                      || visible('.project-workspace') || main;
        const top = visible('.auth-topbar');
        result.push({width:innerWidth, scroll:scrollX, sidebar:rect(sidebar)?.right||0,
          left:rect(section)?.left, content:rect(main)?.left,
          margin:main && getComputedStyle(main).marginInlineStart,
          top:rect(top)?.left, anim:active(main), bar:active(top)});
        await new Promise(requestAnimationFrame);
      }
      return result;
    }""",
        count,
    )
    if count > 2:
        print('layout', name, frames[0], frames[-1], 'lefts', [round(row.get('left', -1)) for row in frames])
    return frames


def test_billing_desktop_sidebar(local_site):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel='msedge', headless=True, args=['--disable-background-networking']
        )
        try:
            page = login(browser, local_site, 'admin')
            btn(page, '付费管理').click()
            expect(btn(page, '筛选订单')).to_be_visible(timeout=15000)
            groups = [sidebar_frames(page, 'initial')]
            page.wait_for_timeout(500)
            groups.append(sidebar_frames(page, 'settled'))
            for old, new in [(390, 1366), (1023, 1024)]:
                page.set_viewport_size({'width': old, 'height': 844})
                page.wait_for_timeout(320)
                page.set_viewport_size({'width': new, 'height': 900})
                groups.append(sidebar_frames(page, f'{old}-{new}', 17))
                for expanded in ('false', 'true'):
                    switch = page.locator('.sidebar-toggle:visible').first
                    switch.click()
                    expect(switch).to_have_attribute('aria-expanded', expanded)
                    groups.append(sidebar_frames(page, f'{new}-{expanded}', 17))
            for group in groups:
                for frame in group:
                    assert frame['scroll'] == 0 and frame['left'] >= frame['sidebar'] - 1, frame
                    assert abs(frame['sidebar'] - frame['content']) <= 1, frame
                    assert abs(frame['sidebar'] - frame['top']) <= 1, frame
        finally:
            browser.close()


def test_admin_concurrent_windows_and_anonymous_archive(local_site):
    """Two administrators edit the same settings and then the same receipt."""
    from tests.helpers.billing import ANALYSIS, P, B, A

    url = local_site
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel='msedge', headless=True, args=['--disable-background-networking']
        )
        try:
            buyer = login(browser, url, 'buyer1')
            identity = buyer.request.get(url + '/api/v1/auth/me').json()['user']['id']
            write = headers(buyer, url)
            draft = buyer.request.post(url + P, data=ANALYSIS,
                                       headers={**write, 'Idempotency-Key': 'window-draft'})
            assert draft.status == 202
            order = buyer.request.post(url + B + '/orders', headers={**write, 'Idempotency-Key': 'window-order'},
                                       data=dict(product='basic', channel='alipay', draft_id=draft.json()['draft_id']))
            assert order.ok
            number = order.json()['id']
            receipt = buyer.request.post(f'{url}{B}/orders/{number}/declare', headers=write, data={})
            assert receipt.ok and receipt.json()['payment_status'] == 'pending'
            extra = buyer.request.post(
                url + B + '/orders', headers={**write, 'Idempotency-Key': 'window-extra'},
                data=dict(product='topup', channel='alipay', project_id=receipt.json()['project_id']),
            )
            assert extra.ok
            extra_path = '/orders/' + extra.json()['id']
            assert buyer.request.post(url + B + extra_path + '/declare', headers=write, data={}).ok
            buyer.context.close()

            create_billing_user('reviewer', 'admin')
            first = login(browser, url, 'admin')
            second = login(browser, url, 'reviewer', 390)
            applied = first.request.post(
                url + A + extra_path + '/verify', headers=headers(first, url),
                data=dict(expected_payment_status='pending', expected_transaction_id=None,
                          transaction_id='LOCAL-CLAIMED'),
            )
            assert applied.ok and applied.json()['payment_status'] == 'verified'
            price_label = 'Basic 项目额度（美元）'
            for page, value in [(first, '9'), (second, '11')]:
                if page == second:
                    btn(page, '导航').click()
                btn(page, '付费管理').click()
                btn(page, '套餐与收款设置').click()
                field = page.get_by_label(price_label, exact=True)
                expect(field).to_have_value('8')
                field.fill(value)
            with first.expect_response(lambda r: r.request.method == 'PUT' and r.url.endswith('/billing/settings')) as put:
                btn(first, '保存收款设置').click()
            assert put.value.ok
            with second.expect_response(lambda r: r.request.method == 'PUT' and r.url.endswith('/billing/settings')) as stale:
                btn(second, '保存收款设置').click()
            assert stale.value.status == 409
            expect(btn(second, '放弃修改并重新加载')).to_be_visible()
            expect(btn(second, '保存收款设置')).to_be_disabled()
            expect(second.get_by_label(price_label, exact=True)).to_have_value('11')
            capture(second, 'admin-stale-settings')
            btn(second, '放弃修改并重新加载').click()
            expect(second.get_by_label(price_label, exact=True)).to_have_value('9')

            for page, reference in [(first, 'LOCAL-NEW'), (second, 'LOCAL-OLD')]:
                btn(page, '订单与核销').click()
                btn(page, '核对订单 ' + number).click()
                page.get_by_label('渠道交易号', exact=True).fill(reference)
            with first.expect_response(lambda r: r.url.endswith('/reference')) as edit:
                btn(first, '补记交易号').click()
            assert edit.value.ok
            with second.expect_response(lambda r: r.url.endswith('/verify')) as conflict:
                btn(second, '核实到账').click()
            assert conflict.value.status == 409
            expect(btn(second, '重新加载订单')).to_be_visible()
            expect(second.locator('.admin-billing-inset')).to_contain_text('交易号或收款状态已更新')
            expect(btn(second, '核实到账')).to_be_disabled()
            capture(second, 'admin-stale-receipt')
            btn(second, '重新加载订单').click()
            reference = second.get_by_label('渠道交易号', exact=True)
            expect(reference).to_have_value('LOCAL-NEW')
            reference.fill('LOCAL-CLAIMED')
            with second.expect_response(lambda r: r.url.endswith('/verify')) as duplicate:
                btn(second, '核实到账').click()
            assert duplicate.value.status == 409
            expect(second.locator('.admin-billing-inset')).to_contain_text('该交易号已核销其他订单')
            expect(btn(second, '重新加载订单')).to_have_count(0)
            expect(reference).to_be_editable()
            capture(second, 'admin-used-transaction')
            reference.fill('LOCAL-NEW')
            with second.expect_response(lambda r: r.url.endswith('/verify')) as verified:
                btn(second, '核实到账').click()
            checked = verified.value.json()
            assert verified.value.ok and checked['transaction_id'] == 'LOCAL-NEW'
            assert checked['grant_micro_usd'] == 8_000_000 and checked['payment_status'] == 'verified'
            assert checked['archived'] is False

            # The only deleted identity is the synthetic buyer in this fixture's fresh test schema.
            erased = first.request.delete(url + '/api/v1/admin/users/' + identity,
                                          headers=headers(first, url), data={'expected_revision': 1})
            assert erased.ok
            record = first.request.get(url + A + '/orders', params={'q': number}).json()['items'][0]
            assert record['archived'] and not record['username']
            first.goto(url + '/#admin=billing')
            first.reload()
            btn(first, '订单与核销').click()
            btn(first, '查看归档订单 ' + number).click()
            panel = first.locator('.admin-billing-inset')
            expect(panel).to_contain_text('账号已删除，订单及操作记录仅供查阅。')
            expect(panel).to_contain_text('LOCAL-NEW')
            expect(panel.locator('input')).to_have_count(0)
            expect(btn(first, '核实到账')).to_have_count(0)
            capture(first, 'admin-archive')
        finally:
            browser.close()


def admin_consistency(admin, buyer, url, pid):
    """Verify that a stale form cannot undo a newer decision and that text is not in the URL."""
    from tests.helpers.billing import A, B, P, ANALYSIS

    btn(admin, '付费管理').click()
    btn(admin, '用户与项目').click()

    def search(resource, field, button, query):
        admin.locator(f'.admin-billing input[name={field}]').fill(query)
        with admin.expect_response(lambda r: urlsplit(r.url).path == f'{A}/{resource}/search') as result:
            btn(admin, button).click()
        response = result.value
        assert response.ok and response.request.method == 'POST'
        assert response.request.post_data_json == {'q': query}
        assert 'q' not in parse_qs(urlsplit(response.url).query)
        assert response.json()['total'] == 1

    email = 'buyer1@billing.example'
    search('users', 'user', '查询用户', email)
    btn(admin, '管理用户 ' + email).click()
    search('projects', 'project', '查询项目', '付款补报')
    btn(admin, '管理项目 付款补报与订单恢复').click()
    reason = admin.get_by_label('项目操作原因', exact=True)
    reason.fill('第二个页面正在核对')
    # Another open page commits the decision first. The visible form must not invert it.
    path = f'{url}{A}/projects/{pid}'
    frozen = admin.request.post(path + '/freeze', headers=headers(admin, url),
                                  data={'expected_frozen': False, 'reason': '合成样本核对'})
    assert frozen.ok
    with admin.expect_response(lambda r: r.url == path + '/freeze') as stale:
        btn(admin, '冻结项目').click()
    assert stale.value.status == 409 and stale.value.request.post_data_json['expected_frozen'] is False
    expect(btn(admin, '冻结项目')).to_be_disabled()
    expect(btn(admin, '解冻项目')).to_have_count(0)
    expect(reason).to_have_value('第二个页面正在核对')
    capture(admin, 'admin-stale-freeze')
    btn(admin, '放弃修改并重新加载').click()
    expect(btn(admin, '解冻项目')).to_be_disabled()
    expect(reason).to_have_value('')

    # The existing paid project keeps its original balance throughout the account change.
    account = buyer.request.get(url + '/api/v1/auth/me').json()['user']['id']
    paid = buyer.request.get(f'{url}{B}/projects/{pid}').json()
    assert paid['frozen'] and paid['kind'] == 'paid'

    def eligibility(label, enabled):
        admin.get_by_label('免付费变更原因', exact=True).fill('隔离账号资格复核')
        with admin.expect_response(lambda r: r.url == f'{url}{A}/users/{account}' and r.request.method == 'PUT') as result:
            btn(admin, label).click()
        assert result.value.ok and result.value.request.post_data_json['expected_exempt'] is not enabled
        return buyer.request.post(
            url + P, data=ANALYSIS | {'name': '资格切换后建项 ' + str(enabled)},
            headers=headers(buyer, url) | {'Idempotency-Key': 'eligibility-' + str(enabled)},
        )

    free = eligibility('启用免付费', True)
    assert free.status == 201
    expect(btn(admin, '取消免付费')).to_be_visible()
    capture(admin, 'admin-exempt')
    next_order = eligibility('取消免付费', False)
    assert next_order.status == 202 and next_order.json()['draft_id']
    assert buyer.request.get(f"{url}{B}/projects/{free.json()['id']}").json()['kind'] == 'exempt'
    assert buyer.request.get(f'{url}{B}/projects/{pid}').json() == paid


def test_manual_claim_in_another_window_withdraws_new_order_and_freeze_is_visible(local_site):
    from tests.helpers.billing import ANALYSIS, P, B, A

    url = local_site
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel='msedge', headless=True, args=['--disable-background-networking']
        )
        try:
            admin = login(browser, url, 'admin')
            buyer = login(browser, url, 'buyer1', 390)
            write, staff = headers(buyer, url), headers(admin, url)
            draft = buyer.request.post(
                url + P, data=ANALYSIS | {'name': '付款补报与订单恢复'},
                headers=write | {'Idempotency-Key': 'switch-draft'},
            )
            assert draft.status == 202
            did = draft.json()['draft_id']

            def order(key, product, channel, **target):
                result = buyer.request.post(
                    url + B + '/orders', headers=write | {'Idempotency-Key': key},
                    data=dict(product=product, channel=channel, **target),
                )
                assert result.ok
                return result.json()['id']

            def request(identifier, action):
                result = buyer.request.post(f'{url}{B}/orders/{identifier}/{action}', headers=write, data={})
                assert result.ok
                return result.json()

            original = order('first', 'basic', 'stripe', draft_id=did)
            assert request(original, 'cancel')['payment_status'] == 'cancelled'
            current = order('second', 'pro', 'alipay', draft_id=did)
            buyer.goto(f'{url}/#billing=order&id={current}')
            expect(buyer.locator('.billing-placeholder')).to_be_visible()
            expect(btn(buyer, '我已付款')).to_be_enabled()
            # Use the same login outside this page. The open checkout receives no navigation or reload.
            with buyer.expect_response(
                lambda r: urlsplit(r.url).path.endswith('/orders/' + current)
                and parse_qs(urlsplit(r.url).query).get('summary') == ['true'],
                timeout=25000,
            ) as closed:
                assert request(original, 'declare')['payment_status'] == 'review'
            assert closed.value.ok and not closed.value.json()['can_pay']
            expect(buyer.locator('.billing-placeholder,.billing-qr,.billing-pay-link')).to_have_count(0)
            expect(btn(buyer, '我已付款')).to_have_count(0)
            expect(btn(buyer, '已经付款，提交核查')).to_be_enabled()
            capture(buyer, 'manual-replaced')

            btn(buyer, '返回原草稿').click()
            expect(buyer.locator('.billing-reference strong')).to_have_text(original)
            expect(buyer.locator('body')).to_contain_text('已提交人工核查')
            expect(btn(buyer, '我已付款')).to_have_count(0)
            resolved = admin.request.post(
                f'{url}{A}/orders/{original}/verify', headers=staff,
                data=dict(expected_payment_status='review', expected_transaction_id=None,
                          transaction_id='LOCAL-RECOVER-ONLY'),
            )
            assert resolved.ok
            pid = resolved.json()['project_id']
            extra = order('third', 'topup', 'stripe', project_id=pid)
            assert request(extra, 'declare')['payment_status'] == 'pending'
            admin_consistency(admin, buyer, url, pid)
            buyer.goto(f'{url}/#billing=order&id={extra}')
            buyer.reload()
            expect(buyer.locator('.billing-reference strong')).to_have_text(extra)
            expect(buyer.locator('body')).to_contain_text('项目已冻结')
            expect(buyer.locator('body')).not_to_contain_text('项目已可使用')
            expect(btn(buyer, '只读查看项目')).to_be_enabled()
            capture(buyer, 'customer-admin-hold')
            admin.get_by_label('项目操作原因', exact=True).fill('合成样本核实完毕')
            with admin.expect_response(lambda r: r.url.endswith('/unfreeze')) as thaw:
                btn(admin, '解冻项目').click()
            assert thaw.value.ok and thaw.value.request.post_data_json['expected_frozen'] is True
            buyer.reload()
            expect(buyer.locator('body')).to_contain_text('项目已可使用')
            assert len(admin.request.get(f'{url}{A}/projects/{pid}/ledger').json()['items']) == 2
        finally:
            browser.close()


def test_admin_price_change_and_receipt_correction_preserve_original_cost_basis(local_site, postgres_schema):
    """Real admin forms over one synthetic provider receipt, with a paid customer as the owner."""
    from app.domain.model_usage.service import ModelUsageService
    from tests.helpers.billing import A, ANALYSIS, B, P
    from tests.integration.test_billing_usage import _balance, _spend_new_task

    url = local_site
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel='msedge', headless=True, args=['--disable-background-networking']
        )
        try:
            buyer = login(browser, url, 'buyer1', 390)
            uid = buyer.request.get(url + '/api/v1/auth/me').json()['user']['id']
            write = headers(buyer, url)
            title = '费用核对与历史定价'
            draft = buyer.request.post(
                url + P, data=ANALYSIS | {'name': title}, headers=write | {'Idempotency-Key': 'cost-draft'},
            )
            assert draft.status == 202
            order = buyer.request.post(
                url + B + '/orders', headers=write | {'Idempotency-Key': 'cost-order'},
                data=dict(product='basic', channel='stripe', draft_id=draft.json()['draft_id']),
            )
            assert order.ok
            receipt = buyer.request.post(
                f"{url}{B}/orders/{order.json()['id']}/declare", headers=write, data={},
            )
            assert receipt.ok and receipt.json()['payment_status'] == 'pending'
            pid = receipt.json()['project_id']
            context = (ModelUsageService(uid, postgres_schema), uid, pid, None)
            admin = login(browser, url, 'admin')
            btn(admin, '付费管理').click()
            btn(admin, '套餐与收款设置').click()

            def set_price(amount):
                for field, value in (
                    ('模型名称', 'test-model'), ('输入单价', amount), ('缓存输入单价', '100000'),
                    ('输出单价', '5000000'), ('缓存写入单价', '1200000'), ('工具单价', '1500'),
                ):
                    admin.get_by_label(field, exact=True).fill(value)
                with admin.expect_response(
                    lambda r: r.request.method == 'POST' and r.url == url + A + '/prices'
                ) as saved:
                    btn(admin, '保存新版单价').click()
                assert saved.value.ok and saved.value.json()['tool_micro_usd'] == 1500
                version = saved.value.json()['version']
                expect(admin.get_by_text('test-model', exact=True)).to_be_visible()
                expect(admin.get_by_text(version)).to_have_count(0)
                return version

            original = set_price('2000000')
            call = _spend_new_task(context, 'admin-ui', 100)
            assert _balance(pid) == 7_999_800
            revised = set_price('3000000')
            assert original != revised
            admin.get_by_text('test-model', exact=True).click()
            expect(admin.get_by_text('3000000', exact=True)).to_be_visible()
            capture(admin, 'admin-rates')
            btn(admin, '用户与项目').click()
            btn(admin, '管理项目 ' + title).click()
            admin.get_by_label('项目操作原因', exact=True).fill('合成样本额度核对')
            admin.get_by_label('调整额度（美元）', exact=True).fill('-7.999550')
            with admin.expect_response(lambda r: r.url.endswith('/adjust')) as adjusted:
                btn(admin, '调整项目额度').click()
            assert adjusted.value.ok and adjusted.value.request.post_data_json['delta_micro_usd'] == -7_999_550
            expect(admin.get_by_text('项目操作已保存。', exact=True)).to_be_visible()
            assert _balance(pid) == 250
            expect(admin.get_by_text('合成样本额度核对', exact=True).first).to_be_visible()
            usage_path = f'{url}{A}/usage'
            assert buyer.request.get(usage_path).status == 403

            def reconcile(amount, revision, balance, percent, charged, platform):
                btn(admin, '核对费用').click()
                reference = 'synthetic-receipt-' + str(revision)
                admin.get_by_label('实际费用（美元）', exact=True).fill(amount)
                admin.get_by_label('凭证引用', exact=True).fill(reference)
                admin.get_by_label('凭证 SHA-256', exact=True).fill(hashlib.sha256(reference.encode()).hexdigest())
                with admin.expect_response(lambda r: r.url.endswith('/reconcile')) as saved:
                    btn(admin, '保存实际费用').click()
                response = saved.value
                payload = response.request.post_data_json
                assert response.ok and payload['expected_revision'] == revision
                assert response.json()['revision'] == revision + 1
                replay = admin.request.post(response.url, data=payload, headers=headers(admin, url))
                assert replay.ok and replay.json() == response.json()
                assert _balance(pid) == balance
                public = buyer.request.get(f'{url}{B}/projects/{pid}').json()
                assert public['remaining_percent'] == percent and 'micro_usd' not in str(public)
                record = admin.request.get(usage_path, params={'project_id': pid}).json()['items'][0]
                assert record['price_snapshot']['version'] == original
                assert record['estimated_cost_micro_usd'] == 200
                assert (record['charged_micro_usd'], record['platform_micro_usd']) == (charged, platform)
                expect(admin.get_by_text('USD ' + amount, exact=True).first).to_be_visible()
                expect(btn(admin, '保存实际费用')).to_have_count(0)

            admin.set_viewport_size({'width': 390, 'height': 844})
            reconcile('0.000500', 0, 0, 0, 450, 50)
            capture(admin, 'admin-cost-overrun')
            admin.set_viewport_size({'width': 1366, 'height': 900})
            reconcile('0.000300', 1, 150, 33, 300, 0)
            admin.get_by_text('调用和定价依据', exact=True).click()
            expect(admin.get_by_text('2000000', exact=True)).to_be_visible()
            expect(admin.get_by_text(original)).to_have_count(0)
            capture(admin, 'admin-cost-corrected')
            # A new task takes the new price and can spend only the remaining 150 microdollars.
            another = _spend_new_task(context, 'admin-ui-new-rate', 100)
            records = admin.request.get(usage_path, params={'project_id': pid}).json()['items']
            new = next(r for r in records if r['call_id'] == another['id'])
            assert new['price_snapshot']['version'] == revised and new['estimated_cost_micro_usd'] == 300
            assert (new['charged_micro_usd'], new['platform_micro_usd'], _balance(pid)) == (150, 150, 0)
            assert len(admin.request.get(f'{url}{A}/projects/{pid}/ledger').json()['items']) == 2
        finally:
            browser.close()
