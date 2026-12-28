import hashlib
import pathlib
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent / "model"
BASE = "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523"
FILES = {
    "onnx/text_model_quantized.onnx": "73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a",
    "onnx/vision_model_quantized.onnx": "583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299",
    "tokenizer.json": "f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd",
}


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def main():
    ROOT.mkdir(exist_ok=True)
    for remote, expected in FILES.items():
        target = ROOT / pathlib.PurePosixPath(remote).name
        if target.exists() and digest(target) == expected:
            print("OK", target.name, flush=True)
            continue
        # only replace the cached asset after the complete download passes verification.
        part = target.with_suffix(target.suffix + ".part")
        print("Baixando", target.name, flush=True)
        with (
            urllib.request.urlopen(BASE + "/" + remote, timeout=120) as response,
            part.open("wb") as out,
        ):
            while block := response.read(1024 * 1024):
                out.write(block)
        if digest(part) != expected:
            raise RuntimeError("Verificacao SHA-256 falhou: " + target.name)
        part.replace(target)
    print("Modelos prontos.")


if __name__ == "__main__":
    main()