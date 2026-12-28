const form = document.querySelector("#photoForm");
const input = form.elements.imagem;
const pick = document.querySelector("#photoPick");
const photo = document.querySelector("#photo");
const empty = document.querySelector("#empty");
const send = document.querySelector("#send");
const notice = document.querySelector("#notice");
const info = document.querySelector("#info");
const initial = info.textContent;

let selected = null;
let url = null;
let busy = false;

function message(text, error = false) {
  notice.textContent = text;
  notice.classList.toggle("problem", error);
}

function resetPhoto() {
  selected = null;
  send.disabled = true;

  if (url) URL.revokeObjectURL(url);
  url = null;

  photo.removeAttribute("src");
  photo.hidden = true;
  empty.hidden = false;
  info.textContent = initial;
  input.value = "";
}

async function preview(files) {
  if (busy) return;

  const file = files[0];
  const count = files.length;
  resetPhoto();

  if (count !== 1) {
    return message("Escolha só uma imagem por vez.", true);
  }
  if (!/\.(jpe?g|png|webp)$/i.test(file.name)) {
    return message("Use JPG, JPEG, PNG ou WebP.", true);
  }
  if (file.size > 10 * 1024 * 1024) {
    return message("Escolha uma foto de até 10 MB.", true);
  }

  const src = URL.createObjectURL(file);
  url = src;
  message("Preparando a prévia…");

  const probe = new Image();

  probe.onload = () => {
    if (url !== src) return;

    const { naturalWidth: w, naturalHeight: h } = probe;

    if (w * h > 16000000 || Math.max(w, h) > 8192) {
      resetPhoto();
      return message(
        "A foto passou do limite de 16 megapixels ou 8.192 pixels por lado.",
        true,
      );
    }

    photo.src = src;
    photo.hidden = false;
    empty.hidden = true;
    info.textContent = file.name + " · " + w + " × " + h + " px";
    selected = file;
    send.disabled = false;
    message("");
  };

  probe.onerror = () => {
    if (url !== src) return;

    resetPhoto();
    message("Não consegui abrir essa foto. Escolha outra imagem.", true);
  };

  probe.src = src;
}

input.onchange = () => preview(input.files);

pick.ondragover = (e) => {
  e.preventDefault();
  if (!busy) pick.classList.add("dragging");
};

pick.ondragleave = () => pick.classList.remove("dragging");

pick.ondrop = (e) => {
  e.preventDefault();
  pick.classList.remove("dragging");
  preview(e.dataTransfer.files);
};

form.noValidate = true;

form.onsubmit = async (e) => {
  e.preventDefault();
  if (!selected || busy) return;

  busy = true;
  input.disabled = send.disabled = true;

  const body = new FormData();
  body.append("imagem", selected);
  message("Salvando a imagem…");

  try {
    const response = await fetch("/imagens", {
      method: "POST",
      body,
      headers: { "X-Sanea": "1" },
      mode: "same-origin",
      redirect: "error",
    });
    const result = await response.json();

    if (!response.ok) {
      return message(result.erro || "Confira a imagem e tente de novo.", true);
    }

    selected = null;
    message(
      "Imagem salva! " +
        result.largura +
        " × " +
        result.altura +
        " px · " +
        result.arquivo,
    );
  } catch {
    message(
      "Não consegui confirmar o envio. Confira a pasta e se o Sanea está aberto.",
      true,
    );
  } finally {
    input.disabled = busy = false;
    send.disabled = !selected;
  }
};