"""Capture the real Windows window (native title bar + page) in light and dark theme.

The CDP page screenshot cannot show the native window controls; this script grabs the
whole top-level window with PrintWindow so the title-bar theming is verifiable evidence.

Usage:
  python tests/windows_visual.py "<installed dayGLANCE Next.exe>" --evidence evidence/m1.3/ui
"""
import argparse
import ctypes
import json
import os
import subprocess
import tempfile
import time
from ctypes import wintypes
from pathlib import Path
from PIL import Image, ImageGrab
from playwright.sync_api import sync_playwright, expect

PARSER = argparse.ArgumentParser()
PARSER.add_argument("executable", type=Path)
PARSER.add_argument("--evidence", type=Path, required=True)
ARGS = PARSER.parse_args()
EXE = ARGS.executable.resolve(strict=True)
ARGS.evidence.mkdir(parents=True, exist_ok=True)
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)  # physical pixels, matches GetWindowRect/BitBlt
except OSError:
    ctypes.windll.user32.SetProcessDPIAware()
user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def window_class(hwnd):
    buffer = ctypes.create_unicode_buffer(128)
    user32.GetClassNameW(hwnd, buffer, 128)
    return buffer.value


def window_title(hwnd):
    length = user32.GetWindowTextLengthW(hwnd)
    buffer = ctypes.create_unicode_buffer(length + 2)
    user32.GetWindowTextW(hwnd, buffer, length + 2)
    return buffer.value


def find_window(pid):
    found = []

    def callback(hwnd, _):
        if not user32.IsWindowVisible(hwnd):
            return True
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and window_class(hwnd) == "Chrome_WidgetWin_1":
            found.append(hwnd)
        return True

    user32.EnumWindows(EnumProc(callback), 0)
    return found[0] if found else None


def capture_screen(hwnd, path):
    # Bring the window to the foreground, then copy the real screen pixels so the
    # DWM-drawn window controls (minimise/maximise/close) are visible as well.
    user32.ShowWindow(hwnd, 9)
    user32.SetWindowPos(hwnd, -1, 0, 0, 0, 0, 0x0001 | 0x0002)  # HWND_TOPMOST, NOSIZE|NOMOVE
    user32.SetForegroundWindow(hwnd)
    user32.SetCursorPos(4, 4)
    time.sleep(1.2)
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    width, height = rect.right - rect.left, rect.bottom - rect.top
    screen_dc = user32.GetDC(0)
    memory_dc = gdi32.CreateCompatibleDC(screen_dc)
    bitmap = gdi32.CreateCompatibleBitmap(screen_dc, width, height)
    gdi32.SelectObject(memory_dc, bitmap)
    gdi32.BitBlt(memory_dc, 0, 0, width, height, screen_dc, rect.left, rect.top, 0x00CC0020)

    class BitmapInfoHeader(ctypes.Structure):
        _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
                    ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                    ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG),
                    ("biYPelsPerMeter", wintypes.LONG), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]

    class BitmapInfo(ctypes.Structure):
        _fields_ = [("bmiHeader", BitmapInfoHeader), ("bmiColors", wintypes.DWORD * 3)]

    info = BitmapInfo()
    info.bmiHeader.biSize = ctypes.sizeof(BitmapInfoHeader)
    info.bmiHeader.biWidth = width
    info.bmiHeader.biHeight = -height
    info.bmiHeader.biPlanes = 1
    info.bmiHeader.biBitCount = 32
    buffer = ctypes.create_string_buffer(width * height * 4)
    gdi32.GetDIBits(memory_dc, bitmap, 0, height, buffer, ctypes.byref(info), 0)
    Image.frombuffer("RGBA", (width, height), buffer, "raw", "BGRA", 0, 1).convert("RGB").save(path)
    gdi32.DeleteObject(bitmap)
    gdi32.DeleteDC(memory_dc)
    user32.ReleaseDC(0, screen_dc)
    user32.SetWindowPos(hwnd, -2, 0, 0, 0, 0, 0x0001 | 0x0002)  # HWND_NOTOPMOST


