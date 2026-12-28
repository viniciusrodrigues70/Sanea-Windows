# Sanea

Sanea is a local Windows application for collecting video frames that may show exposed sewage or wastewater leaks. It uses CLIP to suggest frames for human review. You choose which images to keep.

The interface is in Brazilian Portuguese. Video analysis and image conversion run on your computer. After setup, local video analysis works offline.

## Run on Windows

Install 64-bit Python 3.12 with the Python launcher. Open PowerShell in the directory containing `app.py` and run these commands one at a time.

```powershell
.\instalar.bat
.\iniciar.bat
```

The installer creates `.venv`, installs the packages in `requirements.txt`, and downloads the [quantized CLIP model and tokenizer](https://huggingface.co/Xenova/clip-vit-base-patch32). It verifies each file against a pinned SHA-256 digest. If a download stops, rerun the installer to reuse verified files.

Open [Sanea](http://localhost:5050) and keep the terminal open. Press **Ctrl+C** to stop the server. On subsequent runs, use only `.\iniciar.bat`.

### Optional YouTube support

Run `.\habilitar-youtube.bat` after installation to install the Node.js runtime in the virtual environment. Restart Sanea before importing a video.

YouTube imports require internet access. The downloader accepts public, non-live videos up to 512 MiB and 1080p, subject to format availability. Sanea asks for confirmation before importing a previously used video ID. Only process videos you have permission to use.

## Collect images

1. Open **Analisar vídeo** and select a local video or paste a public YouTube link.
2. Start with the default two-second interval and medium sensitivity. Select **Iniciar análise**.
3. Under **Revise as imagens**, click a preview to enlarge it. Check the frames you want to keep.
4. Click **Salvar na pasta**. Sanea sends each selected frame to the local server individually. The [Acervo](http://localhost:5050/imagens) page reads the saved files directly from disk.

**Baixar ZIP** is a separate export. It bundles the selected JPEG frames, a CSV index, review data, and a JSON report.

## Interpret the score

The browser samples video frames and can skip near-duplicates before inference. The server compares each image embedding with an average of five sewage descriptions and the highest-scoring alternative, such as rainwater, a muddy stream, or a storm drain.

**Confiança relativa** compares those two scores. A value of 50% means a tie. The percentage is uncalibrated and cannot establish whether water is contaminated. Review the scene and its context before using a frame as a labeled example.

## Local files and privacy

| Location | Contents |
| --- | --- |
| `imagens-pibic-esgotos/` | Selected WebP images named with UUIDs. Created on the first save. |
| `model/` | Downloaded ONNX models and tokenizer. |
| `dados/youtube.sqlite3` | YouTube video IDs and import timestamps for duplicate checks. |
| Browser IndexedDB | Review drafts when **Salvar capturas no navegador** is enabled. |

Pillow checks the image content, applies EXIF orientation, preserves the aspect ratio, and strips metadata before encoding WebP at quality 80. Output fits within 1280 × 1280 pixels. The server accepts one static JPEG, PNG, or WebP per request, up to 10 MiB, 16 megapixels, and 8192 pixels per side.

The archive persists across restarts. Clearing browser drafts leaves archived files intact. The archive has no database. Back up the archive separately before removing the project folder.

The Flask server listens on the loopback interface for local use. Keep private footage and exports out of version control. Removing metadata leaves visible details such as faces and street signs in the image.

## Tests

Run the test suite from the project directory after setup. The tests load the local model and use a temporary image archive.

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -v
```

## Project layout

- `app.py` configures Flask, local request checks, and ONNX inference.
- `imagens.py` validates and converts images and serves the archive.
- `youtube.py`, `youtube_jobs.py`, and `download_worker.py` handle imports, progress, and cancellation.
- `static/` contains the HTML templates, styles, browser logic, fonts, and illustrations.
- `baixar_modelos.py` downloads and verifies the model assets.

## Third-party assets

The bundled ZIP library and fonts retain their original licenses. See [fflate](static/fflate.LICENSE), [Alfa Slab One](static/fonts/AlfaSlabOne-OFL.txt), and [Bad Script](static/fonts/BadScript-OFL.txt).