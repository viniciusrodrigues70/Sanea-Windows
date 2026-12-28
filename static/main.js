function localFetch(path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("X-Sanea", "1");

  return fetch(path, {
    ...options,
    headers,
    mode: "same-origin",
    redirect: "error",
  });
}

const $ = (id) => document.getElementById(id);

const video = $("video"),
  start = $("start"),
  file = $("file"),
  drop = $("drop");

const statusLine = $("status"),
  progress = $("analysisProgress");

const classes = JSON.parse($("classes").textContent);
const categories = classes.map((c) => c[0]),
  slugs = classes.map((c) => c[1]);

let running = false,
  cancel = false,
  importing = false,
  shots = [],
  stats = null;

const thumb = document.createElement("canvas");
thumb.width = thumb.height = 16;
const tiny = thumb.getContext("2d", { willReadFrequently: true });

// keep review drafts as blobs in IndexedDB. Only explicit saves reach the archive.
function dbOpen() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("sanea-esgoto-revisao", 1);

    r.onupgradeneeded = () => r.result.createObjectStore("data");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function dbOp(mode, action) {
  const db = await dbOpen();

  return new Promise((resolve, reject) => {
    const tx = db.transaction("data", mode);
    let result;

    const r = action(tx.objectStore("data"));
    if (r)
      r.onsuccess = () => {
        result = r.result;
      };

    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };

    tx.onerror = tx.onabort = () => {
      db.close();
      reject(tx.error || Error("Armazenamento indisponível"));
    };
  });
}

let saveWarning = false;

async function persist(action) {
  try {
    await action();
  } catch (e) {
    if (!saveWarning) {
      saveWarning = true;
      statusLine.textContent =
        "Não foi possível guardar o progresso no navegador. Baixe o ZIP ao terminar.";
    }
  }
}

let saving = false;

const archive = $("archive"),
  message = $("archiveMessage");

function refresh() {
  $("count").textContent = "(" + shots.length + ")";

  const selected = shots.filter((s) => s.check.checked);
  const pending = selected.filter((s) => !s.archived).length;

  $("save").disabled = saving || !selected.length;

  archive.disabled = saving || running || !pending;
  archive.textContent = saving
    ? "Salvando…"
    : "Salvar na pasta (" + pending + ")";

  $("toggleShots").disabled = saving || !shots.length;
  $("toggleShots").textContent =
    selected.length === shots.length && shots.length
      ? "Desmarcar todas"
      : "Selecionar todas";
}

$("toggleShots").onclick = () => {
  const checked = shots.some((s) => !s.check.checked);
  for (const s of shots) s.check.checked = checked;

  refresh();
  report();

  if ($("checkpoint").checked)
    persist(() =>
      dbOp("readwrite", (store) => {
        for (const s of shots) store.put(snapshot(s), "shot:" + s.t);
      }),
    );
};

archive.onclick = async () => {
  if (saving || running) return;

  const queue = shots.filter((s) => s.check.checked && !s.archived);
  if (!queue.length) return;

  saving = true;
  refresh();

  const locked = [
    $("restore"),
    $("forget"),
    $("checkpoint"),
    ...shots.map((s) => s.check),
  ];
  locked.forEach((c) => (c.disabled = true));

  let saved = 0;

  try {
    // send one frame at a time so Pillow never has to decode the whole batch.
    for (const [i, s] of queue.entries()) {
      message.textContent = "Salvando " + (i + 1) + " de " + queue.length + "…";

      const body = new FormData();
      body.append("imagem", s.blob, "captura.jpg");

      try {
        const res = await localFetch("/imagens", { method: "POST", body });
        const data = await res.json();
        if (!res.ok) throw Error(data.erro || "Tente novamente.");

        s.archived = true;
        s.badge.textContent = "✓ Salva na pasta";
        saved++;

        if ($("checkpoint").checked) await saveShot(s);
      } catch (e) {
        s.badge.textContent = "Falha ao salvar. " + e.message;
      }
    }

    message.textContent =
      saved === queue.length
        ? (saved === 1 ? "1 imagem salva" : " " + saved + " imagens salvas") +
          " em imagens-pibic-esgotos."
        : saved +
          " de " +
          queue.length +
          " salvas. Confira os avisos nas imagens e tente novamente.";
  } finally {
    saving = false;
    locked.forEach((c) => (c.disabled = false));
    refresh();
  }
};

