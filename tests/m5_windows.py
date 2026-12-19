"""M5 packaged Electron UI acceptance for course management and weekly timetable.

Runs against a packaged executable with an isolated user-data directory, so the
owner's real database is untouched. Synthetic data only.

Usage: python tests/m5_windows.py <path to win-unpacked/dayGLANCE Next.exe> <scale>
"""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path
import shutil

from playwright.sync_api import sync_playwright, expect

EXE = Path(sys.argv[1]).resolve()
OUT = Path('evidence/m5')
OUT.mkdir(parents=True, exist_ok=True)
PROFILE = Path(tempfile.mkdtemp(prefix='dayglance-m5-ui-'))
ENV = dict(os.environ)
ENV.pop('ELECTRON_RUN_AS_NODE', None)
PASSED = []
if EXE.name.lower()=='electron.exe':
    # Use normal user directory for the native runtime, as for NSIS.
    EXE=Path(shutil.copytree(EXE.parent,PROFILE.parent/(PROFILE.name+'-runtime')))/EXE.name


def launch(pw):
    port_file = PROFILE / 'DevToolsActivePort'
    port_file.unlink(missing_ok=True)
    proc = subprocess.Popen([str(EXE), *(['.'] if EXE.name.lower()=='electron.exe' else []), '--force-device-scale-factor='+sys.argv[2], '--user-data-dir=' + str(PROFILE),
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
    proc,browser,p=launch(pw)
    def click(name):p.get_by_role('button',name=name,exact=True).first.click()
    def closed():expect(p.locator('dialog')).to_have_count(0)
    def capture(name):
        p.wait_for_timeout(260)
        p.screenshot(path=str(OUT/(name+'-'+sys.argv[2]+'.png')))
    try:
        click('课程')
        click('添加课程')
        p.get_by_label('课程名称').fill('工程图学 · 示例')
        p.get_by_label('开始时间').fill('10:20')
        p.get_by_label('结束时间').fill('11:55')
        click('保存课程')
        expect(p.get_by_role('heading',name='课程详情')).to_be_visible()
        def check_caption():
            p.wait_for_timeout(250)
            assert p.evaluate("""()=>{const b=document.querySelector('.sheet-head button').getBoundingClientRect();
             return b.top>=document.querySelector('.titlebar').getBoundingClientRect().bottom && b.right<=innerWidth &&
             !!document.elementFromPoint(b.left+10,b.top+10).closest('button')}""")
        check_caption()
        capture('windows-course')
        p.locator('dialog h2').last.click()
        expect(p.locator('dialog')).to_be_visible()
        p.mouse.click(20,170)
        closed()
        click('课程')
        expect(p.locator('tbody tr').nth(0).locator('.course-card')).to_have_count(0)
        expect(p.locator('tbody tr').nth(1).locator('.course-card')).to_have_count(1)
        for day,name,start,end in [('2','物理实验','08:25','10:00'),('2','大学英语','10:20','11:55'),('3','程序设计','14:30','16:05'),('4','应用数学','16:25','18:00'),('6','写作训练','10:20','11:55')]:
            click('添加课程')
            p.get_by_label('课程名称').fill(name)
            p.locator('dialog select').first.select_option(day)
            p.get_by_label('开始时间').fill(start)
            p.get_by_label('结束时间').fill(end)
            click('保存课程')
            click('关闭')
            closed()
        assert p.locator('tbody tr').nth(1).locator('.course-card').evaluate_all(
          'cards=>cards.length===3 && new Set(cards.map(b=>b.getBoundingClientRect().top)).size===1')
        capture('windows-aligned')
        p.locator('.course-card').filter(has_text='工程图学').first.click()
        click('编辑课程')
        p.get_by_label('课程名称').fill('保留编辑')
        p.once('dialog',lambda d:d.dismiss())
        p.keyboard.press('Escape')
        assert p.get_by_label('课程名称').input_value()=='保留编辑'
        p.once('dialog',lambda d:d.accept())
        p.mouse.click(20,175)
        closed()
        log('course blank weeks, inside click, escape and backdrop edit protection')
        click('设置')
        p.get_by_label('主题',exact=True).select_option('dark')
        click('今日')
        click('新建待办')
        p.get_by_label('标题',exact=True).fill('准备课堂资料')
        click('保存到本机')
        check_caption()
        capture('windows-task-dark')
        p.keyboard.press('Escape')
        closed()
        import ctypes
        from ctypes import wintypes
        user=ctypes.windll.user32
        user.SetThreadDpiAwarenessContext(-4)
        windows=[]
        @ctypes.WINFUNCTYPE(wintypes.BOOL,wintypes.HWND,wintypes.LPARAM)
        def collect(handle,arg):
            pid=wintypes.DWORD()
            user.GetWindowThreadProcessId(handle,ctypes.byref(pid))
            if pid.value==proc.pid and user.IsWindowVisible(handle):
                name=ctypes.create_unicode_buffer(200)
                user.GetWindowTextW(handle,name,len(name))
                frame=wintypes.RECT()
                user.GetWindowRect(handle,ctypes.byref(frame))
                windows.append((frame.right-frame.left,handle))
            return True
        user.EnumWindows(collect,0)
        hwnd=max(windows)[1]
        session=p.context.new_cdp_session(p)
        def resized():
            session.send('Emulation.clearDeviceMetricsOverride')
            p.wait_for_timeout(250)
            rect=wintypes.RECT()
            user.GetWindowRect(hwnd,ctypes.byref(rect))
            print('native size',rect.right-rect.left,rect.bottom-rect.top,'page',p.evaluate('[innerWidth,outerWidth,screen.width,devicePixelRatio]'),flush=True)
        user.ShowWindow(hwnd,3)
        p.wait_for_timeout(360)
        assert user.IsZoomed(hwnd)
        resized()
        p.locator('.todos .item').first.click()
        check_caption()
        capture('windows-max')
        click('关闭')
        closed()
        user.ShowWindow(hwnd,9)
        p.wait_for_timeout(450)
        width=round(720*float(sys.argv[2])/1.5)
        assert user.MoveWindow(hwnd,50,50,width,810,True)
        p.wait_for_timeout(420)
        resized()
        assert p.evaluate('innerWidth') < 820,p.evaluate('innerWidth')
        p.locator('.todos .item').first.click()
        check_caption()
        capture('windows-narrow')
        p.mouse.click(14,160)
        closed()
        p.emulate_media(reduced_motion='reduce')
        p.locator('.todos .item').first.click()
        assert p.locator('dialog').evaluate('d=>d.getAnimations().length')==0
        p.keyboard.press('Escape')
        closed()
        log('titlebar, themes, maximized and narrow, reduced motion')
        sample=Path('build/M5-week-1216.dgsync')
        if sample.exists():
            click('设置')
            click('同步与设备')
            if not p.locator('.transfer details').first.evaluate('(d)=>d.open'):p.locator('.transfer summary').first.click()
            p.locator('.transfer input[type=password]').first.fill('sample1216')
            p.locator('input[type=file]').set_input_files(str(sample))
            expect(p.get_by_text('第二节示例',exact=False)).to_be_visible()
            click('确认合并所选')
            expect(p.get_by_text('已合并 1 项',exact=False)).to_be_visible()
            assert any(v['title']=='M5 · 第二节示例' for v in rows())
            log('encrypted sample imported via desktop file control into SQLite')
        close_app(proc,p)
    finally:
        if proc.poll() is None:proc.terminate()
    (OUT/('windows-'+sys.argv[2]+'.json')).write_text(json.dumps(PASSED),encoding='utf-8')