def capture(hwnd, path):
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    width, height = rect.right - rect.left, rect.bottom - rect.top
    window_dc = user32.GetWindowDC(hwnd)
    memory_dc = gdi32.CreateCompatibleDC(window_dc)
    bitmap = gdi32.CreateCompatibleBitmap(window_dc, width, height)
    gdi32.SelectObject(memory_dc, bitmap)
    user32.PrintWindow(hwnd, memory_dc, 2)

    class BitmapInfoHeader(ctypes.Structure):
        _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
                    ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                    ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG),
                    ("biYPelsPerMeter", wintypes.LONG), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]

    class BitmapInfo(ctypes.Structure):
        _fields_ = [("bmiHeader", BitmapInfoHeader), ("bmiColors", wintypes.DWORD * 3)]

    info = BitmapInfo()
    info.bmiHeader.biSize = ctypes.sizeof(BitmapInfoHeader)
    info.bmiHeader.biWidth = width
    info.bmiHeader.biHeight = -height
    info.bmiHeader.biPlanes = 1
    info.bmiHeader.biBitCount = 32
    buffer = ctypes.create_string_buffer(width * height * 4)
    gdi32.GetDIBits(memory_dc, bitmap, 0, height, buffer, ctypes.byref(info), 0)
    Image.frombuffer("RGBA", (width, height), buffer, "raw", "BGRA", 0, 1).convert("RGB").save(path)
    gdi32.DeleteObject(bitmap)
    gdi32.DeleteDC(memory_dc)
    user32.ReleaseDC(hwnd, window_dc)


def main():
    env = dict(os.environ)
    env.pop("ELECTRON_RUN_AS_NODE", None)
    with tempfile.TemporaryDirectory(prefix="dg-visual-") as directory:
        profile = Path(directory) / "profile"
        profile.mkdir()
        process = subprocess.Popen([str(EXE), "--user-data-dir=" + str(profile),
                                    "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"],
                                   env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            port_file = profile / "DevToolsActivePort"
            for _ in range(120):
                if port_file.exists() and port_file.read_text().splitlines():
                    break
                assert process.poll() is None, "应用提前退出"
                time.sleep(.25)
            with sync_playwright() as pw:
                browser = pw.chromium.connect_over_cdp("http://127.0.0.1:" + port_file.read_text().splitlines()[0])
                page = browser.contexts[0].pages[0]
                page.set_default_timeout(15000)
                expect(page.get_by_role("heading", name="今日安排", exact=True)).to_be_visible()
                overlay = page.evaluate("!!(navigator.windowControlsOverlay)")
                titlebar_height = page.evaluate(
                    "(() => { const el = document.querySelector('.titlebar'); return el ? getComputedStyle(el).height : null; })()")
                print("windowControlsOverlay:", overlay, "titlebar height:", titlebar_height, flush=True)
                hwnd = find_window(process.pid)
                assert hwnd, "未找到应用窗口"

                def apply_theme(mode):
                    page.get_by_role("navigation").get_by_role("button", name="设置", exact=True).click()
                    page.get_by_role("combobox").select_option(mode)
                    expect(page.locator("html")).to_have_attribute("data-theme", mode)
                    page.get_by_role("navigation").get_by_role("button", name="今日", exact=True).click()
                    expect(page.get_by_role("heading", name="今日安排", exact=True)).to_be_visible()
                    time.sleep(0.8)

                apply_theme("light")
                page.screenshot(path=ARGS.evidence / "windows-light-page.png")
                capture(hwnd, ARGS.evidence / "windows-light-window.png")
                capture_screen(hwnd, ARGS.evidence / "windows-light-screen.png")
                apply_theme("dark")
                page.screenshot(path=ARGS.evidence / "windows-dark-page.png")
                capture(hwnd, ARGS.evidence / "windows-dark-window.png")
                capture_screen(hwnd, ARGS.evidence / "windows-dark-screen.png")
                page.close()
                process.wait(timeout=20)
                print("visual capture exit:", process.returncode, flush=True)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=30)


if __name__ == "__main__":
    main()
