(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  // suspend off-screen animations while the browser decodes video.
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries)
        entry.target.classList.toggle("offscreen", !entry.isIntersecting);
    });

    document
      .querySelectorAll(".water-scene,.hero-art")
      .forEach((el) => observer.observe(el));
  }

  document.addEventListener("click", (e) => {
    const button = e.target.closest("button");
    if (!button || button.disabled || reduced.matches) return;

    const wave = document.createElement("span");
    wave.className = "click-wave";

    const rect = button.getBoundingClientRect();
    wave.style.left =
      (e.detail ? e.clientX - rect.left : rect.width / 2) - 8 + "px";
    wave.style.top =
      (e.detail ? e.clientY - rect.top : rect.height / 2) - 8 + "px";

    button.append(wave);
    setTimeout(() => wave.remove(), 600);
  });

  const zone = document.getElementById("drop");
  zone.addEventListener("dragover", () => zone.classList.add("dragging"));

  for (const event of ["dragleave", "drop"])
    zone.addEventListener(event, () => zone.classList.remove("dragging"));

  const steps = [...document.querySelectorAll(".steps a")];
  const update = () =>
    steps.forEach((a) =>
      a.classList.toggle("current", a.hash === (location.hash || "#origem")),
    );

  addEventListener("hashchange", update);
  update();
})();