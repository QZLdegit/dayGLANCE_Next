"""M4 packaged Electron UI acceptance for course management and weekly timetable.

Runs against a packaged executable with an isolated user-data directory, so the
owner's real database is untouched. Synthetic data only.

Usage: python tests/m4_windows.py <path to win-unpacked/dayGLANCE Next.exe>
"""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

EXE = Path(sys.argv[1]).resolve()
OUT = Path('evidence/m4')
OUT.mkdir(parents=True, exist_ok=True)
PROFILE = Path(tempfile.mkdtemp(prefix='dayglance-m4-ui-'))
ENV = dict(os.environ)
ENV.pop('ELECTRON_RUN_AS_NODE', None)
PASSED = []


def launch(pw):
    port_file = PROFILE / 'DevToolsActivePort'
    port_file.unlink(missing_ok=True)
    proc = subprocess.Popen([str(EXE), '--user-data-dir=' + str(PROFILE),
                             '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'],
                            env=ENV, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(160):
        assert proc.poll() is None, '应用提前退出: ' + str(proc.returncode)
        if port_file.exists() and port_file.read_text().splitlines():
            break
        time.sleep(0.25)
    browser = pw.chromium.connect_over_cdp('http://127.0.0.1:' + port_file.read_text().splitlines()[0])
    page = browser.contexts[0].pages[0]
    page.set_default_timeout(15000)
    expect(page.get_by_role('heading', name='今日安排', exact=True)).to_be_visible()
    return proc, browser, page


def close_app(proc, page):
    page.close()
    proc.wait(timeout=25)
    assert proc.returncode == 0, '退出码 ' + str(proc.returncode)


def rows():
    db = sqlite3.connect(str(PROFILE / 'dayglance.sqlite'))
    values = [json.loads(row[0]) for row in db.execute('select view from records')]
    db.close()
    return values


def log(name):
    PASSED.append(name)
    print('PASS', name, flush=True)


with sync_playwright() as pw:
    proc, browser, page = launch(pw)
    try:
        # 1. 课程空状态与添加课程
        page.get_by_role('navigation').get_by_role('button', name='课程', exact=True).click()
        expect(page.get_by_text('周课表', exact=False)).to_be_visible()
        expect(page.get_by_text('还没有课程', exact=True)).to_be_visible()
        page.get_by_role('button', name='添加课程', exact=True).first.click()
        page.get_by_label('课程名称', exact=True).fill('高等数学A')
        page.get_by_label('星期').select_option('1')
        page.get_by_label('开始时间', exact=True).fill('08:00')
        page.get_by_label('结束时间', exact=True).fill('09:40')
        page.get_by_label('教室', exact=True).fill('教三201')
        page.get_by_label('教师（可选）', exact=True).fill('王老师')
        page.get_by_label('学期第1周周一', exact=True).fill('2026-08-31')
        page.get_by_label('上课周次', exact=True).fill('1-16')
        page.get_by_label('学期结束（可空）', exact=True).fill('2027-01-15')
        page.get_by_role('button', name='保存课程', exact=True).click()
        expect(page.get_by_role('heading', name='高等数学A', exact=True)).to_be_visible()
        expect(page.get_by_text('周一 08:00–09:40', exact=True)).to_be_visible()
        page.get_by_role('button', name='关闭', exact=True).click()
        expect(page.get_by_text('周课表', exact=False)).to_be_visible()
        log('课程添加与详情')

        # 2. 周视图：下一周显示课程，上一周/回到本周可切换
        page.get_by_role('button', name='下一周', exact=True).click()
        expect(page.get_by_role('button', name='高等数学A', exact=False).first).to_be_visible()
        page.screenshot(path=str(OUT / 'm4-week.png'))
        log('周课表显示课程')
        page.get_by_role('button', name='上一周', exact=True).click()
        page.get_by_role('button', name='回到本周', exact=True).click()

        # 3. 今日安排联动（周一 2026-12-14），固定事件与课程按时间排序
        page.get_by_role('navigation').get_by_role('button', name='今日', exact=True).click()
        for _ in range(3):
            page.get_by_role('button', name='后一天', exact=True).click()
        expect(page.get_by_role('heading', name='安排', exact=True)).to_be_visible()
        expect(page.get_by_role('button', name='高等数学A', exact=False).first).to_be_visible()
        expect(page.get_by_text('课程', exact=True).first).to_be_visible()
        page.get_by_role('button', name='新建安排', exact=True).click()
        page.get_by_label('标题', exact=True).fill('晨会')
        page.get_by_label('开始时刻', exact=True).fill('2026-12-14T10:00')
        page.get_by_label('结束时刻', exact=True).fill('2026-12-14T10:30')
        page.get_by_label('地点', exact=True).fill('会议室')
        page.get_by_role('button', name='保存到本机', exact=True).click()
        page.get_by_role('button', name='关闭', exact=True).click()
        time.sleep(0.5)
        texts = page.locator('.columns .panel.schedule .event').all_inner_texts()
        assert len(texts) == 2, texts
        assert '高等数学A' in texts[0] and '晨会' in texts[1], texts
        page.screenshot(path=str(OUT / 'm4-today.png'))
        log('今日安排课程与固定事件按时间排序')

        # 4. 从今日安排打开课程并编辑
        page.get_by_role('button', name='高等数学A', exact=False).first.click()
        page.get_by_role('button', name='编辑课程', exact=True).click()
        page.get_by_label('教室', exact=True).fill('教三305')
        page.get_by_label('结束时间', exact=True).fill('10:00')
        page.get_by_role('button', name='保存修改', exact=True).click()
        expect(page.get_by_text('教三305', exact=False).first).to_be_visible()
        page.get_by_role('button', name='关闭', exact=True).click()
        log('课程编辑')

        # 5. 重启后课程仍在，且只保存 1 条课程记录（不为每天生成记录）
        close_app(proc, page)
        courses = [r for r in rows() if r['kind'] == 'course']
        assert len(courses) == 1, rows()
        assert courses[0]['title'] == '高等数学A'
        assert courses[0]['location'] == '教三305'
        assert courses[0]['weekday'] == 1 and courses[0]['startTime'] == '08:00' and courses[0]['endTime'] == '10:00'
        proc, browser, page = launch(pw)
        page.get_by_role('navigation').get_by_role('button', name='课程', exact=True).click()
        page.get_by_role('button', name='下一周', exact=True).click()
        expect(page.get_by_role('button', name='高等数学A', exact=False).first).to_be_visible()
        page.screenshot(path=str(OUT / 'm4-restart.png'))
        log('重启持久化且不生成每日重复记录')

        # 6. 删除课程后今日安排同步消失
        page.get_by_role('button', name='高等数学A', exact=False).first.click()
        page.get_by_role('button', name='删除课程', exact=True).click()
        page.get_by_role('navigation').get_by_role('button', name='今日', exact=True).click()
        for _ in range(3):
            page.get_by_role('button', name='后一天', exact=True).click()
        expect(page.get_by_role('button', name='晨会', exact=False).first).to_be_visible()
        assert page.get_by_role('button', name='高等数学A', exact=False).count() == 0
        close_app(proc, page)
        courses = [r for r in rows() if r['kind'] == 'course']
        assert len(courses) == 1 and courses[0]['deleted'] is True, courses
        log('课程删除')
    finally:
        try:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=15)
        except Exception:
            pass

(OUT / 'result.json').write_text(json.dumps({
    'executable': str(EXE),
    'profile': str(PROFILE),
    'passed': PASSED,
    'records': rows(),
}, ensure_ascii=False, indent=2), encoding='utf-8')
print('M4 COURSE UI PASS', len(PASSED), 'stages')
