"""Manage local YouTube downloads, progress updates, and cancellation."""

import atexit
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path
from threading import Event, Lock, Thread, Timer

from flask import Blueprint, request, send_file

from youtube import busy, imported, record_import, video_id

jobs_api = Blueprint("jobs", __name__)
jobs = {}
guard = Lock()


def cleanup():
    now = time.time()
    with guard:
        expired = [
            k
            for k, j in jobs.items()
            if j["state"] in ("ready", "error", "cancelled")
            and now - j["updated"] > 3600
        ]
        for k in expired:
            j = jobs.pop(k)
            shutil.rmtree(j["folder"], ignore_errors=True)


def expire(jid):
    with guard:
        item = jobs.get(jid)
        if not item or item["state"] not in ("ready", "error", "cancelled"):
            return
        delay = 3601 - (time.time() - item["updated"])
        if delay <= 0:
            jobs.pop(jid, None)
            shutil.rmtree(item["folder"], ignore_errors=True)
            return
    timer = Timer(delay, expire, args=(jid,))
    timer.daemon = True
    timer.start()


def timeout_job(j):
    with guard:
        proc = j.get("proc")
        if not proc or proc.poll() is not None:
            return
        j["message"] = "O download passou de 15 minutos. Tente um vídeo mais curto."
    stop(proc)


@atexit.register
def shutdown():
    with guard:
        remaining = list(jobs.values())
    for item in remaining:
        item["cancel"].set()
        if item.get("proc"):
            stop(item["proc"])
        shutil.rmtree(item["folder"], ignore_errors=True)


def worker(j, key):
    deadline = Timer(900, timeout_job, args=(j,))
    deadline.daemon = True
    proc = None
    try:
        if j["cancel"].is_set():
            return
        args = [
            sys.executable,
            "-u",
            str(Path(__file__).with_name("download_worker.py")),
            key,
            j["folder"],
        ]
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        proc = subprocess.Popen(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=flags,
        )
        with guard:
            j["proc"] = proc
        deadline.start()
        if j["cancel"].is_set():
            stop(proc)
        for line in proc.stdout:
            try:
                event = json.loads(line)
            except (ValueError, TypeError):
                continue
            if not isinstance(event, dict):
                continue
            with guard:
                if "error" in event:
                    j["message"] = (
                        "Não consegui baixar o vídeo. Confira se ele é público e tem até 512 MB."
                    )
                else:
                    j["progress"].update(event)
                    j["state"] = (
                        "processing"
                        if event.get("phase") == "processing"
                        else "downloading"
                    )
                j["updated"] = time.time()
        code = proc.wait()
        proc.stdout.close()
        with guard:
            if j["cancel"].is_set():
                j["state"] = "cancelled"
            else:
                files = [
                    p
                    for p in Path(j["folder"]).glob("video.*")
                    if p.suffix in (".mp4", ".webm")
                    and 0 < p.stat().st_size <= 536870912
                ]
                if code == 0 and files:
                    record_import(key)
                    j["file"] = str(files[0])
                    j["state"] = "ready"
                else:
                    j["state"] = "error"
                    j.setdefault(
                        "message",
                        "Não foi possível baixar. Confira o vídeo e a conexão.",
                    )
    except Exception as exc:
        with guard:
            j["state"] = "cancelled" if j["cancel"].is_set() else "error"
            j["message"] = "O download falhou. Confira a conexão e tente novamente."
    finally:
        deadline.cancel()
        if proc is not None and proc.poll() is None:
            stop(proc)
        with guard:
            if j["cancel"].is_set() and j["state"] != "ready":
                j["state"] = "cancelled"
            j["proc"] = None
            j["updated"] = time.time()
        if j["state"] != "ready":
            shutil.rmtree(j["folder"], ignore_errors=True)
        busy.release()
        expire(j["id"])


def stop(proc):
    if proc.poll() is not None:
        return
    try:
        if sys.platform == "win32":
            subprocess.run(
                [
                    str(Path(os.environ["SystemRoot"]) / "System32" / "taskkill.exe"),
                    "/PID",
                    str(proc.pid),
                    "/T",
                    "/F",
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            if proc.poll() is None:
                proc.kill()
        else:
            proc.terminate()
    except (OSError, subprocess.TimeoutExpired):
        proc.kill()


@jobs_api.post("/youtube/jobs")
def begin():
    cleanup()
    body = request.get_json(silent=True)
    key = video_id(body.get("url")) if isinstance(body, dict) else None
    if not key:
        return {"erro": "Link inválido."}, 400
    if not busy.acquire(blocking=False):
        return {"erro": "Outro download está em andamento."}, 409
    try:
        if imported(key) and body.get("confirmar_reimportacao") is not True:
            busy.release()
            return {
                "erro": "Este vídeo já foi importado.",
                "confirmacao_necessaria": True,
            }, 409
        j = {
            "state": "starting",
            "progress": {},
            "cancel": Event(),
            "proc": None,
            "folder": tempfile.mkdtemp(prefix="sanea-job-"),
            "updated": time.time(),
        }
        jid = uuid.uuid4().hex
        j["id"] = jid
        with guard:
            jobs[jid] = j
        Thread(target=worker, args=(j, key), daemon=True).start()
        return {"id": jid}, 202
    except Exception:
        busy.release()
        raise


@jobs_api.get("/youtube/jobs/<jid>")
def status(jid):
    with guard:
        j = jobs.get(jid)
        if not j:
            return {"erro": "Tarefa não encontrada."}, 404
        return {
            "state": j["state"],
            "progress": j["progress"],
            "message": j.get("message"),
        }


@jobs_api.post("/youtube/jobs/<jid>/cancel")
def cancel(jid):
    with guard:
        j = jobs.get(jid)
        if not j:
            return {"erro": "Tarefa não encontrada."}, 404
        if j["state"] in ("ready", "error", "cancelled"):
            return {"state": j["state"]}
        j["cancel"].set()
        proc = j["proc"]
    if proc:
        stop(proc)
    return {"state": "cancelling"}


@jobs_api.get("/youtube/jobs/<jid>/file")
def result(jid):
    with guard:
        j = jobs.get(jid)
        if not j or j["state"] != "ready":
            return {"erro": "Vídeo indisponível."}, 404
        j["updated"] = time.time()
        path = Path(j["file"])
    response = send_file(path, mimetype="video/" + path.suffix[1:], conditional=False)
    response.cache_control.no_store = True
    return response