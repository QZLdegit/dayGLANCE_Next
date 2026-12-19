"""Run only on an unused M1 install registration with the current user's token."""
import ctypes
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile
import time
import winreg
from zipfile import ZipFile
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
packages = root / "dist/windows"
target = Path(os.environ["LOCALAPPDATA"]) / "Programs/dayGLANCE Next"
exe = target / "dayGLANCE Next.exe"
uninstaller = target / "Uninstall dayGLANCE Next.exe"
if target.exists() or ctypes.windll.shell32.IsUserAnAdmin():
    raise SystemExit("Requires unused default installation directory and non-elevated user")
for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
    for view in (winreg.KEY_WOW64_64KEY, winreg.KEY_WOW64_32KEY):
        with winreg.OpenKey(hive, r"Software\Microsoft\Windows\CurrentVersion\Uninstall",0,winreg.KEY_READ|view) as key:
            for i in range(winreg.QueryInfoKey(key)[0]):
                with winreg.OpenKey(key,winreg.EnumKey(key,i)) as sub:
                    try: name=winreg.QueryValueEx(sub,"DisplayName")[0]
                    except FileNotFoundError: continue
                    if name.startswith("dayGLANCE Next"): raise SystemExit("Existing M1 registration; keep it intact")

def install(setup, expected=0):
    result=subprocess.run('"'+str(setup)+'" /S /currentuser /D='+str(target),timeout=200,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    assert result.returncode==expected,(result.returncode,expected)
    assert exe.exists() and uninstaller.exists()

def uninstall():
    result=subprocess.run([uninstaller,'/S','/currentuser'],timeout=150,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    for _ in range(300):
        if not target.exists(): break
        time.sleep(.2)
    assert not target.exists(), '卸载目录仍存在'
    assert result.returncode==0 and not exe.exists()

with tempfile.TemporaryDirectory(prefix="dg-m1-lifecycle-") as tmp, sync_playwright() as pw:
    tmp=Path(tmp)
    # Previous M1 build for the in-place upgrade check; the delivered M1.3 package is
    # extracted from its ZIP into a normal user folder (Medium integrity) before running.
    previous=Path(shutil.copyfile(packages/"dayGLANCE-Next-0.1.0-M1.2-Setup.exe",tmp/"previous.exe"))
    name="dayGLANCE-Next-0.1.0-M1.3-Setup.exe"
    with ZipFile(packages/Path(name).with_suffix(".zip")) as archive:
        assert archive.namelist()==[name]
        fixed=Path(archive.extract(name,tmp))
    userdata=Path(os.environ["APPDATA"])/"dayGLANCE Next"
    userdata_existed=userdata.exists()
    profile=tmp/"synthetic"
    profile.mkdir()
    def launch():
        port=profile/"DevToolsActivePort"
        port.unlink(missing_ok=True)
        env=dict(os.environ)
        env.pop("ELECTRON_RUN_AS_NODE",None)
        proc=subprocess.Popen([str(exe),"--user-data-dir="+str(profile),"--remote-debugging-port=0","--remote-debugging-address=127.0.0.1"],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        for _ in range(100):
            if port.exists() and port.read_text().splitlines():break
            assert proc.poll() is None
            time.sleep(.2)
        browser=pw.chromium.connect_over_cdp("http://127.0.0.1:"+port.read_text().splitlines()[0])
        page=browser.contexts[0].pages[0]
        expect(page.get_by_role("heading",name="今日安排",exact=True)).to_be_visible()
        return proc,page
    install(previous)
    proc,page=launch()
    page.get_by_role("button",name="新建待办").click()
    page.get_by_label("标题",exact=True).fill("安装验收专用样例")
    page.get_by_role("button",name="保存到本机").click()
    expect(page.get_by_role("heading",name="安装验收专用样例")).to_be_visible()
    install(fixed)
    assert proc.wait(timeout=10)==0
    proc,page=launch()
    expect(page.get_by_role("button",name="安装验收专用样例",exact=False)).to_be_visible()
    page.close()
    assert proc.wait(timeout=10)==0
    print("PASS running 0.1.0 upgrade, graceful exit and persisted task",flush=True)
    install(fixed)
    with open(uninstaller,"rb"):
        install(fixed,5)
    print("PASS repeat install and locked uninstaller rejection",flush=True)
    uninstall()
    if userdata_existed:
        assert userdata.exists(), '卸载不得删除用户数据目录'
    install(fixed)
    proc,page=launch()
    expect(page.get_by_role("button",name="安装验收专用样例",exact=False)).to_be_visible()
    page.close()
    assert proc.wait(timeout=10)==0
    if "--full-ui" in sys.argv:
        subprocess.run([sys.executable, str(root/"tests/windows_ui.py"), str(exe),
                        "--evidence", str(root/"build/installer-ui-evidence")], check=True)
    uninstall()
    print("PASS uninstall, fresh repaired installation, restart and uninstall",flush=True)