function clearShots() {
  message.textContent = "";
  shots.forEach((s) => URL.revokeObjectURL(s.url));
  shots = [];
  $("gallery").replaceChildren();
  refresh();
}

function snapshot(s) {
  return {
    blob: s.blob,
    t: s.t,
    category: 0,
    extra: [],
    selected: s.check.checked,
    archived: s.archived,
    scores: s.scores,
    margin: s.margin,
    original: 0,
  };
}

function saveShot(s) {
  return persist(() =>
    dbOp("readwrite", (store) => store.put(snapshot(s), "shot:" + s.t)),
  );
}

function report() {
  if (!stats) return;

  const counts = categories.map(
    (c, i) =>
      c +
      ": " +
      shots.filter(
        (s) =>
          s.check.checked &&
          (Number(s.select.value) === i || s.extra().includes(i)),
      ).length,
  );

  const corrections = shots.filter(
    (s) => Number(s.select.value) !== s.original,
  ).length;

  $("summary").textContent =
    "Analisados: " +
    stats.analyzed +
    " · Repetidos descartados: " +
    stats.duplicates +
    " · Abaixo do limite: " +
    stats.rejected +
    " · Correções: " +
    corrections +
    " · Tempo: " +
    Math.round(stats.elapsed || 0) +
    " s | " +
    counts.join(" · ");
}

function loadVideo(f) {
  if (!f || running || importing) return;

  $("feedback").hidden = true;
  start.disabled = true;

  if (video.src.startsWith("blob:")) URL.revokeObjectURL(video.src);
  video.src = URL.createObjectURL(f);

  $("filename").textContent = f.name;
  $("filename").hidden = video.hidden = $("change").hidden = false;
  drop.hidden = true;
  statusLine.textContent = "Carregando vídeo…";
}

file.onchange = () => {
  loadVideo(file.files[0]);
  file.value = "";
};

$("change").onclick = () => file.click();

drop.onkeydown = (e) => {
  if (e.key === "Enter") file.click();
};

drop.ondragover = (e) => e.preventDefault();

drop.ondrop = (e) => {
  e.preventDefault();
  loadVideo(e.dataTransfer.files[0]);
};

video.onloadeddata = () => {
  start.disabled = !Number.isFinite(video.duration) || !video.videoWidth;
  statusLine.textContent = start.disabled
    ? "Esse vídeo está sem duração definida. Tente outro arquivo."
    : "Vídeo pronto! Agora você pode iniciar a análise.";
};

video.onerror = () => {
  start.disabled = true;
  statusLine.textContent =
    "O navegador não conseguiu abrir o vídeo. Tente um MP4 com vídeo H.264.";
};

function seek(t) {
  return new Promise((resolve, reject) => {
    if (Math.abs(video.currentTime - t) < 0.0001 && video.readyState >= 2) {
      resolve();
      return;
    }

    const timeout = setTimeout(() => {
      video.onseeked = null;
      reject(Error("Falha ao avançar o vídeo."));
    }, 15000);

    video.onseeked = () => {
      clearTimeout(timeout);
      video.onseeked = null;
      resolve();
    };

    video.currentTime = t;
  });
}

function* sampleTimes(duration, step, refine) {
  for (let t = 0; t < duration; t += step) {
    yield t;
    if (refine() && t + step / 2 < duration) yield t + step / 2;
  }
}

function jpeg(canvas, quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(Error("Falha na captura."))),
      "image/jpeg",
      quality,
    ),
  );
}

// pairwise softmax against the strongest alternative. this review score is
// not a calibrated probability of sewage contamination.
function relativeConfidence(margin) {
  return Math.round(1000 / (1 + Math.exp(-100 * margin))) / 10;
}

