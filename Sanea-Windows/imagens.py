"""Validate selected frames and store metadata-free WebP images."""

from io import BytesIO
from pathlib import Path
from threading import BoundedSemaphore
from uuid import uuid4

from flask import Blueprint, render_template, request, abort, send_file
from PIL import Image, ImageOps
from werkzeug.exceptions import RequestEntityTooLarge

photos = Blueprint("photos", __name__)
DEST = Path(__file__).resolve().parent / "imagens-pibic-esgotos"
LIMIT = 10 * 1024 * 1024
FORMATS = {".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".webp": "WEBP"}
slot = BoundedSemaphore(1)


@photos.get("/imagens")
def page():
    number = max(1, request.args.get("pagina", 1, type=int))
    entries = sorted(
        (f for f in DEST.glob("*.webp") if valid_photo(f)),
        key=lambda f: f.stat().st_mtime_ns,
        reverse=True,
    )
    pages = max(1, (len(entries) + 11) // 12)
    number = min(number, pages)
    return render_template(
        "imagens.html",
        total=len(entries),
        page=number,
        pages=pages,
        files=[f.stem for f in entries[(number - 1) * 12 : number * 12]],
    )


def valid_photo(path):
    from uuid import UUID

    try:
        return (
            str(UUID(path.stem)) == path.stem
            and not path.is_symlink()
            and path.is_file()
        )
    except ValueError:
        return False


@photos.get("/imagens/<uuid:uid>.webp")
def photo(uid):
    path = DEST / f"{uid}.webp"
    if not valid_photo(path):
        abort(404)
    return send_file(path, mimetype="image/webp")


def convert(data, expected):
    with Image.open(BytesIO(data), formats=[expected]) as probe:
        if max(probe.size) > 8192 or probe.width * probe.height > 16_000_000:
            raise RequestEntityTooLarge()
        if getattr(probe, "is_animated", False):
            raise ValueError()
        # Pillow requires a fresh image handle after verify() before decoding pixels.
        probe.verify()
    with Image.open(BytesIO(data), formats=[expected]) as image:
        image.load()
        ImageOps.exif_transpose(image, in_place=True)
        mode = "RGBA" if image.has_transparency_data else "RGB"
        if image.mode != mode:
            image = image.convert(mode)
        image.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
        image.info.clear()
        output = BytesIO()
        image.save(output, "WEBP", quality=80)
        return output.getvalue(), image.size


@photos.post("/imagens")
def upload():
    if request.mimetype != "multipart/form-data":
        return {"erro": "Escolha uma imagem para enviar."}, 415
    if not slot.acquire(blocking=False):
        return {
            "erro": "Já estou salvando outra imagem. Tente de novo em instantes."
        }, 429
    try:
        # Allow multipart overhead here and enforce the exact file limit on the stream.
        request.max_content_length = LIMIT + 64 * 1024
        request.max_form_parts = 2
        files = list(request.files.items(multi=True))
        if len(files) != 1 or files[0][0] != "imagem" or request.form:
            return {"erro": "Envie só uma imagem por vez."}, 400
        file = files[0][1]
        expected = FORMATS.get(Path(file.filename or "").suffix.lower())
        if not expected:
            return {"erro": "Use JPG, JPEG, PNG ou WebP."}, 415
        data = file.stream.read(LIMIT + 1)
        if len(data) > LIMIT:
            raise RequestEntityTooLarge()
        try:
            encoded, (width, height) = convert(data, expected)
        except (Image.DecompressionBombError, RequestEntityTooLarge):
            return {
                "erro": "Use uma imagem de até 16 megapixels e até 8.192 pixels por lado."
            }, 413
        except (OSError, ValueError, SyntaxError, EOFError, OverflowError):
            return {
                "erro": "Confira se a foto abre normalmente, é estática e tem a extensão correta."
            }, 415
        name = f"{uuid4()}.webp"
        target = DEST / name
        try:
            DEST.mkdir(exist_ok=True)
            with target.open("xb") as out:
                try:
                    out.write(encoded)
                    out.flush()
                except OSError:
                    out.close()
                    target.unlink(missing_ok=True)
                    raise
        except OSError:
            return {
                "erro": "Não consegui salvar. Confira o espaço e a permissão da pasta."
            }, 500
        return {
            "arquivo": name,
            "largura": width,
            "altura": height,
            "bytes": len(encoded),
        }, 201
    except RequestEntityTooLarge:
        return {"erro": "Envie uma única imagem de até 10 MB."}, 413
    finally:
        slot.release()
