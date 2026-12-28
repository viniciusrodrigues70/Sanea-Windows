"""run yt-dlp in a separate process so cancellation does not block Flask."""

import json
import sys
import time
from pathlib import Path
from yt_dlp import YoutubeDL

def emit(data):
    print(json.dumps(data), flush=True)

class Quiet:
    def debug(self, msg):
        pass

    def warning(self, msg):
        pass

    def error(self, msg):
        emit({"error": str(msg)[:500]})

def main():
    key, folder = sys.argv[1:]
    last = [0.0]

    def progress(p):
        if p.get("status") == "downloading":
            if (p.get("downloaded_bytes") or 0) > 512 * 1024 * 1024:
                raise ValueError("Vídeo acima de 512 MB")
            now = time.monotonic()
            if now - last[0] < 0.4:
                return
            last[0] = now
            emit(
                {
                    k: p.get(k)
                    for k in (
                        "downloaded_bytes",
                        "total_bytes",
                        "total_bytes_estimate",
                        "speed",
                        "eta",
                    )
                }
            )
        elif p.get("status") == "finished":
            emit({"phase": "processing"})

    import shutil

    node = shutil.which("node", path=str(Path(sys.executable).parent)) or shutil.which(
        "node"
    )
    options = {
        "format": "bv*[height<=1080][ext=mp4][protocol=https]/bv*[height<=1080][ext=webm][protocol=https]",
        "outtmpl": str(Path(folder) / "video.%(ext)s"),
        "noplaylist": True,
        "cachedir": False,
        "quiet": True,
        "no_warnings": True,
        "logger": Quiet(),
        "noprogress": True,
        "progress_hooks": [progress],
        "socket_timeout": 20,
        "retries": 1,
        "max_filesize": 512 * 1024 * 1024,
        "match_filter": lambda info, **kw: (
            None
            if info.get("availability") == "public"
            and not info.get("is_live")
            and not info.get("is_upcoming")
            else "Vídeo não público ou ao vivo"
        ),
    }
    if node:
        options["js_runtimes"] = {"node": {"path": node}}
    try:
        with YoutubeDL(options) as ydl:
            code = ydl.download(["https://www.youtube.com/watch?v=" + key])
        return code
    except Exception as exc:
        emit({"error": str(exc)[:500]})
        return 1

if __name__ == "__main__":
    sys.exit(main())