function appendShot(
  blob,
  t,
  category,
  scores = [],
  margin = 0,
  restored = null,
) {
  const node = document.createElement("article");
  node.innerHTML =
    '<img loading="lazy"><label><input type="checkbox" class="keep"> Selecionar <span></span></label><div class="score"></div><small>Categoria · Esgoto</small>';

  const img = node.querySelector("img"),
    check = node.querySelector(".keep"),
    score = node.querySelector(".score");

  const pct = relativeConfidence(margin);
  const level = pct >= 80 ? "forte" : pct >= 60 ? "moderado" : "fraco";
  score.classList.add(level);

  const title = document.createElement("div");
  title.className = "score-head";

  const value = document.createElement("strong");
  value.textContent =
    pct > 99 ? " >99%" : pct < 1 ? "<1%" : pct.toLocaleString("pt-BR") + "%";
  title.append("Confiança relativa", value);

  const track = document.createElement("div");
  track.className = "score-track";

  const bar = document.createElement("i");
  bar.style.width = pct + "%";
  track.append(bar);

  const note = document.createElement("small");
  note.textContent =
    pct < 50
      ? "Outra explicação combina mais com a cena."
      : pct < 60
        ? "Quase empate. Confira com atenção."
        : pct < 80
          ? "A IA vê sinais de esgoto. Confira a imagem."
          : "A cena lembra esgoto. Confira antes de usar.";

  score.append(title, track, note);

  img.src = URL.createObjectURL(blob);
  img.alt = "Captura para revisão de esgoto";
  img.tabIndex = 0;
  img.setAttribute("role", "button");
  img.setAttribute("aria-label", "Ampliar imagem em outra aba");

  img.onkeydown = (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      img.click();
    }
  };

  img.onclick = () => window.open(img.src, "_blank", "noopener");

  node.querySelector("span").textContent =
    " · " + Math.floor(t / 60) + " min " + (t % 60).toFixed(1) + " s";

  check.checked =
    restored?.archived !== undefined && restored.selected === true;

  const badge = node.lastElementChild;
  const archived = restored?.archived === true;
  badge.textContent = archived ? "✓ Salva na pasta" : "";

  const select = { value: "0" };
  const s = {
    blob,
    t,
    select,
    check,
    archived,
    badge,
    url: img.src,
    scores,
    margin,
    original: 0,
    extra: () => [],
  };

  check.onchange = () => {
    refresh();
    report();
    if ($("checkpoint").checked) saveShot(s);
  };

  $("gallery").append(node);
  shots.push(s);
  refresh();

  return s;
}

async function clearCheckpoint() {
  await persist(() => dbOp("readwrite", (store) => store.clear()));
}

$("restore").onclick = async () => {
  if (running) return;

  try {
    const values = await dbOp("readonly", (store) => store.getAll());

    const saved = values
      .filter(
        (v) =>
          v &&
          v.blob instanceof Blob &&
          v.blob.type === "image/jpeg" &&
          Number.isFinite(v.t) &&
          v.t >= 0 &&
          Number.isFinite(v.margin),
      )
      .sort((a, b) => a.t - b.t);

    if (!saved.length) {
      statusLine.textContent = "Nenhuma captura salva neste navegador.";
      return;
    }

    if (shots.length && !confirm("Substituir as capturas atuais pelas salvas?"))
      return;

    clearShots();
    stats = null;

    saved.forEach((v) =>
      appendShot(v.blob, v.t, v.category, v.scores, v.margin, v),
    );

    $("summary").textContent = "Capturas recuperadas: " + saved.length;
    statusLine.textContent =
      "Imagens recuperadas! Confira as capturas e escolha quais salvar.";
  } catch (e) {
    statusLine.textContent = "Falha ao recuperar capturas: " + e.message;
  }
};

$("forget").onclick = async () => {
  if (running) return;

  if (confirm("Apagar as capturas guardadas no navegador?"))
    await clearCheckpoint();
};

