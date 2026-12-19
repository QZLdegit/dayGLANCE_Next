"""M1 acceptance test for the installed Windows client.

Run with Python + Playwright:
  python tests/windows_ui.py "<installed dayGLANCE Next.exe>" --evidence evidence/m1

Covers, against the *installed* build and an isolated user profile:
- first launch, offline local save, quit/restart persistence, queue persistence
- navigation, light/dark/system theme, narrow-window layout, Escape closing a sheet
- local test service pairing, failed sync when the service is down, recovery
- a real conflict with a second formal client (tests/peer.mjs uses the shared
  Store/Synchronizer modules), the UI lock on the first choice, persistence of
  the locked choice across restart, one-shot resolution and both-ends convergence
- source excerpt retention after sync
- 390px phone-layout simulation (clearly not an Android runtime test)

Notes for restricted agent environments (e.g. DSH on Windows): child processes
may run at Low integrity with ELECTRON_RUN_AS_NODE inherited. The scratch
directory therefore falls back to %TEMP%\\Low, only --dsh-low-integrity starts the app with
--no-sandbox/--disable-gpu (test-harness flags only) and ELECTRON_RUN_AS_NODE is
removed from its environment. On an ordinary desktop the same script passes
without those flags.
"""
import argparse
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
PARSER = argparse.ArgumentParser()
PARSER.add_argument("executable", type=Path)
PARSER.add_argument("--evidence", type=Path, required=True)
PARSER.add_argument("--dsh-low-integrity", action="store_true", help="仅复现 DSH 低完整性历史测试")
PARSER.add_argument("--scratch", type=Path, help="可写临时目录；受限环境可指定 %TEMP%\\Low 下的目录")
ARGS = PARSER.parse_args()
EXE = ARGS.executable.resolve(strict=True)
ARGS.evidence.mkdir(parents=True, exist_ok=True)
D16 = "2026-12-16"
D17 = "2026-12-17"
D18 = "2026-12-18"
URL = "http://127.0.0.1:47286"


def log(message):
    print(message, flush=True)


def scratch_root():
    candidates = [ARGS.scratch, Path(tempfile.gettempdir()), Path(tempfile.gettempdir()) / "Low"]
    for candidate in candidates:
        if candidate is None:
            continue
        try:
            candidate.mkdir(parents=True, exist_ok=True)
            probe = candidate / ".dayglance-write-probe"
            probe.write_text("ok")
            probe.unlink()
            return candidate
        except OSError:
            continue
    raise RuntimeError("没有可写临时目录")


def launch(pw, profile):
    port_file = profile / "DevToolsActivePort"
    port_file.unlink(missing_ok=True)
    env = dict(os.environ)
    # 受限环境会向子进程注入 ELECTRON_RUN_AS_NODE，导致 Electron 按 Node 运行。
    env.pop("ELECTRON_RUN_AS_NODE", None)
    flags = ["--no-sandbox", "--disable-gpu"] if ARGS.dsh_low_integrity else []
    proc = subprocess.Popen([str(EXE), *flags,
                             "--user-data-dir=" + str(profile), "--remote-debugging-port=0",
                             "--remote-debugging-address=127.0.0.1"], cwd=EXE.parent, env=env)
    try:
        for _ in range(120):
            if proc.poll() is not None:
                raise RuntimeError("应用提前退出 " + str(proc.returncode))
            if port_file.exists() and port_file.read_text().splitlines():
                break
            time.sleep(.25)
        browser = pw.chromium.connect_over_cdp("http://127.0.0.1:" + port_file.read_text().splitlines()[0])
        context = browser.contexts[0]
        page = context.pages[0] if context.pages else context.wait_for_event("page")
        page.set_default_timeout(15000)
        expect(page.get_by_role("heading", name="今日安排", exact=True)).to_be_visible()
        return proc, browser, page
    except Exception:
        if proc.poll() is None:
            proc.terminate()
        proc.wait(timeout=10)
        raise


def quit_app(process, page):
    page.close()
    process.wait(timeout=20)
    assert process.returncode == 0, "应用退出码 " + str(process.returncode)


def to_today(page):
    page.get_by_role("navigation").get_by_role("button", name="今日", exact=True).click()
    expect(page.get_by_role("heading", name="今日安排", exact=True)).to_be_visible()


