"""M2 real Electron UI, isolated profile and synthetic SQLite data; no user install changes."""
import os,sys,json,time,tempfile,subprocess,sqlite3
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
exe=Path(sys.argv[1]).resolve()
out=Path('evidence/m2');out.mkdir(parents=True,exist_ok=True)
profile=Path(tempfile.mkdtemp(prefix='dayglance-m2-ui-'))
env=dict(os.environ);env.pop('ELECTRON_RUN_AS_NODE',None)
results=[]
def launch(pw):
    port=profile/'DevToolsActivePort';port.unlink(missing_ok=True)
    proc=subprocess.Popen([str(exe),'--user-data-dir='+str(profile),'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1'],env=env)
    for _ in range(120):
        if proc.poll() is not None: raise RuntimeError('early exit '+str(proc.returncode))
        if port.exists():break
        time.sleep(.25)
    browser=pw.chromium.connect_over_cdp('http://127.0.0.1:'+port.read_text().splitlines()[0])
    page=browser.contexts[0].pages[0];page.set_default_timeout(10000)
    expect(page.get_by_role('button',name='新建待办',exact=True)).to_be_visible()
    return proc,browser,page
def click(p,name):p.get_by_role('button',name=name,exact=True).click()
def close(p):click(p,'关闭')
with sync_playwright() as pw:
    proc,browser,p=launch(pw)
    try:
        browser.contexts[0].set_offline(True)
        click(p,'新建待办')
        p.get_by_label('标题',exact=True).fill('M2 合成长期待办')
        p.get_by_label('描述',exact=True).fill('断网创建，保存描述')
        p.get_by_label('开始日期',exact=True).fill('2026-01-01')
        p.get_by_label('重要性').select_option('not_important')
        p.get_by_label('来源文字').fill('M2 合成来源，请保留原文')
        click(p,'保存到本机');expect(p.get_by_role('heading',name='M2 合成长期待办',exact=True)).to_be_visible()
        click(p,'编辑事务');p.get_by_label('标题',exact=True).fill('M2 修改后的待办')
        p.get_by_label('截止类型').select_option('date');p.get_by_label('截止日期',exact=True).fill('2026-12-01')
        click(p,'保存到本机');click(p,'标记完成');click(p,'恢复未完成');close(p)
        expect(p.get_by_text('逾期 · 2026-12-01')).to_be_visible()
        click(p,'后一天');expect(p.get_by_role('button',name='M2 修改后的待办',exact=False)).to_be_visible();click(p,'今天')
        click(p,'新建安排');p.get_by_label('标题',exact=True).fill('M2 固定安排')
        p.get_by_label('地点',exact=True).fill('合成会议室')
        click(p,'保存到本机');close(p)
        p.screenshot(path=str(out/'m2-manual.png'))
        click(p,'M2 固定安排') if p.get_by_role('button',name='M2 固定安排',exact=True).count() else p.locator('button.event').click()
        click(p,'编辑事务');p.get_by_label('标题',exact=True).fill('M2 修改后的安排');click(p,'保存到本机')
        click(p,'取消事务');close(p)
        p.get_by_role('navigation').get_by_role('button',name='历史',exact=True).click()
        p.get_by_placeholder('标题或描述').fill('修改后的安排')
        expect(p.get_by_role('button',name='M2 修改后的安排 · 已取消',exact=False)).to_be_visible()
        p.screenshot(path=str(out/'m2-history.png'))
        p.close();proc.wait(timeout=20);assert proc.returncode==0
        results.append('实际 Electron：离线创建/编辑/完成/恢复/日期切换/事件取消/历史查询通过')
        proc,browser,p=launch(pw)
        expect(p.get_by_role('button',name='M2 修改后的待办',exact=False)).to_be_visible()
        dbpath=list(profile.rglob('dayglance.sqlite'))[0]
        db=sqlite3.connect(dbpath);records=[json.loads(x[0]) for x in db.execute('select view from records')]
        task=next(x for x in records if x['kind']=='task')
        assert task['description']=='断网创建，保存描述' and task['status']=='pending'
        assert task['sources'][0]['excerpt']=='M2 合成来源，请保留原文'
        assert next(x for x in records if x['kind']=='event')['status']=='canceled'
        assert db.execute('select count(*) from outbox').fetchone()[0]>0
        db.close()
        results.append('重启后真实 SQLite 记录、来源与待同步队列保留通过')
        p.close();proc.wait(timeout=20)
    finally:
        if proc.poll() is None:proc.terminate();proc.wait(timeout=15)
(out/'result.json').write_text(json.dumps({'executable':str(exe),'profile':str(profile),'results':results},ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(results,ensure_ascii=False))