start.onclick = async () => {
  if (saving) {
    message.textContent = "Espere terminar de salvar as imagens.";
    return;
  }

  if (running) {
    cancel = true;
    return;
  }

  if (shots.length && !confirm("Substituir as capturas atuais?")) return;

  clearShots();
  running = true;
  cancel = false;
  saveWarning = false;

  if ($("checkpoint").checked) await clearCheckpoint();

  video.pause();
  video.controls = false;
  start.textContent = "Interromper análise";

  const controls = [
    "interval",
    "threshold",
    "dedup",
    "marks",
    "change",
    "file",
    "link",
    "import",
    "checkpoint",
    "restore",
    "forget",
    "adaptive",
  ].map($);
  controls.forEach((c) => (c.disabled = true));

  const step = Number($("interval").value),
    threshold = Number($("threshold").value);

  const canvas = document.createElement("canvas"),
    full = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  let previous = null;
  const began = performance.now();

  stats = { analyzed: 0, duplicates: 0, rejected: 0, elapsed: 0 };

  progress.hidden = false;
  progress.max = Math.ceil(video.duration / step);
  progress.value = 0;

  try {
    statusLine.textContent = "Preparando a análise…";

    const getCrop = $("marks").checked
      ? await prepararDetector(video, seek, () => cancel)
      : () => null;

    let hit = false,
      sampled = 0;

    for (const t of sampleTimes(
      video.duration,
      step,
      () => $("adaptive").checked && hit,
    )) {
      if (cancel) break;

      hit = false;
      sampled++;
      progress.max = Math.max(progress.max, sampled);
      statusLine.textContent = "Analisando quadro " + sampled;

      await seek(t);

      const region = getCrop() || [0, 0, video.videoWidth, video.videoHeight];
      const [x, y, w, h] = region;

      // preserve source resolution for accepted frames while scoring smaller previews.
      const scale = Math.min(1, 480 / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * scale)),
        ch = Math.max(1, Math.round(h * scale));

      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      ctx.drawImage(video, x, y, w, h, 0, 0, cw, ch);

      // compare 16 x 16 luminance samples before paying the cost of inference.
      tiny.drawImage(canvas, 0, 0, 16, 16);
      const rgba = tiny.getImageData(0, 0, 16, 16).data;
      const gray = new Uint8Array(256);

      for (let i = 0; i < 256; i++)
        gray[i] = (rgba[4 * i] + 2 * rgba[4 * i + 1] + rgba[4 * i + 2]) / 4;

      if ($("dedup").checked && previous) {
        let diff = 0;
        for (let i = 0; i < 256; i++) diff += Math.abs(gray[i] - previous[i]);

        if (diff / 256 < 10) {
          stats.duplicates++;
          progress.value++;
          continue;
        }
      }

      const res = await localFetch("/analisar", {
        method: "POST",
        body: await jpeg(canvas, 0.88),
      });

      if (!res.ok)
        throw Error(
          res.status === 429
            ? "Já há uma análise em outra aba."
            : "Não consegui analisar esta imagem.",
        );

      const { category, margin, scores, margins } = await res.json();
      stats.analyzed++;
      progress.value++;

      if (margin < threshold) {
        stats.rejected++;
        continue;
      }

      previous = gray;
      hit = true;

      full.width = w;
      full.height = h;
      full.getContext("2d").drawImage(video, x, y, w, h, 0, 0, w, h);

      const s = appendShot(await jpeg(full, 0.95), t, category, scores, margin);
      if ($("checkpoint").checked) await saveShot(s);

      stats.elapsed = (performance.now() - began) / 1000;
      report();
    }

    statusLine.textContent =
      (cancel ? "Análise interrompida. " : "Análise concluída. ") +
      (shots.length
        ? "Marque as capturas que quer salvar na pasta."
        : "Nenhuma imagem foi selecionada. Tente aumentar a sensibilidade.");
  } catch (e) {
    statusLine.textContent = "Análise interrompida. " + e.message;
  } finally {
    running = false;
    refresh();
    stats.elapsed = (performance.now() - began) / 1000;
    report();
    progress.hidden = true;
    video.controls = true;
    controls.forEach((c) => (c.disabled = false));
    start.textContent = "▷　Iniciar análise";
  }
};

