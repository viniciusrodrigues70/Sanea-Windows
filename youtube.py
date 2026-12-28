import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock
from urllib.parse import parse_qs, urlsplit

from flask import Blueprint, request

youtube = Blueprint("youtube", __name__)
busy = Lock()

HISTORY = Path(__file__).resolve().parent / "dados" / "youtube.sqlite3"


def history_db():
    HISTORY.parent.mkdir(exist_ok=True)
    db = sqlite3.connect(HISTORY, timeout=10)
    db.execute(
        "CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, imported TEXT NOT NULL)"
    )
    return db


def imported(key):
    with closing(history_db()) as db:
        return (
            db.execute("SELECT 1 FROM videos WHERE id = ?", (key,)).fetchone()
            is not None
        )


def record_import(key):
    with closing(history_db()) as db:
        with db:
            db.execute(
                "INSERT OR REPLACE INTO videos VALUES (?, ?)",
                (key, datetime.now(timezone.utc).isoformat()),
            )


@youtube.get("/youtube/history")
def history():
    with closing(history_db()) as db:
        rows = db.execute(
            "SELECT id, imported FROM videos ORDER BY imported DESC LIMIT 50"
        ).fetchall()
    return {"videos": [{"id": key, "imported": date} for key, date in rows]}


@youtube.post("/youtube/check")
def check():
    body = request.get_json(silent=True)
    key = video_id(body.get("url")) if isinstance(body, dict) else None
    if not key:
        return {"erro": "Cole um link válido do YouTube."}, 400
    return {"imported": imported(key)}


def video_id(value):
    """Normalize supported YouTube URLs to one ID for duplicate checks."""
    if not isinstance(value, str) or len(value) > 2048:
        return None
    try:
        url = urlsplit(value.strip())
    except ValueError:
        return None
    if url.scheme not in ("https", "http"):
        return None
    host = url.netloc.lower()
    if host == "youtu.be":
        key = url.path.removeprefix("/")
    elif host in (
        "www.youtube.com",
        "youtube.com",
        "m.youtube.com",
        "music.youtube.com",
    ):
        if url.path == "/watch":
            key = parse_qs(url.query).get("v", [""])[0]
        elif url.path.startswith(("/shorts/", "/embed/", "/live/")):
            key = url.path.split("/", 2)[-1]
        else:
            return None
    else:
        return None
    return key if re.fullmatch(r"[a-zA-Z0-9_-]{11}", key) else None