def seed(page, title, day, source):
    page.get_by_role("button", name="新建待办").click()
    page.get_by_label("标题", exact=True).fill(title)
    page.get_by_label("截止日期", exact=True).fill(day)
    page.get_by_label("来源文字").fill(source)
    page.get_by_role("button", name="保存到本机").click()
    expect(page.get_by_role("heading", name=title, exact=True)).to_be_visible()
    page.get_by_role("button", name="关闭", exact=True).click()


def open_sync(page):
    page.get_by_role("navigation").get_by_role("button", name="设置", exact=True).click()
    page.get_by_role("button", name="同步与设备", exact=True).click()
    expect(page.get_by_role("heading", name="同步与设备", exact=True)).to_be_visible()


def pair_app(page, env):
    device = page.get_by_label("设备 ID").input_value()
    code = subprocess.check_output(["node", "server/local.mjs", "pair", device],
                                   cwd=ROOT, env=env, text=True, encoding="utf-8").strip()
    page.get_by_label("本次配对码").fill(code)
    page.get_by_role("button", name="使用配对码").click()
    expect(page.get_by_text("已配对，可开始同步")).to_be_visible()
    return device


def sync_now(page):
    page.get_by_role("button", name="立即同步").click()


def wait_synced(page):
    expect(page.get_by_role("status").filter(has_text="已同步")).to_be_visible()