$("save").onclick = async () => {
  const button = $("save");
  button.disabled = true;

  try {
    const files = {};
    let csv =
      "arquivo,segundos,categoria,categoria_sugerida,margem,confianca_relativa_pct\n";
    const review = [];

    for (const s of shots.filter((x) => x.check.checked)) {
      const ids = [Number(s.select.value), ...s.extra()];
      const name = slugs[ids[0]] + "_" + s.t + "s.jpg";
      const bytes = new Uint8Array(await s.blob.arrayBuffer());

      for (const i of ids) {
        const path = slugs[i] + "/" + name;
        files[path] = bytes;
        csv +=
          path +
          "," +
          s.t +
          "," +
          slugs[i] +
          "," +
          slugs[s.original] +
          "," +
          s.margin.toFixed(5) +
          "," +
          relativeConfidence(s.margin) +
          "\n";
      }

      review.push({
        segundos: s.t,
        sugerida: slugs[s.original],
        categorias: ids.map((i) => slugs[i]),
        similaridades: s.scores,
        margem: s.margin,
        confianca_relativa_pct: relativeConfidence(s.margin),
      });
    }

    files["capturas.csv"] = fflate.strToU8(csv);
    files["revisao.json"] = fflate.strToU8(JSON.stringify(review, null, 2));
    files["relatorio.json"] = fflate.strToU8(
      JSON.stringify(
        { estatisticas: stats, capturasSelecionadas: review.length },
        null,
        2,
      ),
    );

    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([fflate.zipSync(files, { level: 0 })], {
        type: "application/zip",
      }),
    );
    link.download = "sanea.zip";
    link.click();

    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  } catch (e) {
    statusLine.textContent = "Não foi possível criar o ZIP: " + e.message;
  } finally {
    refresh();
  }
};

async function refreshHistory() {
  const list = $("history");

  try {
    const res = await localFetch("/youtube/history");
    if (!res.ok) throw Error();

    const { videos } = await res.json();
    list.replaceChildren();

    if (!videos.length) {
      const li = document.createElement("li");
      li.textContent = "Você ainda não importou nenhum vídeo.";
      list.append(li);
    }

    for (const v of videos) {
      const li = document.createElement("li"),
        a = document.createElement("a");

      a.href = "https://www.youtube.com/watch?v=" + encodeURIComponent(v.id);
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = v.id;

      li.append(
        a,
        document.createTextNode(
          " · " + new Date(v.imported).toLocaleDateString("pt-BR"),
        ),
      );
      list.append(li);
    }
  } catch {
    list.textContent = "Não foi possível abrir o histórico agora.";
  }
}

refreshHistory();

let activeJob = null,
  cancelled = false,
  transferController = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sizeText(n) {
  if (!Number.isFinite(n) || n <= 0) return "—";

  return n >= 1048576
    ? (n / 1048576).toFixed(1) + " MB"
    : (n / 1024).toFixed(0) + " KB";
}

function timeText(n) {
  if (!Number.isFinite(n) || n < 0) return "—";

  return Math.floor(n / 60) + " min " + Math.ceil(n % 60) + " s";
}

function showProgress(done, total, speed, eta, phase) {
  const bar = $("downloadProgress"),
    text = $("downloadDetail");

  if (total > 0) {
    bar.max = total;
    bar.value = Math.min(done || 0, total);
  } else bar.removeAttribute("value");

  const pct =
    total > 0
      ? " · " + Math.min(100, Math.floor((100 * (done || 0)) / total)) + "%"
      : "";

  text.textContent =
    phase +
    pct +
    " · " +
    sizeText(done) +
    " / " +
    sizeText(total) +
    " · " +
    sizeText(speed) +
    "/s · Restante: " +
    timeText(eta);
}

$("cancelDownload").onclick = async () => {
  cancelled = true;
  transferController?.abort();
  $("downloadDetail").textContent = "Cancelando…";

  if (activeJob) {
    try {
      await localFetch("/youtube/jobs/" + activeJob + "/cancel", {
        method: "POST",
      });
    } catch {}
  }
};

