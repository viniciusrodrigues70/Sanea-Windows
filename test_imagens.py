import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import UUID

from PIL import Image
import imagens
from app import app


def sample(fmt="PNG", size=(50, 30), **kwargs):
    out = BytesIO()
    Image.new("RGB", size, "teal").save(out, fmt, **kwargs)
    out.seek(0)
    return out


class UploadTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "acervo"
        self.enterContext(patch.object(imagens, "DEST", self.path))
        self.c = app.test_client()

    def post(self, file):
        response = self.c.post(
            "/imagens", data={"imagem": file}, headers={"X-Sanea": "1"}
        )
        response.request.environ["wsgi.input"].close()
        return response

    def test_formats(self):
        for ext, fmt in [
            ("png", "PNG"),
            ("JPG", "JPEG"),
            ("jpeg", "JPEG"),
            ("webp", "WEBP"),
        ]:
            r = self.post((sample(fmt), "../../arquivo." + ext))
            self.assertEqual(r.status_code, 201, r.data)
            p = self.path / r.json["arquivo"]
            self.assertEqual(UUID(p.stem).version, 4)
            self.assertEqual(p.suffix, ".webp")
            with Image.open(p) as im:
                self.assertEqual(im.format, "WEBP")
                self.assertEqual(im.size, (50, 30))
        self.assertEqual(len(list(self.path.iterdir())), 4)

    def test_exif(self):
        exif = Image.Exif()
        exif[274] = 6
        exif[315] = "autor"
        r = self.post(
            (
                sample("JPEG", (2000, 1000), exif=exif, icc_profile=b"metadata"),
                "foto.jpg",
            )
        )
        self.assertEqual(r.status_code, 201, r.data)
        with Image.open(self.path / r.json["arquivo"]) as im:
            self.assertEqual(im.size, (640, 1280))
            self.assertFalse(im.getexif())
            self.assertNotIn("icc_profile", im.info)

    def test_bad_content(self):
        for data in [
            (BytesIO(b"x"), "x.jpg"),
            (sample(), "x.jpg"),
            (sample("GIF"), "x.png"),
            (sample(), "x.bmp"),
            (BytesIO(sample().getvalue()[:35]), "x.png"),
        ]:
            self.assertEqual(self.post(data).status_code, 415)
        self.assertFalse(self.path.exists())

    def test_multiple(self):
        self.assertEqual(
            self.post([(sample(), "1.png"), (sample(), "2.png")]).status_code, 400
        )
        self.assertFalse(self.path.exists())

    def test_limits(self):
        self.assertEqual(self.post((sample(size=(8193, 2)), "x.png")).status_code, 413)
        self.assertEqual(
            self.post((BytesIO(b"x" * (imagens.LIMIT + 1)), "x.jpg")).status_code, 413
        )
        self.assertFalse(self.path.exists())
        exact = sample().getvalue().ljust(imagens.LIMIT, b"\0")
        self.assertEqual(self.post((BytesIO(exact), "x.png")).status_code, 201)

    def test_local(self):
        self.assertEqual(self.c.get("/imagens").status_code, 200)
        self.assertEqual(self.c.post("/imagens").status_code, 403)
        self.assertEqual(
            self.c.get(
                "/imagens", environ_overrides={"REMOTE_ADDR": "10.1.1.1"}
            ).status_code,
            403,
        )
        self.assertEqual(
            self.c.post(
                "/imagens", headers={"X-Sanea": "1", "Origin": "https://example.org"}
            ).status_code,
            403,
        )

if __name__ == "__main__":
    unittest.main()