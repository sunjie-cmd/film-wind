#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""影视风向 · 云端采集管线（GitHub Actions 专用）

与本地版 每日更新.py 的区别：
  · 路径全部相对仓库根目录，无任何硬编码绝对路径
  · 不起打包步骤 —— snapshot.json 就在站点根目录，提交即上线
  · 采集失败时**不改动 snapshot.json**，直接非零退出，线上继续吃旧数据

流程：
  备份旧快照 → 启动采集网关 → 强制聚合 → 校验 → 写入 snapshot.json
退出码：0 成功 / 1 运行故障 / 2 校验不通过（两种情况都保留旧文件）
"""
import datetime
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SNAP = ROOT / "snapshot.json"
BAK = ROOT / "snapshot.prev.json"
GW = ROOT / "scripts" / "data-gateway.js"
PORT = int(os.environ.get("GW_PORT", "8787"))
CST = datetime.timezone(datetime.timedelta(hours=8))

META_KEYS = {"error", "updated_at", "source", "source_url", "note", "captured_date"}

# 校验门槛
MIN_MOVIES = 3
MIN_SHOWS = 3
MAX_EMPTY = 4
CORE_SECTIONS = ["boxoffice", "douban", "weibo", "hongguo", "streaming",
                 "adaptationIP", "insights", "ip", "reports", "flash"]


def log(msg):
    print(f"[{datetime.datetime.now(CST):%m-%d %H:%M:%S}] {msg}", flush=True)


def port_open(port=PORT):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.6)
        return s.connect_ex(("127.0.0.1", port)) == 0


def api(path, timeout=240):
    with urllib.request.urlopen(f"http://127.0.0.1:{PORT}{path}", timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def is_empty(v):
    if not v:
        return True
    if isinstance(v, dict):
        body = {k: x for k, x in v.items() if k not in META_KEYS}
        return not any(body.values())
    return False


def validate(d):
    errs = []
    if not isinstance(d, dict):
        return ["返回体不是 JSON 对象"]

    ga = d.get("generated_at", "")
    try:
        t = datetime.datetime.fromisoformat(str(ga).replace("Z", "+00:00")).astimezone(CST)
        if t.date() != datetime.datetime.now(CST).date():
            errs.append(f"generated_at 不是今天：{t:%Y-%m-%d %H:%M}")
    except Exception:
        errs.append(f"generated_at 无法解析：{ga!r}")

    movies = ((d.get("boxoffice") or {}).get("movies") or [])
    shows = ((d.get("hongguo") or {}).get("shows") or [])
    if len(movies) < MIN_MOVIES:
        errs.append(f"院线影片仅 {len(movies)} 条（需 ≥{MIN_MOVIES}）")
    if len(shows) < MIN_SHOWS:
        errs.append(f"红果榜单仅 {len(shows)} 条（需 ≥{MIN_SHOWS}）")
    if movies and not all(m.get("name") for m in movies):
        errs.append("存在无片名的院线条目")
    if shows and not all(s.get("name") for s in shows):
        errs.append("存在无剧名的榜单条目")

    empty = [k for k in CORE_SECTIONS if is_empty(d.get(k))]
    if len(empty) > MAX_EMPTY:
        errs.append(f"空板块过多（{len(empty)}/10）：{','.join(empty)}")
    return errs


def main():
    if not GW.exists():
        log(f"网关脚本不存在：{GW}")
        return 1
    node = shutil.which("node")
    if not node:
        log("未找到 node 运行时")
        return 1

    old_ga = None
    if SNAP.exists():
        shutil.copy2(SNAP, BAK)
        try:
            old_ga = json.loads(SNAP.read_text(encoding="utf-8")).get("generated_at")
        except Exception:
            pass
        log(f"旧快照已备份（generated_at={old_ga}）")

    proc = None
    if port_open():
        log(f"端口 {PORT} 已有服务，复用")
    else:
        proc = subprocess.Popen([node, str(GW)], cwd=str(GW.parent),
                                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        ready = False
        for _ in range(40):
            if port_open():
                ready = True
                break
            if proc.poll() is not None:
                break
            time.sleep(1)
        if not ready:
            err = ""
            if proc.poll() is not None:
                err = (proc.stderr.read() or b"").decode("utf-8", "ignore")[-500:]
            log(f"网关启动失败：{err or '端口未监听'}")
            return 1

    try:
        health = api("/api/health", 15)
        log(f"网关就绪，上游 {health.get('upstreams')} 个")

        log("强制聚合中（通常 1–2 分钟）…")
        t0 = time.time()
        data = api("/api/dashboard?refresh=1", 300)
        log(f"聚合完成，耗时 {time.time() - t0:.0f}s")

        errs = validate(data)
        if errs:
            log("校验不通过，保留旧快照，不提交：")
            for e in errs:
                log("  · " + e)
            return 2

        movies = ((data.get("boxoffice") or {}).get("movies") or [])
        shows = ((data.get("hongguo") or {}).get("shows") or [])
        ga = data.get("generated_at")
        t = datetime.datetime.fromisoformat(str(ga).replace("Z", "+00:00")).astimezone(CST)

        SNAP.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        log(f"快照已写入：{SNAP.stat().st_size / 1024:.0f} KB")
        log(f"校验通过：院线 {len(movies)} 条 / 榜单 {len(shows)} 条 / 快照时间 {t:%Y-%m-%d %H:%M}")

        # 供 workflow 读取
        out = os.environ.get("GITHUB_OUTPUT")
        if out:
            with open(out, "a", encoding="utf-8") as f:
                f.write(f"stamp={t:%Y-%m-%d %H:%M}\n")
                f.write(f"movies={len(movies)}\n")
                f.write(f"shows={len(shows)}\n")

        changed = (old_ga != ga)
        log(f"generated_at {'有变化' if changed else '未变化'}")
        return 0
    except Exception as e:
        log(f"运行异常：{type(e).__name__}: {e}")
        return 1
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except Exception:
                proc.kill()


if __name__ == "__main__":
    sys.exit(main())
