(() => {
  const river = document.querySelector("#river");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const find = (id) => river.querySelector("#" + id);
  const clamp = (x) => Math.max(0, Math.min(1, x));

  function element(parent, tag, attrs) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs))
      node.setAttribute(key, value);
    find(parent).append(node);
    return node;
  }

  const litter = [
    ["bag", 236, 166],
    ["can", 410, 146],
    ["bottle", 534, 168],
    ["can", 651, 132],
    ["bag", 753, 162],
    ["bottle", 865, 124],
    ["can", 988, 169],
    ["bag", 1170, 151],
    ["bottle", 1290, 178],
  ].map(([type, x, y], i) => {
    const node = element("debris", "g", {});
    elementInGroup(node, type);

    return {
      node,
      x,
      y,
      offset: [0.14, 0.32, 0.02, 0.19, 0.44, 0.29, 0.08, 0.37, 0.23][i],
    };
  });

  function elementInGroup(group, type) {
    const use = document.createElementNS(group.namespaceURI, "use");
    use.setAttribute("href", "#" + type);
    group.append(use);
  }

  const plants = [
    [38, 110, 1],
    [110, 101, 0.68],
    [254, 112, 0.57],
    [418, 102, 0.54],
    [519, 108, 0.42],
    [938, 106, 0.44],
    [1048, 105, 0.53],
    [1185, 112, 0.64],
    [1320, 105, 0.8],
    [1402, 101, 1],
  ].map(([x, y, k], i) => ({
    node: element("rushes", "use", { href: "#reed" }),
    x,
    y,
    k,
    i,
  }));

  for (let i = 0; i < 38; i++) {
    const x = (i * 269) % 1420,
      y = 118 + ((i * 37) % 70);

    const path = element("currents", "path", {
      d: "M" + x + " " + y + "q19 -3 34 0t30 0",
      stroke: "url(#lightTrail)",
      "stroke-width": (i % 3) + 1,
    });

    path.style.animationDelay = -(i % 8) * 0.32 + "s";
  }

  function draw(progress) {
    const clean = clamp((progress - 0.06) / 0.82);

    find("silt").style.opacity = 1 - clean;
    find("banks").style.filter = "saturate(" + (0.18 + 0.88 * clean) + ")";
    find("currents").style.opacity = 0.23 + clean * 0.46;
    find("wildlife").style.opacity = clamp((progress - 0.61) * 3.5);

    for (const { node, x, y, offset } of litter) {
      const removal = clamp((progress - offset) / 0.32);

      node.style.opacity = 1 - removal;
      node.setAttribute(
        "transform",
        "translate(" +
          (x + progress * 66) +
          " " +
          (y + Math.sin(x + progress * 28) * 3 - removal * 16) +
          ") rotate(" +
          (Math.sin(x) * 34 + removal * 40) +
          ") scale(" +
          (1 - 0.55 * removal) +
          ")",
      );
    }

    for (const { node, x, y, k, i } of plants) {
      const growth = clamp((progress - 0.22 - (i % 3) * 0.1) * 2);

      node.setAttribute(
        "transform",
        "translate(" +
          x +
          " " +
          y +
          ") scale(" +
          k +
          " " +
          k * growth +
          ") rotate(" +
          6 * Math.sin(i + progress * 10) +
          ")",
      );
    }
  }

  let visible = false,
    frame = 0,
    elapsed = 0,
    previous = null;

  const cleanup = 5500,
    hold = 2200,
    fade = 650;
  const cycle = cleanup + hold + 2 * fade;
  let lastDraw = -Infinity;

  function tick(now) {
    if (previous !== null) elapsed = (elapsed + now - previous) % cycle;
    previous = now;

    if (now - lastDraw >= 32) {
      const restart = cleanup + hold + fade;

      draw(elapsed >= restart ? 0 : clamp(elapsed / cleanup));
      river.style.opacity = clamp(Math.abs(elapsed - restart) / fade);
      lastDraw = now;
    }

    frame = requestAnimationFrame(tick);
  }

  function synchronize() {
    cancelAnimationFrame(frame);
    previous = null;

    const active = visible && !document.hidden && !reduced.matches;
    river.classList.toggle("flowing", active);

    if (reduced.matches) river.style.opacity = 1;
    if (reduced.matches) {
      draw(1);
      return;
    }

    if (active) frame = requestAnimationFrame(tick);
  }

  draw(reduced.matches ? 1 : 0);

  new IntersectionObserver(
    ([entry]) => {
      visible = entry.intersectionRatio >= 0.5;
      synchronize();
    },
    { threshold: [0, 0.5] },
  ).observe(river);

  reduced.addEventListener("change", synchronize);
  document.addEventListener("visibilitychange", synchronize);
})();