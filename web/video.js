/* Support Sale Hani: video renderer. Draws a storyboard (from the video agents) on a canvas and records it with
 * MediaRecorder into an MP4 (or WebM) file, entirely in the browser, with the user's voice / music mixed in through
 * Web Audio. Photos, clips and audio stay on the device.
 * Pure timing / wrapping helpers are in logic.js (SSH.videoTimeline, SSH.wrapText, SSH.videoMime). */
(function (root) {
  'use strict';
  const L = root.SSH;
  const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic","Meiryo",system-ui,sans-serif';
  const PALETTES = {
    dark: { label: 'Tối sang trọng', bg1: '#0b1220', bg2: '#1c2536', ink: '#ffffff', sub: '#c9d3e1', accent: '#e8304f', card: 'rgba(255,255,255,0.08)', cap: 'rgba(0,0,0,0.55)' },
    light: { label: 'Trắng tối giản', bg1: '#ffffff', bg2: '#eef1f6', ink: '#111827', sub: '#4b5563', accent: '#c2185b', card: 'rgba(17,24,39,0.06)', cap: 'rgba(17,24,39,0.78)' },
    redblack: { label: 'Đỏ đen · Hani', flat: true, bg1: '#171a20', bg2: '#0b0c0f', ink: '#ffffff', sub: '#c9cacc', accent: '#e31937', card: 'rgba(255,255,255,0.07)', cap: 'rgba(0,0,0,0.6)' },
    rose: { label: 'Hồng Hani', bg1: '#3a0b1f', bg2: '#80204a', ink: '#ffffff', sub: '#fbd3e4', accent: '#ffb3c7', card: 'rgba(255,255,255,0.10)', cap: 'rgba(0,0,0,0.45)' },
  };
  const ease = (x) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);

  function make(canvas, storyboard, opts = {}) {
    const size = L.videoSize(storyboard.aspect);
    canvas.width = size.width; canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    const W = size.width, H = size.height, U = Math.min(W, H) / 1080, tall = H > W;
    const P = PALETTES[opts.palette] || PALETTES.dark;
    const images = opts.images || {};
    const scenes = storyboard.scenes.map((s, i) => (s.type === 'image' && !images[i] ? Object.assign({}, s, { type: 'bullets' }) : s));
    const timeline = L.videoTimeline(scenes);
    const pad = W * 0.08, maxW = W - pad * 2;

    const font = (px, weight) => { ctx.font = `${weight || 600} ${Math.round(px)}px ${FONT}`; };
    const lines = (text, px, weight, width, max) => { font(px, weight); return L.wrapText(text, (t) => ctx.measureText(t).width, width || maxW, max || 4); };
    function textBlock(text, x, y, px, opt = {}) {
      const ls = lines(text, px, opt.weight, opt.width, opt.max);
      ctx.fillStyle = opt.color || P.ink; ctx.textAlign = opt.align || 'left'; ctx.textBaseline = 'top';
      ls.forEach((l, i) => ctx.fillText(l, x, y + i * px * 1.28));
      return y + ls.length * px * 1.28;
    }
    function background(t) {
      const g = ctx.createLinearGradient(0, 0, W * 0.3, H);
      g.addColorStop(0, P.bg1); g.addColorStop(1, P.bg2);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      if (P.flat) { // flat and minimal: a thin red rule and a spaced HANI wordmark, no blobs
        ctx.fillStyle = P.accent; ctx.fillRect(0, 0, W, 6 * U);
        ctx.save(); ctx.font = `600 ${Math.round(30 * U)}px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
        if ('letterSpacing' in ctx) ctx.letterSpacing = `${Math.round(14 * U)}px`;
        ctx.fillText('HANI', pad, H * 0.06); ctx.restore();
        return;
      }
      ctx.save(); ctx.globalAlpha = 0.18; ctx.fillStyle = P.accent;
      ctx.beginPath(); ctx.arc(W * (0.85 + 0.05 * Math.sin(t / 3)), H * (0.18 + 0.03 * Math.cos(t / 4)), W * 0.38, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.10; ctx.beginPath(); ctx.arc(W * 0.1, H * (0.9 - 0.03 * Math.sin(t / 5)), W * 0.3, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    function bar(x, y, w, h, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x, y, w, h, P.flat ? Math.min(r, 6 * U) : r); ctx.fill(); }
    function countUp(value, k) {
      const m = String(value).match(/^(\D*)([\d,.]+)(.*)$/);
      if (!m || k >= 1) return value;
      const n = Number(m[2].replace(/,/g, ''));
      if (!isFinite(n)) return value;
      const cur = Math.round(n * ease(k));
      return m[1] + (m[2].includes(',') ? cur.toLocaleString('en-US') : String(cur)) + m[3];
    }

    function drawScene(sc, i, el, d) {
      const top = tall ? H * 0.2 : H * 0.16;
      const inK = ease(el / 0.6), slide = (1 - inK) * 40 * U;
      ctx.save(); ctx.translate(0, slide);
      if (sc.type === 'image') {
        const img = images[i], k = img.videoWidth ? 1 : 1 + 0.08 * (el / d);
        const w0 = img.videoWidth || img.width, h0 = img.videoHeight || img.height;
        const s = Math.max(W / w0, H / h0) * k, iw = w0 * s, ih = h0 * s;
        ctx.drawImage(img, (W - iw) / 2, (H - ih) / 2, iw, ih);
        const g = ctx.createLinearGradient(0, H * 0.45, 0, H);
        g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.78)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        let y = H * (tall ? 0.58 : 0.5);
        if (sc.heading) y = textBlock(sc.heading, pad, y, 78 * U, { weight: 800, color: '#fff', max: 2 }) + 18 * U;
        sc.lines.forEach((l) => { y = textBlock(l, pad, y, 46 * U, { color: '#f1f5f9', max: 2 }) + 8 * U; });
      } else if (sc.type === 'title') {
        bar(pad, top, 120 * U, 12 * U, 6 * U, P.accent);
        let y = textBlock(sc.heading, pad, top + 50 * U, (tall ? 112 : 96) * U, { weight: 800, max: 3 }) + 30 * U;
        sc.lines.forEach((l) => { y = textBlock(l, pad, y, 52 * U, { color: P.sub, max: 2 }) + 10 * U; });
      } else if (sc.type === 'number') {
        let y = top + 30 * U;
        if (sc.heading) y = textBlock(sc.heading, pad, y, 64 * U, { weight: 800, max: 2 }) + 40 * U;
        y = textBlock(countUp(sc.value, el / 1.2), pad, y, (tall ? 150 : 132) * U, { weight: 800, color: P.accent, max: 1 }) + 20 * U;
        if (sc.label) y = textBlock(sc.label, pad, y, 48 * U, { color: P.sub, max: 3 });
        sc.lines.forEach((l) => { y = textBlock(l, pad, y + 10 * U, 42 * U, { color: P.sub, max: 2 }); });
      } else if (sc.type === 'compare') {
        let y = top;
        if (sc.heading) y = textBlock(sc.heading, pad, y, 70 * U, { weight: 800, max: 2 }) + 40 * U;
        const cards = [sc.left, sc.right], gap = 30 * U;
        const cw = tall ? maxW : (maxW - gap) / 2, ch = tall ? 300 * U : 380 * U;
        cards.forEach((c, k) => {
          const a = ease((el - 0.3 - k * 0.45) / 0.5);
          ctx.save(); ctx.globalAlpha *= a;
          const x = tall ? pad : pad + k * (cw + gap), yy = tall ? y + k * (ch + gap) : y;
          bar(x, yy, cw, ch, 28 * U, k ? P.accent : P.card);
          const ink = k ? (P === PALETTES.rose ? '#3a0b1f' : '#fff') : P.ink;
          textBlock(c.label, x + 40 * U, yy + 40 * U, 44 * U, { color: k ? ink : P.sub, width: cw - 80 * U, max: 2 });
          textBlock(c.value, x + 40 * U, yy + ch - 140 * U, 92 * U, { weight: 800, color: k ? ink : P.ink, width: cw - 80 * U, max: 1 });
          ctx.restore();
        });
      } else if (sc.type === 'cta') {
        let y = tall ? H * 0.3 : H * 0.22;
        y = textBlock(sc.heading, W / 2, y, (tall ? 100 : 88) * U, { weight: 800, align: 'center', max: 3 }) + 40 * U;
        sc.lines.forEach((l, k) => {
          if (k === 0) {
            font(54 * U, 800);
            const w = Math.min(maxW, ctx.measureText(l).width + 120 * U), pulse = 1 + 0.03 * Math.sin(el * 5);
            ctx.save(); ctx.translate(W / 2, y + 55 * U); ctx.scale(pulse, pulse);
            bar(-w / 2, -55 * U, w, 110 * U, 55 * U, P.accent);
            ctx.fillStyle = P === PALETTES.rose ? '#3a0b1f' : '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(l, 0, 0);
            ctx.restore(); y += 150 * U;
          } else y = textBlock(l, W / 2, y, 46 * U, { color: P.sub, align: 'center', max: 2 }) + 10 * U;
        });
        if (opts.signature) textBlock(opts.signature, W / 2, H * (tall ? 0.8 : 0.7), 40 * U, { color: P.sub, align: 'center', max: 1 });
      } else {
        let y = top;
        if (sc.heading) y = textBlock(sc.heading, pad, y, (tall ? 84 : 76) * U, { weight: 800, max: 3 }) + 46 * U;
        sc.lines.forEach((l, k) => {
          const a = ease((el - 0.25 - k * 0.35) / 0.4);
          ctx.save(); ctx.globalAlpha *= a; ctx.translate((1 - a) * 30 * U, 0);
          ctx.fillStyle = P.accent; ctx.beginPath(); ctx.arc(pad + 14 * U, y + 30 * U, 12 * U, 0, Math.PI * 2); ctx.fill();
          const ny = textBlock(l, pad + 50 * U, y, 54 * U, { width: maxW - 50 * U, max: 2 });
          ctx.restore(); y = ny + 26 * U;
        });
      }
      ctx.restore();
      if (sc.caption) {
        const cl = lines(sc.caption, 40 * U, 600, maxW - 40 * U, 2), boxH = cl.length * 40 * U * 1.28 + 40 * U, y = H - boxH - H * (tall ? 0.08 : 0.06);
        bar(pad - 20 * U, y, maxW + 40 * U, boxH, 20 * U, P.cap);
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        cl.forEach((l, k) => ctx.fillText(l, W / 2, y + 20 * U + k * 40 * U * 1.28));
      }
    }

    let current = -1;
    function frame(t) {
      const at = L.videoSceneAt(timeline, Math.min(t, Math.max(0, timeline.total - 0.001)));
      ctx.globalAlpha = 1; background(t);
      if (!at) return;
      if (at.index !== current) {
        current = at.index;
        if (opts.live) Object.keys(images).forEach((k) => { const m = images[k]; if (m.pause) { if (Number(k) === at.index) { try { m.currentTime = 0; const pr = m.play(); if (pr) pr.catch(() => {}); } catch (e) { /* clip not ready */ } } else m.pause(); } });
        if (opts.onScene) opts.onScene(at.index);
      }
      const d = at.item.end - at.item.start, el = at.elapsed;
      const fadeOut = at.index < timeline.items.length - 1 ? Math.min(1, (d - el) / 0.3) : 1;
      ctx.globalAlpha = Math.max(0, Math.min(1, el / 0.3, fadeOut));
      drawScene(at.item.scene, at.index, el, d);
      ctx.globalAlpha = 1;
      bar(0, 0, W * Math.min(1, t / timeline.total), 8 * U, 0, P.accent);
    }
    return { frame, total: timeline.total, timeline };
  }

  let playing = null;
  function stop() { if (playing) { playing.cancel = true; playing = null; } }
  /** Voice and music → Web Audio graph started at `when`; returns the recordable audio track (if recording). */
  function mixAudio(audio, total, record) {
    const AC = root.AudioContext || root.webkitAudioContext;
    if (!audio || !(audio.voice || audio.music) || !AC) return null;
    const ctx = new AC(), dest = record ? ctx.createMediaStreamDestination() : null, sources = [];
    const add = (buf, gain, loop) => {
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = buf; src.loop = !!loop; g.gain.value = gain; src.connect(g);
      if (dest) g.connect(dest);
      if (audio.monitor !== false) g.connect(ctx.destination);
      sources.push(src); return g;
    };
    if (audio.voice) add(audio.voice, 1, false);
    let music = null;
    if (audio.music) music = add(audio.music, audio.musicVolume != null ? audio.musicVolume : (audio.voice ? 0.18 : 0.6), true);
    return {
      ctx, track: dest ? dest.stream.getAudioTracks()[0] : null,
      start() {
        const when = ctx.currentTime + 0.05;
        sources.forEach((s) => s.start(when));
        if (music) { const v = music.gain.value; music.gain.setValueAtTime(v, when + Math.max(0, total - 1.2)); music.gain.linearRampToValueAtTime(0, when + total); }
        return when;
      },
      now() { return ctx.currentTime; },
      close() { sources.forEach((s) => { try { s.stop(); } catch (e) { /* not started */ } }); ctx.close(); },
    };
  }
  /** Plays in the canvas; with record=true also records and resolves {blob, ext, type}. */
  function play(canvas, storyboard, opts = {}) {
    stop();
    const r = make(canvas, storyboard, Object.assign({}, opts, { live: true })), job = { cancel: false };
    playing = job;
    let rec = null, chunks = [], mime = { type: '', ext: 'webm' };
    if (opts.record && (typeof MediaRecorder === 'undefined' || !canvas.captureStream)) return Promise.reject(new Error('Trình duyệt này chưa hỗ trợ ghi video. Dùng Chrome, Edge hoặc Safari mới.'));
    const mix = mixAudio(opts.audio, r.total, opts.record);
    if (opts.record) {
      const stream = canvas.captureStream(30);
      if (mix && mix.track) stream.addTrack(mix.track);
      mime = L.videoMime((m) => MediaRecorder.isTypeSupported(m), !!(mix && mix.track));
      rec = new MediaRecorder(stream, Object.assign({ videoBitsPerSecond: 6000000, audioBitsPerSecond: 128000 }, mime.type ? { mimeType: mime.type } : {}));
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    }
    const media = Object.values(opts.images || {}).filter((m) => m.pause);
    const finish = () => { media.forEach((m) => m.pause()); if (mix) mix.close(); };
    return new Promise((resolve, reject) => {
      const t0 = performance.now(), a0 = mix ? mix.start() : 0;
      const clock = () => (mix ? Math.max(0, mix.now() - a0) : (performance.now() - t0) / 1000);
      if (rec) {
        rec.onstop = () => job.cancel && !job.done ? reject(new Error('Đã dừng.')) : resolve({ blob: new Blob(chunks, { type: (mime.type || 'video/webm').split(';')[0] }), ext: mime.ext, type: mime.type });
        rec.start(250);
      }
      const tick = () => {
        const t = clock();
        if (job.cancel) { finish(); if (rec && rec.state !== 'inactive') rec.stop(); else reject(new Error('Đã dừng.')); return; }
        r.frame(Math.min(t, r.total));
        if (opts.onProgress) opts.onProgress(Math.min(1, t / r.total));
        if (t >= r.total + 0.25) {
          job.done = true; if (playing === job) playing = null;
          finish();
          if (rec) rec.stop(); else resolve(null);
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
  /** Still frame for thumbnails (t seconds). */
  function still(canvas, storyboard, t, opts = {}) { make(canvas, storyboard, opts).frame(t); }
  root.SSHVideo = { PALETTES, play, stop, still };
})(typeof window !== 'undefined' ? window : globalThis);