$("youtube").onsubmit = async (event) => {
  event.preventDefault();
  if (importing || running) return;

  const controls = ["change", "file", "link", "import", "start"].map($);
  const feedback = $("feedback"),
    wasDisabled = start.disabled;
  const url = $("link").value.trim();

  importing = true;
  cancelled = false;
  activeJob = null;
  controls.forEach((c) => (c.disabled = true));

  feedback.hidden = false;
  feedback.textContent = "Verificando o link…";
  $("downloadPanel").hidden = false;
  $("downloadProgress").removeAttribute("value");
  $("downloadDetail").textContent = "Preparando conexão com o YouTube…";

  try {
    const begin = (confirmar) =>
      localFetch("/youtube/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, confirmar_reimportacao: confirmar }),
      });

    let res = await begin(false);
    let job = await res.json();

    if (res.status === 409 && job.confirmacao_necessaria) {
      const confirmed = confirm(
        "Quer importar esse vídeo de novo? Isso pode gerar imagens repetidas.",
      );
      if (!confirmed)
        throw Error("Tudo bem, o vídeo não foi importado de novo.");

      res = await begin(true);
      job = await res.json();
    }

    if (!res.ok) throw Error(job.erro || "Não foi possível iniciar.");

    activeJob = job.id;

    if (cancelled) {
      await localFetch("/youtube/jobs/" + activeJob + "/cancel", {
        method: "POST",
      });
      throw Error("Você cancelou o carregamento.");
    }

    while (true) {
      await sleep(700);
      if (cancelled) throw Error("Você cancelou o carregamento.");

      const r = await localFetch("/youtube/jobs/" + activeJob);
      if (!r.ok) throw Error("Tarefa indisponível.");

      const state = await r.json(),
        p = state.progress || {};

      if (state.state === "error")
        throw Error(state.message || "Falha no download.");
      if (state.state === "cancelled")
        throw Error("Você cancelou o carregamento.");
      if (state.state === "ready") break;

      if (state.state === "starting")
        $("downloadDetail").textContent = "Conectando ao YouTube…";
      else
        showProgress(
          p.downloaded_bytes,
          p.total_bytes || p.total_bytes_estimate,
          p.speed,
          p.eta,
          state.state === "processing" ? "Finalizando" : "Baixando do YouTube",
        );
    }

    transferController = new AbortController();

    const response = await localFetch("/youtube/jobs/" + activeJob + "/file", {
      signal: transferController.signal,
    });
    if (!response.ok) throw Error("Falha ao receber o vídeo local.");

    const total = Number(response.headers.get("Content-Length")) || 0;
    let blob;

    if (response.body) {
      const reader = response.body.getReader(),
        chunks = [];
      let done = 0;
      const began = performance.now();

      while (true) {
        const part = await reader.read();
        if (part.done) break;

        chunks.push(part.value);
        done += part.value.length;

        const speed = done / Math.max(0.01, (performance.now() - began) / 1000);
        showProgress(
          done,
          total,
          speed,
          total ? (total - done) / speed : null,
          "Recebendo vídeo local",
        );
      }

      blob = new Blob(chunks, {
        type: response.headers.get("Content-Type") || "video/mp4",
      });
    } else blob = await response.blob();

    if (cancelled) throw Error("Você cancelou o carregamento.");

    importing = false;
    loadVideo(new File([blob], "YouTube • " + url, { type: blob.type }));
    feedback.hidden = true;
    await refreshHistory();
  } catch (error) {
    feedback.textContent = cancelled
      ? "Você cancelou o carregamento."
      : error.message || "Não foi possível carregar o vídeo.";
    start.disabled = wasDisabled;

    if (activeJob && !cancelled) {
      try {
        await localFetch("/youtube/jobs/" + activeJob + "/cancel", {
          method: "POST",
        });
      } catch {}
    }
  } finally {
    importing = false;
    activeJob = null;
    transferController = null;
    $("downloadPanel").hidden = true;
    controls.slice(0, -1).forEach((c) => (c.disabled = false));
    await refreshHistory();
  }
};