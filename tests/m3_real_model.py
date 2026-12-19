#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M3 真实视觉模型验收：隔离用户目录启动已安装客户端，经 Playwright/CDP 驱动 UI，
调用真实 Qwen 视觉模型完成设置连接测试、通知截图识别、候选编辑、确认入库与重启持久化。

约束：
- 只用隔离的临时 user-data-dir 启动安装版 exe，不触碰正式用户目录 %APPDATA%\\dayGLANCE Next。
- API Key 从本机 qianwen .env 读入内存，直接通过 Playwright fill 填入；不打印、不写日志/证据。
- 不修改任何已有源码/文档；只写 evidence/m3-real/ 下的证据。

运行：python tests/m3_real_model.py
"""
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
import traceback
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
EXE = Path(os.environ["LOCALAPPDATA"]) / "Programs" / "dayGLANCE Next" / "dayGLANCE Next.exe"
EVIDENCE = ROOT / "evidence" / "m3-real"
IMAGES = ROOT / "build" / "m3real"
ENV_FILE = Path.home() / ".qianwen" / ".env"
BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
MODEL = "qwen3-vl-plus"
REFERENCE = "2026-12-07"

ERROR_HINTS = ["失败", "错误", "HTTP", "无效", "应包含", "缺少", "最多", "请先",
               "超时", "取消", "不支持", "无法", "尚未"]


def now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def log(message: str) -> None:
    """ASCII progress lines only; never print credentials."""
    print("[m3-real] " + message.replace("→", "->"), flush=True)


def status_join(page) -> str:
    try:
        texts = page.locator('p[role="status"]').all_inner_texts()
    except Exception:
        return ""
    return " | ".join(t.strip() for t in texts if t.strip())


def wait_until(page, predicate, timeout: float, interval: float = 0.5) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            if predicate():
                return True
        except Exception:
            pass
        try:
            page.wait_for_timeout(int(interval * 1000))
        except Exception:
            time.sleep(interval)
    return False


def load_key() -> str:
    if not ENV_FILE.exists():
        raise SystemExit("找不到 qianwen .env 文件：%s" % ENV_FILE)
    for line in ENV_FILE.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if line.startswith("DASHSCOPE_API_KEY="):
            value = line.split("=", 1)[1].strip().strip('"').strip("'")
            if value:
                return value
    raise SystemExit("DASHSCOPE_API_KEY 未配置或为空")


class Report:
    def __init__(self):
        self.data = {
            "title": "dayGLANCE Next M3 真实视觉模型可用性验证",
            "startedAt": now(),
            "finishedAt": None,
            "mode": "已安装 0.3.0 客户端（隔离 user-data-dir）+ 真实模型 qwen3-vl-plus，Playwright/CDP 驱动 UI",
            "environment": {
                "os": "Windows 11",
                "cwd": str(ROOT),
                "executable": str(EXE),
                "executableExists": EXE.exists(),
                "profiles": {},
                "python": sys.version.split()[0],
            },
            "model": {"baseUrl": BASE_URL, "model": MODEL, "transport": "OpenAI 兼容 Chat Completions",
                      "timeoutSeconds": 90},
            "modelCalls": [],
            "checks": {},
            "candidateValues": {},
            "database": {},
            "screenshots": [],
            "defects": [],
            "keyHandling": {},
            "conclusion": None,
        }

    def shot(self, page, name: str, note: str = "") -> str | None:
        path = EVIDENCE / name
        try:
            page.screenshot(path=str(path))
        except Exception as e:  # page may be closing
            self.data["screenshots"].append({"file": name, "relativePath": f"evidence/m3-real/{name}",
                                             "takenAt": now(), "error": str(e)})
            return None
        rel = f"evidence/m3-real/{name}"
        self.data["screenshots"].append({"file": name, "relativePath": rel, "takenAt": now(), "note": note})
        log("screenshot " + name)
        return rel

    def shot_element(self, page, name: str, selector: str, note: str = "") -> str | None:
        path = EVIDENCE / name
        try:
            page.locator(selector).first.screenshot(path=str(path))
        except Exception:
            try:
                page.locator(selector).first.scroll_into_view_if_needed()
            except Exception:
                pass
            return self.shot(page, name, note + "（元素截图失败，回退视口截图）")
        rel = f"evidence/m3-real/{name}"
        self.data["screenshots"].append({"file": name, "relativePath": rel, "takenAt": now(), "note": note})
        log("screenshot " + name)
        return rel

    def check(self, key: str, title: str, status: str, actual, evidence=None, note: str = "") -> None:
        self.data["checks"][key] = {
            "title": title,
            "status": status,  # PASS / FAIL / 观察 / SKIP
            "actual": actual,
            "evidence": evidence or [],
            "note": note,
            "at": now(),
        }
        log(f"check {key}: {status}")

    def call(self, seq: int, step: str, kind: str, images: int, started: float, outcome: str) -> None:
        self.data["modelCalls"].append({
            "seq": seq, "step": step, "kind": kind, "images": images,
            "startedAt": datetime.fromtimestamp(started).astimezone().isoformat(timespec="seconds"),
            "durationSeconds": round(time.time() - started, 1), "outcome": outcome,
        })

    def save(self) -> None:
        EVIDENCE.mkdir(parents=True, exist_ok=True)
        (EVIDENCE / "result.json").write_text(
            json.dumps(self.data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def launch(pw, profile: Path):
    env = dict(os.environ)
    env.pop("ELECTRON_RUN_AS_NODE", None)
    port_file = profile / "DevToolsActivePort"
    port_file.unlink(missing_ok=True)
    proc = subprocess.Popen(
        [str(EXE), "--user-data-dir=" + str(profile), "--remote-debugging-port=0",
         "--remote-debugging-address=127.0.0.1"], env=env)
    deadline = time.time() + 60
    while time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"应用启动后提前退出，exit code={proc.returncode}")
        if port_file.exists() and port_file.read_text(encoding="utf-8").strip():
            break
        time.sleep(0.25)
    else:
        raise RuntimeError("60 秒内未生成 DevToolsActivePort")
    browser = pw.chromium.connect_over_cdp(
        "http://127.0.0.1:" + port_file.read_text(encoding="utf-8").splitlines()[0])
    page = browser.contexts[0].pages[0]
    page.set_default_timeout(30000)
    page.get_by_role("navigation").wait_for(timeout=30000)
    log("app launched, CDP port=" + port_file.read_text(encoding="utf-8").splitlines()[0])
    return proc, browser, page


def stop(proc, browser, page) -> None:
    if page is not None:
        try:
            page.close()
        except Exception:
            pass
    if proc is not None:
        try:
            proc.wait(timeout=25)
        except subprocess.TimeoutExpired:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=10)
    if browser is not None:
        try:
            browser.close()  # closes the CDP connection only after the app has quit
        except Exception:
            pass


def nav(page, name: str) -> None:
    page.get_by_role("navigation").get_by_role("button", name=name, exact=True).click()
    page.wait_for_timeout(300)


# ---------- database helpers (read-only, isolated profile) ----------

def db_file(profile: Path):
    direct = profile / "dayglance.sqlite"
    if direct.exists():
        return direct
    hits = list(profile.rglob("dayglance.sqlite"))
    return hits[0] if hits else None


def read_db(profile: Path) -> dict:
    path = db_file(profile)
    out = {"path": str(path) if path else None, "records": [], "sources": [], "links": [], "meta": []}
    if not path:
        return out
    con = sqlite3.connect("file:" + path.as_posix() + "?mode=ro", uri=True)
    try:
        for row in con.execute("select id,rev,view,created,updated from records"):
            out["records"].append({"id": row[0], "rev": row[1], "view": json.loads(row[2]),
                                   "created": row[3], "updated": row[4]})
        out["sources"] = [json.loads(r[0]) for r in con.execute("select body from sources")]
        out["links"] = [{"entity": r[0], "source": r[1], "position": r[2]}
                        for r in con.execute("select * from links")]
        out["meta"] = [{"device": r[0], "cursor": r[1], "synced": r[2]}
                       for r in con.execute("select device,cursor,synced from meta")]
    finally:
        con.close()
    return out


def summarize_db(db: dict) -> dict:
    return {
        "path": db["path"],
        "recordCount": len(db["records"]),
        "records": [r["view"] for r in db["records"]],
        "sourceCount": len(db["sources"]),
        "sources": db["sources"],
        "linkCount": len(db["links"]),
        "meta": db["meta"],
    }


# ---------- UI helpers ----------

def input_value(page, label: str):
    loc = page.get_by_label(label, exact=True)
    if loc.count() == 0:
        return None
    return loc.first.input_value()


def select_value(page, label: str):
    """读取 <label>xxx<select>…</select></label> 中 select 的当前值。

    不能用 get_by_label(exact=True)：label 的文本内容包含全部 option 文本，精确匹配会落空。
    """
    loc = page.locator("label").filter(has_text=label).locator("select")
    if loc.count() == 0:
        return None
    return loc.first.input_value()


def card_source_numbers(card: dict) -> list:
    """从候选卡片 blockquote 头部「图片 N · 来源」解析多图来源编号。"""
    numbers = []
    for source in card.get("sources") or []:
        match = re.search(r"图片\s*(\d+)", source.get("header") or "")
        if match:
            numbers.append(int(match.group(1)))
    return numbers


def shot_candidates(page, report: Report, name: str, note: str) -> str | None:
    try:
        page.locator("article.conflict").first.scroll_into_view_if_needed()
        page.wait_for_timeout(250)
    except Exception:
        pass
    return report.shot(page, name, note)


def read_cards(page) -> list:
    return page.evaluate("""() => Array.from(document.querySelectorAll('article.conflict')).map((a,i)=>({
        index: i + 1,
        title: a.querySelector('label') ? a.querySelector('label').innerText.trim() : '',
        checked: a.querySelector('input[type="checkbox"]') ? a.querySelector('input[type="checkbox"]').checked : null,
        lines: Array.from(a.querySelectorAll(':scope > p')).map(p => p.innerText.trim()),
        sources: Array.from(a.querySelectorAll('blockquote')).map(b => ({
            header: ((b.querySelector('small') || {}).innerText || '').trim(),
            excerpt: ((b.querySelector('p') || {}).innerText || '').trim()
        }))
    }))""")


def read_editor(page) -> dict:
    data = {
        "title": input_value(page, "标题"),
        "description": input_value(page, "描述"),
        "startDate": input_value(page, "开始日期"),
        "importance": select_value(page, "重要性"),
        "duePrecision": select_value(page, "截止类型"),
        "dueValue": input_value(page, "截止日期"),
        "dueRaw": input_value(page, "待核实文字"),
        "startLocal": input_value(page, "开始时刻"),
        "endLocal": input_value(page, "结束时刻"),
        "location": input_value(page, "地点"),
        "kind": select_value(page, "事项类型"),
        "sources": [],
    }
    count = page.locator("label").filter(has_text="来源归属").count()
    for i in range(count):
        data["sources"].append({
            "slot": i + 1,
            "name": input_value(page, f"来源归属 {i + 1}"),
            "excerpt": input_value(page, f"来源文字 {i + 1}"),
        })
    return data


def inspect_candidates(page, report: Report, prefix: str, shot_editors: bool = True) -> dict:
    """读取候选卡片与每个候选的编辑表单初值（不保存），并截图。"""
    cards = read_cards(page)
    shot_candidates(page, report, prefix + "-candidates.png", "候选列表（含来源/日期/多图编号）")
    details = []
    for i in range(len(cards)):
        page.get_by_role("button", name="修改候选").nth(i).click()
        page.get_by_role("heading", name="修改候选，不会直接入库").wait_for(timeout=15000)
        detail = read_editor(page)
        details.append(detail)
        if shot_editors:
            report.shot_element(page, f"{prefix}-edit-{i + 1}.png", "form.form",
                                f"候选 {i + 1} 编辑表单初值（结构化字段）")
        page.get_by_role("button", name="返回候选列表").click()
        page.locator("article.conflict").first.wait_for(timeout=15000)
    return {"cards": cards, "details": details}


def wait_recognized(page, timeout: float) -> dict:
    started = time.time()
    while time.time() - started < timeout:
        count = page.locator("article.conflict").count()
        if count > 0:
            return {"ok": True, "candidates": count, "status": status_join(page),
                    "elapsed": round(time.time() - started, 1)}
        status = status_join(page)
        if status and "正在识别" not in status and any(h in status for h in ERROR_HINTS):
            return {"ok": False, "candidates": 0, "status": status,
                    "elapsed": round(time.time() - started, 1)}
        page.wait_for_timeout(500)
    return {"ok": False, "candidates": 0, "status": status_join(page) + " [等待超时]",
            "elapsed": round(time.time() - started, 1)}


def recognize(page, report: Report, files: list, reference: str, step: str, call_seq: int) -> dict:
    nav(page, "收件箱")
    page.get_by_role("heading", name="截图识别").wait_for(timeout=15000)
    page.get_by_label("截图", exact=True).set_input_files([str(f) for f in files])
    page.get_by_label("消息参考日期（已确认时填写）").fill(reference)
    page.get_by_role("button", name="联合识别").wait_for(state="visible")
    ready = wait_until(page, lambda: page.get_by_role("button", name="联合识别").is_enabled(), 20)
    if not ready:
        return {"ok": False, "candidates": 0, "status": "联合识别按钮未启用（图片读取失败）", "elapsed": 0}
    started = time.time()
    page.get_by_role("button", name="联合识别").click()
    result = wait_recognized(page, timeout=150)
    report.call(call_seq, step, "recognize", len(files), started,
                "success" if result["ok"] else "failed")
    if not result["ok"]:
        report.shot(page, f"seq{call_seq}-{step}-error.png", f"{step} 识别失败状态")
    result["files"] = [f.name for f in files]
    result["reference"] = reference
    result["callSeq"] = call_seq
    return result


def wait_confirm(page, timeout: float = 60) -> str:
    wait_until(page, lambda: ("已保存" in status_join(page)) or ("尚未全部保存" in status_join(page)),
               timeout)
    return status_join(page)


def verify_local_minute(value: str) -> dict:
    """把编辑器的 datetime-local（本机时区 Asia/Shanghai）换算成 UTC 与墙钟。"""
    if not value:
        return {"local": None, "utc": None, "ok": False}
    try:
        local = datetime.fromisoformat(value)
        utc = local.astimezone(timezone.utc)
        return {"local": local.strftime("%Y-%m-%d %H:%M"), "utc": utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "ok": True}
    except Exception as e:
        return {"local": value, "utc": None, "ok": False, "error": str(e)}


# ---------- main flow ----------

def main() -> int:
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    report = Report()
    key = load_key()
    report.data["keyHandling"] = {"source": str(ENV_FILE), "loadedIntoMemory": True,
                                  "printedOrPersisted": False}
    profile = Path(tempfile.mkdtemp(prefix="dayglance-m3-real-"))
    report.data["environment"]["profiles"]["isolated"] = str(profile)
    report.data["environment"]["profiles"]["officialUntouched"] = r"%APPDATA%\dayGLANCE Next（未读写）"
    log("profile " + str(profile))

    proc = browser = page = None
    saved_titles = []
    try:
        with sync_playwright() as pw:
            proc, browser, page = launch(pw, profile)

            # ---------- 1. 设置页保存真实配置 + 测试图片连接 ----------
            seq = 1
            nav(page, "设置")
            page.get_by_role("heading", name="截图识别模型").wait_for(timeout=15000)
            page.get_by_label("API Base URL").fill(BASE_URL)
            page.get_by_label("模型名称").fill(MODEL)
            page.get_by_label("API Key", exact=True).fill(key)
            page.get_by_role("button", name="保存模型配置").click()
            saved = wait_until(page, lambda: "已保存配置" in status_join(page), 20)
            cfg_api = page.evaluate("window.desktop.ai('config')")
            cfg_file = profile / "ai-config.json"
            cfg_text = cfg_file.read_text(encoding="utf-8") if cfg_file.exists() else ""
            plaintext_leak = bool(key) and key in cfg_text
            key_store = {"saved": saved, "configFileExists": cfg_file.exists(),
                         "plaintextKeyPresent": plaintext_leak,
                         "configApi": {"base": cfg_api.get("base"), "model": cfg_api.get("model"),
                                       "hasKey": cfg_api.get("hasKey")},
                         "configApiReturnsKey": "key" in cfg_api}
            report.data["keyHandling"]["store"] = key_store
            report.shot(page, "01-settings-saved.png", "设置页保存配置后（API Key 已清空）")

            started = time.time()
            page.get_by_role("button", name="测试图片连接").click()
            wait_until(page, lambda: ("视觉消息请求成功" in status_join(page))
                       or (status_join(page) and "正在连接" not in status_join(page)
                           and any(h in status_join(page) for h in ERROR_HINTS)), 150)
            test_status = status_join(page)
            report.call(seq, "settings-test", "test", 1, started,
                        "success" if "视觉消息请求成功" in test_status else "failed")
            report.shot(page, "02-connection-test.png", "测试图片连接结果（真实模型回答）")
            prefix = "视觉消息请求成功。请核对模型回答，确认服务没有忽略图片："
            answer = test_status.split(prefix, 1)[1] if prefix in test_status else test_status
            mentions_blue = any(k in answer for k in ["蓝", "blue", "Blue", "靛"])
            report.check(
                "1_settings_and_connection",
                "设置页保存真实配置并测试图片连接（模型须描述合成蓝色方块）",
                "PASS" if (key_store["saved"] and cfg_api.get("hasKey") and not plaintext_leak
                           and "视觉消息请求成功" in test_status and mentions_blue) else "FAIL",
                {"saveMessage": "已保存配置" if saved else status_join(page),
                 "config": key_store,
                 "connectionStatus": test_status,
                 "modelAnswer": answer,
                 "modelAnswerMentionsBlue": mentions_blue,
                 "blueSquareImage": "64x64 纯蓝 (0,0,255) 合成方块"},
                ["evidence/m3-real/01-settings-saved.png", "evidence/m3-real/02-connection-test.png"],
                "HTTP 200 不等于模型理解图片；这里核对模型回答文本是否描述蓝色图片")

            # ---------- 2. notice1：下周五偏移回归 ----------
            seq = 2
            rec = recognize(page, report, [IMAGES / "notice1.png"], REFERENCE, "notice1", seq)
            report.data["candidateValues"]["notice1"] = {
                "files": rec["files"], "reference": REFERENCE, "callSeq": seq,
                "recognitionOk": rec["ok"], "status": rec["status"], "elapsed": rec["elapsed"],
            }
            if not rec["ok"]:
                report.check("2_notice1_week_offset", "notice1「下周五前提交」截止 = 2026-12-18",
                             "FAIL", {"error": rec["status"]},
                             [f"evidence/m3-real/seq{seq}-notice1-error.png"],
                             "真实模型识别失败，无法得到候选")
            else:
                info = inspect_candidates(page, report, "seq2-notice1")
                report.data["candidateValues"]["notice1"].update(info)
                first = info["details"][0] if info["details"] else {}
                card_lines = info["cards"][0]["lines"] if info["cards"] else []
                due_line = next((x for x in card_lines if "/" in x or "-" in x), "")
                actual_due_editor = first.get("dueValue")
                actual_precision = first.get("duePrecision")
                offset_week = "2026-12-11" in (due_line + " " + str(actual_due_editor))
                report.check(
                    "2_notice1_week_offset",
                    "notice1「下周五前提交第三章习题」参考日 2026-12-07 时截止应为 2026-12-18",
                    "PASS" if (actual_precision == "date" and actual_due_editor == "2026-12-18"
                               and not offset_week) else "FAIL",
                    {"title": first.get("title"), "kind": first.get("kind"),
                     "dueCardLine": due_line, "duePrecision": actual_precision,
                     "dueEditorValue": actual_due_editor, "dueRaw": first.get("dueRaw"),
                     "offsetWeek2026_12_11": offset_week,
                     "card": info["cards"][0] if info["cards"] else None,
                     "sources": first.get("sources")},
                    ["evidence/m3-real/seq2-notice1-candidates.png",
                     "evidence/m3-real/seq2-notice1-edit-1.png"],
                    "重点回归：若出现 2026-12-11 即复发“偏移一周”")

                # ---------- 6. 候选编辑：改标题与来源归属 ----------
                page.get_by_role("button", name="修改候选").nth(0).click()
                page.get_by_role("heading", name="修改候选，不会直接入库").wait_for(timeout=15000)
                edited_title = "作业通知：第三章习题（人工核对）"
                edited_name = "高数A课程群（人工核实）"
                page.get_by_label("标题", exact=True).fill(edited_title)
                page.get_by_label("来源归属 1", exact=True).fill(edited_name)
                page.get_by_role("button", name="更新候选").click()
                page.locator("article.conflict").first.wait_for(timeout=15000)
                after_edit = read_cards(page)
                shot_candidates(page, report, "seq2-notice1-edited.png", "编辑候选后的列表（标题/来源已改）")
                db_before = summarize_db(read_db(profile))
                report.data["database"]["beforeFirstConfirm"] = db_before
                page.get_by_role("button", name="确认并保存所选事项").click()
                confirm_status = wait_confirm(page)
                try:
                    page.locator('p[role="status"]').first.scroll_into_view_if_needed()
                except Exception:
                    pass
                report.shot(page, "seq2-notice1-saved.png", "notice1 确认保存结果")
                db_after = summarize_db(read_db(profile))
                report.data["database"]["afterNotice1Confirm"] = db_after
                expected_title = edited_title
                db_record = db_after["records"][0] if db_after["records"] else {}
                db_src = (db_record.get("sources") or [{}])[0]
                edit_visible_ok = bool(after_edit) and after_edit[0]["title"] == edited_title
                saved_ok = ("已保存" in confirm_status and db_before["recordCount"] == 0
                            and db_after["recordCount"] == 1
                            and db_record.get("title") == expected_title
                            and (db_record.get("due") or {}).get("value") == "2026-12-18"
                            and db_src.get("name") == edited_name)
                report.check(
                    "6_candidate_edit",
                    "候选编辑：修改标题与来源归属后再确认，最终入库值以编辑结果为准",
                    "PASS" if (saved_ok and edit_visible_ok) else "FAIL",
                    {"editedTitle": edited_title, "editedSourceName": edited_name,
                     "afterEditCard": after_edit[0] if after_edit else None,
                     "confirmStatus": confirm_status,
                     "dbRecord": db_record},
                    ["evidence/m3-real/seq2-notice1-edited.png", "evidence/m3-real/seq2-notice1-saved.png"],
                    "编辑只改候选，不改数据库；确认后才入库")
                report.check(
                    "5_save_and_persist",
                    "确认入库：确认前 records=0；确认 1 项后标题/截止/来源文字写入隔离 profile 数据库",
                    "PASS" if (saved_ok and db_before["recordCount"] == 0
                               and "作业通知" in (db_src.get("excerpt") or "")) else "FAIL",
                    {"beforeConfirm": {"recordCount": db_before["recordCount"]},
                     "afterConfirm": {"recordCount": db_after["recordCount"],
                                      "record": db_record,
                                      "sourceRows": db_after["sources"]},
                     "excerptContainsOriginal": "作业通知" in (db_src.get("excerpt") or "")},
                    ["evidence/m3-real/seq2-notice1-saved.png"],
                    "来源 excerpt 由模型原文 + 识别依据/时间原文拼接；name 为编辑后来源名")
                saved_titles.append(edited_title)

            # ---------- 3. notice2 + notice3a 两图联合识别 ----------
            seq = 3
            rec = recognize(page, report, [IMAGES / "notice2.png", IMAGES / "notice3a.png"],
                            REFERENCE, "joint", seq)
            report.data["candidateValues"]["joint"] = {
                "files": rec["files"], "reference": REFERENCE, "callSeq": seq,
                "recognitionOk": rec["ok"], "status": rec["status"], "elapsed": rec["elapsed"],
            }
            if not rec["ok"]:
                report.check("3_joint_two_images", "notice2+notice3a 两图联合识别", "FAIL",
                             {"error": rec["status"]},
                             [f"evidence/m3-real/seq{seq}-joint-error.png"], "真实模型识别失败")
            else:
                info = inspect_candidates(page, report, "seq3-joint")
                report.data["candidateValues"]["joint"].update(info)
                db_joint = summarize_db(read_db(profile))
                report.data["database"]["duringJointCandidates"] = {
                    "recordCount": db_joint["recordCount"]}
                details = info["details"]
                cards = info["cards"]
                card_nums = [card_source_numbers(c) for c in cards]

                def find_card(keyword: str) -> int:
                    for i, c in enumerate(cards):
                        if keyword in (c.get("title") or ""):
                            return i
                    return -1

                # 期望：图片1=大学物理调课(12-19)，图片2=高数A补课(12-14)
                expected_items = [
                    {"keyword": "物理", "expectedDate": "2026-12-19", "expectedInput": 1,
                     "expectedName": "大学物理教学班", "expectedLocation": "教二305"},
                    {"keyword": "高数", "expectedDate": "2026-12-14", "expectedInput": 2,
                     "expectedName": "教务通知群", "expectedLocation": "教三201"},
                ]
                checks = []
                for expected in expected_items:
                    idx = find_card(expected["keyword"])
                    d = details[idx] if 0 <= idx < len(details) else {}
                    card = cards[idx] if 0 <= idx < len(cards) else {}
                    date_seen = (d.get("startLocal") or "")[:10]
                    date_blob = json.dumps({"detail": d, "card": card}, ensure_ascii=False)
                    nums = card_nums[idx] if 0 <= idx < len(card_nums) else []
                    sources = card.get("sources") or []
                    checks.append({
                        "matchedIndex": idx + 1 if idx >= 0 else None,
                        "title": d.get("title"),
                        "kind": d.get("kind"),
                        "expectedDate": expected["expectedDate"],
                        "expectedInput": expected["expectedInput"],
                        "expectedName": expected["expectedName"],
                        "expectedLocation": expected["expectedLocation"],
                        "startDate": d.get("startDate"),
                        "startLocal": d.get("startLocal"),
                        "endLocal": d.get("endLocal"),
                        "startDateMatches": d.get("startDate") == expected["expectedDate"],
                        "startTimeDateMatches": date_seen == expected["expectedDate"],
                        "expectedDatePresent": expected["expectedDate"] in date_blob,
                        "location": d.get("location"),
                        "locationMatches": d.get("location") == expected["expectedLocation"],
                        "sourceInputNumbers": nums,
                        "sourceInputMatches": nums == [expected["expectedInput"]],
                        "sourceHeaders": [source.get("header") for source in sources],
                        "sourceNameMatches": any(expected["expectedName"] in (source.get("header") or "")
                                                 for source in sources),
                        "sourceSlots": d.get("sources"),
                        "card": card,
                    })
                both_recognized = len(cards) == 2 and all(c["matchedIndex"] for c in checks)
                dates_ok = all(c["expectedDatePresent"]
                               and (c["startDateMatches"] or c["startTimeDateMatches"]) for c in checks)
                locations_ok = all(c["locationMatches"] for c in checks)
                names_ok = all(c["sourceNameMatches"] for c in checks)
                source_numbers_ok = all(c["sourceInputMatches"] for c in checks)
                report.check(
                    "3_joint_two_images",
                    "notice2+notice3a 两图联合识别：两项都识别、日期 2026-12-19 / 2026-12-14、地点与来源编号保留",
                    "PASS" if (both_recognized and dates_ok and locations_ok and names_ok
                               and source_numbers_ok) else "FAIL",
                    {"itemCount": len(cards), "items": checks,
                     "titles": [c.get("title") for c in checks],
                     "datesOk": dates_ok, "locationsOk": locations_ok,
                     "sourceNamesOk": names_ok, "sourceNumbersOk": source_numbers_ok,
                     "recordsDuringRecognition": db_joint["recordCount"]},
                    ["evidence/m3-real/seq3-joint-candidates.png",
                     "evidence/m3-real/seq3-joint-edit-1.png",
                     "evidence/m3-real/seq3-joint-edit-2.png"],
                    "多图来源编号：调课应来自图片1，补课应来自图片2；识别不写数据库")
                page.get_by_role("button", name="丢弃全部").click()
                page.wait_for_timeout(300)

            # ---------- 4. notice4 精确到分钟 ----------
            seq = 4
            rec = recognize(page, report, [IMAGES / "notice4.png"], REFERENCE, "notice4", seq)
            report.data["candidateValues"]["notice4"] = {
                "files": rec["files"], "reference": REFERENCE, "callSeq": seq,
                "recognitionOk": rec["ok"], "status": rec["status"], "elapsed": rec["elapsed"],
            }
            if not rec["ok"]:
                report.check("4_notice4_minute_due",
                             "notice4 截止精确到 2026-12-20 23:00 Asia/Shanghai", "FAIL",
                             {"error": rec["status"]},
                             [f"evidence/m3-real/seq{seq}-notice4-error.png"], "真实模型识别失败")
            else:
                info = inspect_candidates(page, report, "seq4-notice4")
                report.data["candidateValues"]["notice4"].update(info)
                d = info["details"][0] if info["details"] else {}
                card = info["cards"][0] if info["cards"] else {}
                converted = verify_local_minute(d.get("dueValue") or "")
                minute_ok = (d.get("duePrecision") == "minute"
                             and converted.get("local") == "2026-12-20 23:00"
                             and converted.get("utc") == "2026-12-20T15:00:00Z")
                report.check(
                    "4_notice4_minute_due",
                    "notice4 报告提交截止：精确到 2026-12-20 23:00（Asia/Shanghai）= 2026-12-20T15:00:00Z",
                    "PASS" if minute_ok else "FAIL",
                    {"title": d.get("title"), "card": card,
                     "duePrecision": d.get("duePrecision"),
                     "dueDatetimeLocal": d.get("dueValue"),
                     "dueRaw": d.get("dueRaw"),
                     "converted": converted,
                     "cardDueLine": next((x for x in card.get("lines", []) if "/" in x), "")},
                    ["evidence/m3-real/seq4-notice4-candidates.png",
                     "evidence/m3-real/seq4-notice4-edit-1.png"],
                    "允许时区呈现差异，但语义日期/时刻须为 2026-12-20 23:00")

                # 第二次确认：精确分钟截止入库 + 总计 2 条
                page.get_by_role("button", name="确认并保存所选事项").click()
                confirm_status = wait_confirm(page)
                try:
                    page.locator('p[role="status"]').first.scroll_into_view_if_needed()
                except Exception:
                    pass
                report.shot(page, "seq4-notice4-saved.png", "notice4 确认保存结果")
                db_final = summarize_db(read_db(profile))
                report.data["database"]["afterNotice4Confirm"] = db_final
                minute_record = next((r for r in db_final["records"]
                                      if (r.get("due") or {}).get("precision") == "minute"), None)
                minute_db_ok = (minute_record is not None
                                and (minute_record.get("due") or {}).get("value") == "2026-12-20T15:00:00Z")
                report.check(
                    "5b_second_save_and_persist",
                    "第二次确认（精确分钟截止）入库，总计 2 条，确认前仍为 1 条",
                    "PASS" if ("已保存 1 项" in confirm_status and len(db_final["records"]) == 2
                               and minute_db_ok) else "FAIL",
                    {"confirmStatus": confirm_status,
                     "previousRecordCount": 1,
                     "recordCount": len(db_final["records"]),
                     "minuteRecord": minute_record,
                     "records": db_final["records"]},
                    ["evidence/m3-real/seq4-notice4-saved.png"],
                    "验证 minute 截止原样持久化为 UTC 2026-12-20T15:00:00Z")
                saved_titles = [r.get("title") for r in db_final["records"] if r.get("title")]

            # ---------- 5c. 重启应用后历史仍可见 ----------
            log("restarting app for persistence check")
            stop(proc, browser, page)
            proc = browser = page = None
            proc, browser, page = launch(pw, profile)
            nav(page, "历史")
            page.get_by_placeholder("标题或描述").wait_for(timeout=15000)
            rows = page.locator("section.prefs button.row")
            history = [t.strip() for t in rows.all_inner_texts()]
            report.shot(page, "history-after-restart.png", "重启后历史列表")
            persisted = summarize_db(read_db(profile))
            detail_text = ""
            if history:
                rows.first.click()
                page.get_by_text("来源摘录").wait_for(timeout=10000)
                detail_text = page.locator("div.form").first.inner_text()
                report.shot(page, "detail-after-restart.png", "重启后事项详情与来源摘录")
            report.data["database"]["afterRestart"] = persisted
            expect_count = len(saved_titles)
            history_ok = len(persisted["records"]) == expect_count and len(history) >= expect_count
            report.check(
                "5c_restart_persistence",
                "重启应用后历史可见、数据库记录仍在",
                "PASS" if (history_ok and detail_text) else "FAIL",
                {"historyRows": history, "expectedTitles": sorted(set(t for t in saved_titles if t)),
                 "recordCount": len(persisted["records"]),
                 "records": persisted["records"], "detailText": detail_text},
                ["evidence/m3-real/history-after-restart.png",
                 "evidence/m3-real/detail-after-restart.png"],
                "重启使用同一隔离 profile，不触碰正式用户目录")
            stop(proc, browser, page)
            proc = browser = page = None

        # ---------- 结论 ----------
        statuses = [c["status"] for c in report.data["checks"].values()]
        fails = [k for k, c in report.data["checks"].items() if c["status"] == "FAIL"]
        report.data["defectAnalysis"] = {
            "failedChecks": fails,
            "noDefectObserved": not fails,
            "classification": "待根据失败项归类：模型输出问题 / 解析规则问题 / UI 问题 / 网络问题",
        }
        report.data["conclusion"] = ("真实模型可用：全部关键检查 PASS" if not fails
                                     else "真实模型存在失败项：" + ", ".join(fails))
        report.data["summary"] = {"total": len(statuses),
                                  "pass": sum(1 for s in statuses if s == "PASS"),
                                  "fail": len(fails),
                                  "observe": sum(1 for s in statuses if s == "观察")}
        return 0 if not fails else 2
    except Exception:
        report.data["fatalError"] = traceback.format_exc()
        report.data["conclusion"] = "验证脚本异常中断，见 fatalError"
        if page is not None:
            report.shot(page, "90-fatal.png", "脚本异常时的页面状态")
        return 1
    finally:
        stop(proc, browser, page)
        report.data["finishedAt"] = now()
        if "summary" not in report.data:
            statuses = [c["status"] for c in report.data["checks"].values()]
            report.data.setdefault("conclusion", "验证中止")
            report.data["summary"] = {"total": len(statuses),
                                      "pass": sum(1 for s in statuses if s == "PASS"),
                                      "fail": sum(1 for s in statuses if s == "FAIL")}
        report.save()
        # 清理临时 profile（含 DPAPI 加密 key 与测试库），避免留痕
        import shutil
        shutil.rmtree(profile, ignore_errors=True)
        report.data["environment"]["profiles"]["isolatedRemoved"] = not profile.exists()
        report.save()
        log("finished: " + str(report.data.get("conclusion")))


if __name__ == "__main__":
    if not EXE.exists():
        raise SystemExit("找不到安装版客户端：" + str(EXE))
    sys.exit(main())
