import io
from pathlib import Path
from threading import BoundedSemaphore

import numpy as np
import onnxruntime as ort
from flask import Flask, abort, render_template, request
from PIL import Image
from tokenizers import Tokenizer

from imagens import photos
from youtube import youtube
from youtube_jobs import jobs_api

app = Flask(__name__, template_folder="static")
app.register_blueprint(photos)
app.register_blueprint(youtube)

app.register_blueprint(jobs_api)
app.config.update(MAX_CONTENT_LENGTH=1500000, TRUSTED_HOSTS=["localhost", "127.0.0.1"])
root = Path(__file__).parent / "model"
options = ort.SessionOptions()
options.intra_op_num_threads = 2
options.inter_op_num_threads = 1


def session(name):
    return ort.InferenceSession(str(root / f"{name}_model_quantized.onnx"), options)


def unit(x):
    return x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-12)


categories = [("Esgoto", "esgoto")]
sewage_descriptions = [
    "raw sewage overflowing from a manhole onto an urban street",
    "an open sewer channel carrying dirty wastewater beside houses",
    "untreated domestic wastewater flowing through an open roadside drain",
    "a broken sewer pipe leaking dark wastewater onto a sidewalk",
    "a close up of sewage spilling out of a street sewer inlet",
]
other_descriptions = [
    "clear rainwater flowing along the curb of a street",
    "a puddle of rainwater reflecting buildings on pavement",
    "a flooded street after heavy rain",
    "clean water spraying from a broken water supply pipe",
    "muddy water in a shallow puddle on a dirt road",
    "a natural muddy river or stream",
    "a clean street with a functioning storm drain",
    "a dry sidewalk and ordinary residential houses",
    "discarded garbage bags and plastic litter on a street",
    "a pothole in broken asphalt pavement",
    "a person talking indoors",
    "a landscape with trees and sky",
    "a blank screen or text on a screen",
]
tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
tokenizer.enable_padding(pad_id=0)
descriptions = sewage_descriptions + other_descriptions
tokens = tokenizer.encode_batch(["a photo of " + text for text in descriptions])
text_features = unit(
    session("text").run(
        None, {"input_ids": np.array([t.ids for t in tokens], dtype=np.int64)}
    )[0]
)
# average the sewage prompts once. keep each alternative separate so the
# strongest competing explanation sets the margin for each frame.
n_positive = len(sewage_descriptions)
positive_feature = unit(text_features[:n_positive].mean(axis=0, keepdims=True))
features = np.concatenate([positive_feature, text_features[n_positive:]], axis=0)
vision = session("vision")

# limit concurrent inference to keep peak memory predictable on a laptop.
analysis_slot = BoundedSemaphore(1)


@app.before_request
def local_only():
    if request.remote_addr not in ("127.0.0.1", "::1"):
        abort(403)
    if request.method == "POST":
        origin = request.headers.get("Origin")
        if (origin and origin != request.host_url.rstrip("/")) or request.headers.get(
            "Sec-Fetch-Site"
        ) not in (None, "same-origin"):
            abort(403)
        if request.headers.get("X-Sanea") != "1":
            abort(403)


@app.after_request
def protect(response):
    response.headers.update(
        {
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "DENY",
            "Cross-Origin-Resource-Policy": "same-origin",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
            "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; media-src 'self' blob:; img-src 'self' blob:; style-src 'self'; script-src 'self'",
        }
    )
    if request.endpoint != "static":
        response.cache_control.no_store = True
    return response


@app.get("/")
def home():
    return render_template("index.html", categories=[c[:2] for c in categories])


@app.post("/analisar")
def analyze():
    if request.mimetype != "image/jpeg":
        abort(415)
    if not analysis_slot.acquire(blocking=False):
        return {"erro": "Já há uma imagem em análise."}, 429
    try:
        return classify(request.get_data(cache=False))
    except (OSError, Image.DecompressionBombError, SyntaxError, ValueError):
        abort(400)
    finally:
        analysis_slot.release()


def classify(data):
    with Image.open(io.BytesIO(data), formats=["JPEG"]) as frame:
        if frame.width * frame.height > 1000000:
            abort(413)
        pixels = (
            np.asarray(
                frame.convert("RGB").resize((224, 224), Image.Resampling.BICUBIC)
            )
            / 255.0
        )
    pixels = (pixels - [0.48145466, 0.4578275, 0.40821073]) / [
        0.26862954,
        0.26130258,
        0.27577711,
    ]
    embedding = unit(
        vision.run(
            None, {"pixel_values": pixels.transpose(2, 0, 1)[None].astype("float32")}
        )[0]
    )
    scores = (embedding @ features.T)[0]
    positive = scores[: len(categories)]
    controls = scores[len(categories) :]
    return dict(
        category=int(positive.argmax()),
        margin=float(positive.max() - controls.max()),
        scores=[float(v) for v in positive],
        margins=[float(v - controls.max()) for v in positive],
    )

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5050, debug=False)