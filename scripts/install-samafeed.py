#!/usr/bin/env python3
"""Installs SamaFeed in MT4 under Wine (Linux), with the key from your local sama.set.

Run:  curl -fsSL https://raw.githubusercontent.com/ahmadosamah999-maker/sama-alsham-trading/main/scripts/install-samafeed.py | python3

It downloads the latest SamaFeed.mq4 (read-only: it never trades), writes your key into it
ON YOUR COMPUTER ONLY (the key never leaves it, and is never in this repository), copies it to
MQL4/Experts, and compiles it with MetaEditor. Then: Navigator, Refresh, drag it on the chart.
"""

import glob
import os
import re
import subprocess
import sys
import time
import urllib.request

PREFIX = os.environ.get("WINEPREFIX", os.path.expanduser("~/.mt4"))
URL = "https://raw.githubusercontent.com/ahmadosamah999-maker/sama-alsham-trading/main/mql4/SamaFeed.mq4"


def say(msg: str) -> None:
    print(msg, flush=True)


def find_terminal() -> str:
    usual = os.path.join(PREFIX, "drive_c", "Program Files (x86)", "MetaTrader 4", "terminal.exe")
    hits = [usual] if os.path.exists(usual) else glob.glob(os.path.join(PREFIX, "drive_c", "Program Files*", "*", "terminal.exe"))
    if not hits:
        sys.exit("❌ لم أجد MT4 (terminal.exe) داخل " + PREFIX)
    return os.path.dirname(hits[0])


def read_key(mt4: str) -> str:
    # Only where MT4 keeps presets (its own folder and AppData): the whole Wine drive is slow.
    roots = [mt4, os.path.join(PREFIX, "drive_c", "users"), os.path.expanduser("~")]
    paths = []
    for root in roots:
        paths += glob.glob(os.path.join(root, "**", "sama*.set"), recursive=True) if root != os.path.expanduser("~") else glob.glob(os.path.join(root, "*.set"))
    for path in paths:
        raw = open(path, "rb").read()
        text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8", "ignore")
        m = re.search(r"ApiKey=([^\r\n\x00]+)", text)
        if m and len(m.group(1).strip()) >= 16:
            say("🔑 وجدت المفتاح في: " + os.path.basename(path))
            return m.group(1).strip()
    sys.exit("❌ لم أجد ملف sama.set فيه المفتاح. أرسل لي هذه الرسالة.")


def main() -> None:
    mt4 = find_terminal()
    experts = os.path.join(mt4, "MQL4", "Experts")
    os.makedirs(experts, exist_ok=True)
    say("📁 MT4: " + mt4)
    key = read_key(mt4)
    if not re.fullmatch(r"[A-Za-z0-9_\-]+", key):
        sys.exit("❌ المفتاح فيه رموز غير متوقعة. أرسل لي هذه الرسالة.")
    src = urllib.request.urlopen(URL, timeout=30).read().decode("utf-8")
    src, n = re.subn(r'input string ApiKey\s*=\s*"[^"]*";', 'input string ApiKey       = "%s";' % key, src, count=1)
    if n != 1:
        sys.exit("❌ لم أجد سطر المفتاح في SamaFeed. أرسل لي هذه الرسالة.")
    mq4 = os.path.join(experts, "SamaFeed.mq4")
    ex4 = os.path.join(experts, "SamaFeed.ex4")
    with open(mq4, "w", encoding="utf-8", newline="\r\n") as f:
        f.write(src)
    say("✅ نسخت SamaFeed (المفتاح بطول %d) إلى MQL4/Experts" % len(key))

    editor = os.path.join(mt4, "metaeditor.exe")
    if not os.path.exists(editor):
        say("⚠️ لم أجد MetaEditor: افتحه بـ F4 في MT4 واضغط F7 على SamaFeed.")
        return
    before = os.path.getmtime(ex4) if os.path.exists(ex4) else 0
    win_mq4 = "C:" + mq4.split("drive_c", 1)[1].replace("/", "\\")
    say("⚙️ أترجم SamaFeed… (قد يأخذ دقيقة)")
    env = dict(os.environ, WINEPREFIX=PREFIX, WINEDEBUG="-all", LANG="en_US.UTF-8")
    try:
        subprocess.run(["wine", editor, "/compile:" + win_mq4, "/log"], env=env, timeout=120,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception as e:  # noqa: BLE001
        say("⚠️ لم تعمل الترجمة التلقائية (%s)" % e)
    time.sleep(2)
    if os.path.exists(ex4) and os.path.getmtime(ex4) > before:
        say("✅ الترجمة نجحت.")
    else:
        say("⚠️ الترجمة التلقائية لم تكتمل: في MT4 اضغط F4، افتح Experts/SamaFeed.mq4، واضغط F7.")
    say("")
    say("الآن في MT4: Navigator ← Expert Advisors ← زر يمين ← Refresh، ثم اسحب SamaFeed على رسم الذهب،")
    say("أزل علامة Allow live trading، اضغط حسنا، واجعل زر AutoTrading أخضر.")


if __name__ == "__main__":
    main()
