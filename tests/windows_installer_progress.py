"""Capture the real progress page of the dayGLANCE Next NSIS installer.

The installer must be started from a normal (Medium integrity) copy of the setup EXE
(extract dist/windows/*.zip outside the workspace first). This script drives the
assisted wizard, records the install page status text (control 1038), the native
progress bar position and window screenshots.

Usage:
  python tests/windows_installer_progress.py "<setup.exe>" --evidence build/installer-progress
"""
import argparse
import ctypes
import json
import subprocess
import time
from ctypes import wintypes
from pathlib import Path
from PIL import Image

PARSER = argparse.ArgumentParser()
PARSER.add_argument("setup", type=Path)
PARSER.add_argument("--evidence", type=Path, required=True)
ARGS = PARSER.parse_args()
SETUP = ARGS.setup.resolve(strict=True)
ARGS.evidence.mkdir(parents=True, exist_ok=True)
user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
BM_CLICK = 0x00F5
PBM_GETPOS = 0x0408
IDOK = 1


def window_text(hwnd):
    length = user32.GetWindowTextLengthW(hwnd)
    buffer = ctypes.create_unicode_buffer(length + 2)
    user32.GetWindowTextW(hwnd, buffer, length + 2)
    return buffer.value


def window_class(hwnd):
    buffer = ctypes.create_unicode_buffer(128)
    user32.GetClassNameW(hwnd, buffer, 128)
    return buffer.value


def find_main(pid, timeout=90):
    deadline = time.time() + timeout
    while time.time() < deadline:
        found = []

        def callback(hwnd, _):
            if not user32.IsWindowVisible(hwnd):
                return True
            owner = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
            if owner.value == pid and window_class(hwnd) == "#32770":
                found.append(hwnd)
            return True

        user32.EnumWindows(EnumProc(callback), 0)
        if found:
            return found[0]
        time.sleep(0.25)
    raise RuntimeError("安装器窗口未出现")


def children(hwnd):
    rows = []

    def callback(child, _):
        rows.append(child)
        return True

    user32.EnumChildWindows(hwnd, EnumProc(callback), 0)
    return rows


def control_text(hwnd, ctrl_id):
    child = user32.GetDlgItem(hwnd, ctrl_id)
    return window_text(child) if child else ""


def capture(hwnd, path):
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    width, height = rect.right - rect.left, rect.bottom - rect.top
    if width <= 0 or height <= 0:
        return False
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
    Image.frombuffer("RGBA", (width, height), buffer, "raw", "BGRA", 0, 1).save(path)
    gdi32.DeleteObject(bitmap)
    gdi32.DeleteDC(memory_dc)
    user32.ReleaseDC(hwnd, window_dc)
    return True


def click(hwnd, ctrl_id):
    button = user32.GetDlgItem(hwnd, ctrl_id)
    if button and user32.IsWindowEnabled(button):
        user32.PostMessageW(button, BM_CLICK, 0, 0)
        return True
    return False


def main():
    process = subprocess.Popen([str(SETUP)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
    records = []
    try:
        print("installer pid", process.pid, flush=True)
        main_window = find_main(process.pid)
        print("main window", main_window, flush=True)
        deadline = time.time() + 300
        install_started = False
        while time.time() < deadline:
            if process.poll() is not None:
                break
            hwnd = main_window
            if not user32.IsWindow(hwnd):
                break
            status = control_text(hwnd, 1038)
            next_text = control_text(hwnd, IDOK)
            has_progress = any(window_class(child) == "msctls_progress32" for child in children(hwnd))
            progress = user32.GetDlgItem(hwnd, 1004)
            position = user32.SendMessageW(progress, PBM_GETPOS, 0, 0) if progress else 0
            if has_progress or "正在" in status:
                install_started = True
                stamp = time.strftime("%H%M%S")
                name = "progress-%s.png" % stamp
                capture(hwnd, ARGS.evidence / name)
                records.append({"time": stamp, "status": status, "next": next_text,
                                "progress": position, "screenshot": name})
                if next_text and "完成" in next_text:
                    click(hwnd, IDOK)
            else:
                click(hwnd, IDOK)
            time.sleep(0.5)
        process.wait(timeout=240)
        (ARGS.evidence / "installer-progress.json").write_text(
            json.dumps(records, ensure_ascii=False, indent=1), encoding="utf-8")
        print("installer exit code:", process.returncode, flush=True)
        print("progress samples:", len(records), flush=True)
        for item in records:
            print(item["time"], item["status"], "bar=" + str(item["progress"]), flush=True)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=30)


if __name__ == "__main__":
    main()
