// learn recurring corner edges from overlapping samples, then check each frame
// separately so a temporary logo does not force a crop throughout the video.
async function prepararDetector(video, seek, stop) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(
    1,
    480 / Math.max(video.videoWidth, video.videoHeight),
  );
  const w = (canvas.width = Math.floor(video.videoWidth * scale));
  const h = (canvas.height = Math.floor(video.videoHeight * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  if (w < 64 || h < 64) return () => null;

  function luminancia() {
    ctx.drawImage(video, 0, 0, w, h);

    const rgba = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);

    for (let i = 0; i < gray.length; i++)
      gray[i] = (rgba[4 * i] + 2 * rgba[4 * i + 1] + rgba[4 * i + 2]) / 4;

    return gray;
  }

  const samples = [];

  for (let k = 0; k < 24 && !stop(); k++) {
    await seek((video.duration * (k + 0.5)) / 24);
    samples.push(luminancia());
  }

  const patterns = [];

  for (let start = 0; start + 6 <= samples.length; start += 3) {
    const frames = samples.slice(start, start + 6);

    for (const bottom of [false, true])
      for (const right of [false, true]) {
        let activity = 0,
          total = 0;
        const pattern = [];

        for (let y = 1; y < h * 0.25; y += 8)
          for (let x = 1; x < w * 0.33; x += 8) {
            const block = [];

            for (let v = y; v < y + 8; v++)
              for (let u = x; u < x + 8; u++) {
                const i =
                  (bottom ? h - 1 - v : v) * w + (right ? w - 1 - u : u);

                let xp = 0,
                  xn = 0,
                  yp = 0,
                  yn = 0,
                  changes = 0;

                for (let j = 0; j < frames.length; j++) {
                  const f = frames[j];
                  const dx = f[i + 1] - f[i - 1],
                    dy = f[i + w] - f[i - w];

                  if (dx > 32) xp++;
                  if (dx < -32) xn++;
                  if (dy > 32) yp++;
                  if (dy < -32) yn++;
                  if (j && Math.abs(f[i] - frames[j - 1][i]) > 18) changes++;
                }

                total++;
                if (changes >= 2) activity++;

                const strength = Math.max(xp, xn, yp, yn);

                if (strength >= 5)
                  block.push([
                    i,
                    strength === xp
                      ? 1
                      : strength === xn
                        ? -1
                        : strength === yp
                          ? w
                          : -w,
                  ]);
              }

            if (block.length >= 8) pattern.push(...block);
          }

        if (pattern.length >= 45 && activity / total > 0.15) {
          let dx = 0,
            dy = 0;

          for (const [i] of pattern) {
            const x = i % w,
              y = Math.floor(i / w);

            dx = Math.max(dx, right ? w - x : x + 1);
            dy = Math.max(dy, bottom ? h - y : y + 1);
          }

          const horizontal = (dx + 6) / w,
            vertical = (dy + 6) / h;

          const side =
            horizontal < vertical
              ? right
                ? "right"
                : "left"
              : bottom
                ? "bottom"
                : "top";

          const cut = Math.min(horizontal, vertical);

          if (cut <= 0.3) patterns.push({ pattern, side, cut });
        }
      }
  }

  return () => {
    if (!patterns.length) return null;

    const f = luminancia();
    const margins = { left: 0, right: 0, top: 0, bottom: 0 };
    let detected = false;

    for (const { pattern, side, cut } of patterns) {
      let matches = 0;

      for (const [i, d] of pattern) if (f[i + d] - f[i - d] > 24) matches++;

      if (matches / pattern.length >= 0.65) {
        margins[side] = Math.max(margins[side], cut);
        detected = true;
      }
    }

    if (!detected) return null;

    const W = video.videoWidth,
      H = video.videoHeight;
    const x = Math.ceil(W * margins.left),
      y = Math.ceil(H * margins.top);

    return [
      x,
      y,
      W - x - Math.ceil(W * margins.right),
      H - y - Math.ceil(H * margins.bottom),
    ];
  };
}