def service_up(env):
    service = subprocess.Popen(["node", "server/local.mjs", "serve"], cwd=ROOT, env=env,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8")
    line = service.stdout.readline().strip()
    assert line == URL, "本地测试服务未就绪: " + line
    return service


def peer(*args):
    output = subprocess.check_output(["node", "tests/peer.mjs", *args], cwd=ROOT, text=True, encoding="utf-8")
    return json.loads(output)


def due(day):
    return {"precision": "date", "value": day, "zone": "Asia/Shanghai"}


def due_value(deadline):
    return deadline["value"] if deadline and "value" in deadline else None


def app_database(profile):
    files = list(profile.rglob("dayglance.sqlite"))
    assert len(files) == 1, "未找到唯一的应用数据库: " + repr(files)
    return files[0]


def read_app_database(path, title):
    db = sqlite3.connect(path)
    try:
        target_id = None
        for (rid, view) in db.execute("SELECT id, view FROM records"):
            if json.loads(view)["title"] == title:
                target_id = rid
        assert target_id, "数据库中缺少目标任务"
        data = json.loads(db.execute("SELECT view FROM records WHERE id=?", (target_id,)).fetchone()[0])
        revision = db.execute("SELECT rev FROM records WHERE id=?", (target_id,)).fetchone()[0]
        excerpts = [json.loads(row[0])["excerpt"] for row in db.execute(
            "SELECT s.body FROM links l JOIN sources s ON s.id=l.source WHERE l.entity=? ORDER BY l.position",
            (target_id,))]
        outbox = db.execute("SELECT count(*) FROM outbox").fetchone()[0]
        conflicts = [json.loads(row[0]) for row in db.execute("SELECT body FROM conflicts")]
        return {"data": data, "rev": revision, "excerpts": excerpts,
                "outbox": outbox, "conflicts": conflicts}
    finally:
        db.close()


with tempfile.TemporaryDirectory(prefix="dayglance-m1-ui-", dir=scratch_root()) as tmp, sync_playwright() as pw:
    base = Path(tmp)
    profile = base / "profile"
    profile.mkdir()
    env = dict(os.environ, DAYGLANCE_M1_DIR=str(base / "service"))
    peer_db = str(base / "peer.sqlite")
    service = None
    proc, browser, page = launch(pw, profile)
    try:
        # ---- 1. offline local save, restart persistence, source excerpt ----
        seed(page, "提交实验报告", D16, "样例通知：请于 16 日前提交实验报告。")
        seed(page, "核对实验器材清单", "2026-12-09", "样例通知：周三核对清单。")
        quit_app(proc, page)
        proc, browser, page = launch(pw, profile)
        expect(page.get_by_text("待同步 2 项", exact=False).first).to_be_visible()
        page.get_by_role("button", name="提交实验报告", exact=False).click()
        expect(page.get_by_text("样例通知：请于 16 日前提交实验报告。")).to_be_visible()
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).to_have_count(0)
        log("PASS 离线保存、重启读取、待同步队列与来源摘录；Esc 关闭详情")

        # ---- 2. navigation and themes (theme control lives on the settings page) ----
        for section in ["收件箱", "课程", "历史", "设置"]:
            page.get_by_role("navigation").get_by_role("button", name=section, exact=True).click()
            expect(page.get_by_role("heading", name=section, exact=True)).to_be_visible()
        theme = page.get_by_role("combobox")
        expect(theme).to_have_value("system")
        theme.select_option("light")
        expect(page.locator("html")).to_have_attribute("data-theme", "light")
        theme.select_option("dark")
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        to_today(page)
        page.screenshot(path=ARGS.evidence / "windows-dark.png")
        page.get_by_role("navigation").get_by_role("button", name="设置", exact=True).click()
        theme = page.get_by_role("combobox")
        theme.select_option("system")
        system = page.evaluate("matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'")
        expect(page.locator("html")).to_have_attribute("data-theme", system)
        theme.select_option("light")
        to_today(page)
        page.screenshot(path=ARGS.evidence / "windows-today.png")
        log("PASS 导航、浅色/深色/跟随系统主题")

        # ---- 3. narrow window without overlap/clipping ----
        windows = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def own_window(hwnd, _):
            owner = wintypes.DWORD()
            ctypes.windll.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
            if owner.value == proc.pid and ctypes.windll.user32.IsWindowVisible(hwnd):
                windows.append(hwnd)
            return True

        ctypes.windll.user32.EnumWindows(own_window, 0)
        assert windows, "未找到当前验收进程的窗口"
        hwnd = windows[0]
        assert ctypes.windll.user32.MoveWindow(hwnd, 60, 60, 780, 800, True)
        page.wait_for_function("innerWidth < 820")
        expect(page.get_by_role("button", name="导入通知")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.screenshot(path=ARGS.evidence / "windows-narrow.png")
        assert ctypes.windll.user32.MoveWindow(hwnd, 60, 60, 1230, 820, True)
        page.wait_for_function("innerWidth > 1100")
        log("PASS 窄窗口布局无横向溢出")

        # ---- 4. pairing, failed sync, then recovered sync ----
        open_sync(page)
        pair_app(page, env)
        sync_now(page)
        expect(page.get_by_role("alert")).to_contain_text("同步失败")
        log("PASS 本地服务不可用时同步失败并提示重试")
        service = service_up(env)
        sync_now(page)
        wait_synced(page)
        log("PASS 配对、服务恢复后同步成功（正式客户端与服务端交换）")

        # ---- 5. deadline conflict on the installed client ----
        to_today(page)
        page.get_by_role("button", name="新建待办").click()
        page.get_by_label("标题", exact=True).fill("冲突实验任务")
        page.get_by_label("截止日期", exact=True).fill(D16)
        page.get_by_label("来源文字").fill("样例通知：冲突实验任务须在 16 日提交。")
        page.get_by_role("button", name="保存到本机").click()
        expect(page.get_by_role("heading", name="冲突实验任务", exact=True)).to_be_visible()
        page.get_by_role("button", name="关闭", exact=True).click()
        open_sync(page)
        sync_now(page)
        wait_synced(page)

        peer_init = peer("init", peer_db)
        peer_device = peer_init["device"]
        peer_token = subprocess.check_output(["node", "server/local.mjs", "pair", peer_device],
                                             cwd=ROOT, env=env, text=True, encoding="utf-8").strip()
        pulled = peer("sync", peer_db, URL, peer_token)
        assert any(i["title"] == "冲突实验任务" for i in pulled["items"]), "第二端未拉取到正式事务"

        to_today(page)
        page.get_by_role("button", name="冲突实验任务", exact=False).click()
        page.get_by_role("button", name="修改截止", exact=True).click()
        page.get_by_label("截止日期", exact=True).fill(D17)
        page.get_by_role("button", name="保存到本机").click()
        page.get_by_role("button", name="关闭", exact=True).click()
        edited = peer("edit", peer_db, URL, peer_token, "冲突实验任务", json.dumps(due(D18)))
        target = [i for i in edited["items"] if i["title"] == "冲突实验任务"][0]
        assert due_value(target["due"]) == D18, "第二端修改未生效"

        open_sync(page)
        sync_now(page)
        expect(page.get_by_role("status").filter(has_text="待处理冲突 1 项")).to_be_visible()
        expect(page.get_by_role("heading", name="冲突实验任务 · 截止冲突")).to_be_visible()
        expect(page.get_by_text("共同截止　" + D16)).to_be_visible()
        page.screenshot(path=ARGS.evidence / "windows-conflict.png")
        current = page.get_by_role("button", name="采用当前值 · " + D18)
        proposed = page.get_by_role("button", name="采用提议值 · " + D17)
        expect(current).to_be_enabled()
        expect(proposed).to_be_enabled()
        proposed.click()
        expect(page.get_by_text("已选择 " + D17 + "，等待同步")).to_be_visible()
        expect(proposed).to_be_disabled()
        expect(current).to_be_disabled()
        page.screenshot(path=ARGS.evidence / "windows-conflict-pending.png")
        log("PASS 截止冲突展示双方值与共同值；首次选择后两个选项均锁定")

        # ---- 6. locked choice survives a restart, then resolves exactly once ----
        quit_app(proc, page)
        proc, browser, page = launch(pw, profile)
        expect(page.get_by_text("待处理冲突 1 项", exact=False).first).to_be_visible()
        open_sync(page)
        expect(page.get_by_role("button", name="采用当前值 · " + D18)).to_be_disabled()
        expect(page.get_by_text("已选择 " + D17 + "，等待同步")).to_be_visible()
        pair_app(page, env)
        sync_now(page)
        wait_synced(page)
        expect(page.get_by_role("button", name="采用当前值 · " + D18)).to_have_count(0)
        log("PASS 重启后待提交裁决仍锁定且未重复入队，同步后一次解决")

        to_today(page)
        page.get_by_role("button", name="冲突实验任务", exact=False).click()
        expect(page.get_by_text(D17, exact=True).first).to_be_visible()
        expect(page.get_by_text("样例通知：冲突实验任务须在 16 日提交。")).to_be_visible()
        page.get_by_role("button", name="关闭", exact=True).click()
        log("PASS 裁决后收敛为提议值，来源摘录保留")

        # ---- 7. phone-layout simulation only (Windows Chromium, not Android) ----
        page.add_init_script("window.androidHost={systemDark:()=>false,theme:()=>{}}")
        page.set_viewport_size({"width": 390, "height": 844})
        page.reload()
        expect(page.get_by_role("heading", name="今日安排", exact=True)).to_be_visible()
        page.get_by_role("button", name="待办", exact=True).click()
        expect(page.get_by_role("heading", name="今日待办", exact=True)).to_be_visible()
        for section in ["课程", "收件箱", "我的", "今日"]:
            page.get_by_role("navigation").get_by_role("button", name=section, exact=True).click()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.screenshot(path=ARGS.evidence / "mobile-layout-simulation.png")
        page.set_viewport_size({"width": 1230, "height": 820})
        quit_app(proc, page)
        log("PASS 390px 手机布局模拟（Windows Chromium 渲染，非 Android 运行验证）")

        # ---- 8. on-disk checks after the app closed ----
        peer("sync", peer_db, URL, peer_token)
        final = peer("dump", peer_db)
        target = [i for i in final["items"] if i["title"] == "冲突实验任务"][0]
        assert due_value(target["due"]) == D17, "第二端最终数据不一致"
        assert final["queue"] == 0 and all(not c["open"] for c in final["conflicts"])
        stored = read_app_database(app_database(profile), "冲突实验任务")
        assert due_value(stored["data"]["due"]) == D17, "应用库截止时间不是裁决结果"
        assert stored["outbox"] == 0, "同步后应用待同步队列未清空"
        assert all(not c["open"] for c in stored["conflicts"]), "应用库仍有未关闭冲突"
        assert any("冲突实验任务须在 16 日提交" in e for e in stored["excerpts"]), "来源摘录未持久化"
        log("PASS 磁盘校验：双端收敛、队列清空、冲突关闭、来源保留")
        print("M1 Windows installed-client acceptance PASS", flush=True)
    finally:
        if service is not None:
            service.terminate()
            service.wait(timeout=10)
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)
