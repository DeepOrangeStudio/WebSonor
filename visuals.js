// visuals.js — 3D drift, scanline, HUD analysis animation, live readout
(function (global) {
  'use strict';

  let rafId = null;
  let startTime = 0;
  let imgEl = null;
  let scanEl = null;
  let containerEl = null;
  let canvasEl = null;
  let ctx = null;
  let liveAnalysis = null;
  let kickFlashCol = -1;
  let kickFlashTime = 0;
  let animGeneration = 0; // incremented each new animation — stale callbacks bail out

  function setupIdleAnimation(imgElement, scanElement, container) {
    imgEl = imgElement;
    scanEl = scanElement;
    containerEl = container;
    canvasEl = document.getElementById('grid-overlay');
    if (canvasEl) ctx = canvasEl.getContext('2d');
    startIdle();
  }

  function startIdle() {
    if (rafId) cancelAnimationFrame(rafId);
    startTime = performance.now();
    const loop = () => {
      const t = (performance.now() - startTime) / 1000;
      if (imgEl) {
        imgEl.style.setProperty('--ry', `${Math.sin(t * 0.3) * 3}deg`);
        imgEl.style.setProperty('--rx', `${Math.cos(t * 0.25) * 2}deg`);
      }
      rafId = requestAnimationFrame(loop);
    };
    loop();
  }

  // ---- Image rect helper (accounts for object-fit: contain)
  function getImageRect() {
    if (!imgEl || !containerEl) return { x: 0, y: 0, w: 100, h: 100 };
    const nw = imgEl.naturalWidth || 1;
    const nh = imgEl.naturalHeight || 1;
    const cw = containerEl.clientWidth;
    const ch = containerEl.clientHeight;
    const imgRatio = nw / nh;
    const contRatio = cw / ch;
    let w, h, x, y;
    if (imgRatio > contRatio) {
      w = cw; h = cw / imgRatio; x = 0; y = (ch - h) / 2;
    } else {
      h = ch; w = ch * imgRatio; x = (cw - w) / 2; y = 0;
    }
    return { x, y, w, h };
  }

  // =========================================================================
  //  HUD ANALYSIS ANIMATION
  //  Phase 1: corners + scan beam (0-1000ms)
  //  Phase 2: bounding boxes appear (600-1800ms)
  //  Phase 3: data readout (1200-2200ms)
  //  Phase 4: result line (2000-2600ms)
  //  Phase 5: cleanup (2600-3000ms)
  // =========================================================================
  function runAnalysisAnimation(analysis) {
    // Cancel any previous animation by incrementing generation
    animGeneration++;
    const myGen = animGeneration;
    const stale = () => animGeneration !== myGen;

    // Clean previous state completely
    clearHud();
    liveAnalysis = analysis;
    const g = analysis.global;

    return new Promise(resolve => {
      const hud = document.getElementById('hud-layer');
      if (!hud) { resolve(); return; }
      hud.hidden = false;

      const ir = getImageRect();

      // ---- Phase 1: Corners + scan beam
      const corners = hud.querySelectorAll('.corner');
      setTimeout(() => {
        if (stale()) return;
        corners.forEach(c => c.classList.add('show'));
      }, 100);

      const beam = document.getElementById('hud-scanbeam');
      beam.style.top = `${ir.y}px`;
      beam.style.opacity = '1';
      const beamStart = performance.now();
      const beamDuration = 900;
      function animateBeam() {
        if (stale()) { beam.style.opacity = '0'; return; }
        const elapsed = performance.now() - beamStart;
        const p = Math.min(1, elapsed / beamDuration);
        beam.style.top = `${ir.y + ir.h * p}px`;
        if (p < 1) requestAnimationFrame(animateBeam);
        else beam.style.opacity = '0';
      }
      requestAnimationFrame(animateBeam);

      // ---- Phase 2: Bounding boxes for interesting zones
      const boxContainer = document.getElementById('hud-boxes');
      boxContainer.innerHTML = '';
      const zones = findInterestingZones(analysis, ir);
      const viewW = containerEl ? containerEl.clientWidth : window.innerWidth;

      // Pre-compute clamped box positions + resolve label overlaps
      const margin = 4;
      const placedLabels = []; // {x, y, w, h} of already placed labels
      zones.forEach(zone => {
        zone._bx = Math.max(ir.x + margin, Math.min(zone.x, ir.x + ir.w - zone.w - margin));
        zone._by = Math.max(ir.y + margin, Math.min(zone.y, ir.y + ir.h - zone.h - margin));

        const labelW = zone.label.length * 5.2 + 16;
        const labelH = 20;
        const rightAlign = (zone._bx + zone.w > viewW - 160);
        const labelX = rightAlign ? (zone._bx + zone.w - labelW) : zone._bx;

        // Try placing label above the box
        let labelY = zone._by - labelH - 3;
        let pos = 'top';

        // If near top edge, flip below
        if (labelY < ir.y + 2) {
          labelY = zone._by + zone.h + 3;
          pos = 'bottom';
        }

        // Check collision with already placed labels
        const collides = (ly) => placedLabels.some(p =>
          labelX < p.x + p.w && labelX + labelW > p.x &&
          ly < p.y + p.h && ly + labelH > p.y
        );

        if (collides(labelY)) {
          // Flip position
          if (pos === 'top') { labelY = zone._by + zone.h + 3; pos = 'bottom'; }
          else { labelY = zone._by - labelH - 3; pos = 'top'; }
        }
        if (collides(labelY)) {
          // Still collides — offset further away
          labelY += (pos === 'top') ? -20 : 20;
        }

        zone._labelPos = pos;
        zone._labelExtraOffset = (pos === 'top')
          ? (labelY - (zone._by - labelH - 3))
          : (labelY - (zone._by + zone.h + 3));
        zone._rightAlign = rightAlign;
        placedLabels.push({ x: labelX, y: labelY, w: labelW, h: labelH });
      });

      zones.forEach((zone, i) => {
        setTimeout(() => {
          if (stale()) return;
          const box = document.createElement('div');
          box.className = 'hud-box';
          box.style.left = `${zone._bx}px`;
          box.style.top = `${zone._by}px`;
          box.style.width = `${zone.w}px`;
          box.style.height = `${zone.h}px`;
          if (zone.color) box.style.borderColor = zone.color;
          const label = document.createElement('span');
          label.className = 'hud-box-label';
          label.textContent = zone.label;
          if (zone.color) label.style.color = zone.color;
          if (zone._labelPos === 'bottom') {
            label.style.top = 'auto';
            label.style.bottom = `${-22 + (zone._labelExtraOffset || 0)}px`;
          } else {
            label.style.top = `${-22 + (zone._labelExtraOffset || 0)}px`;
          }
          if (zone._rightAlign) {
            label.style.left = 'auto';
            label.style.right = '0';
          }
          box.appendChild(label);
          boxContainer.appendChild(box);
          requestAnimationFrame(() => {
            if (!stale()) box.classList.add('show');
          });
        }, 500 + i * 180);
      });

      // ---- Phase 3: Data readout
      const readoutEl = document.getElementById('readout-lines');
      readoutEl.innerHTML = '';
      const metrics = [
        { key: 'LUM', val: g.lumMean, max: 1 },
        { key: 'SAT', val: g.satMean, max: 1 },
        { key: 'EDG', val: g.edgeRatio, max: 0.6 },
        { key: 'HUE', val: g.palette[0] ? g.palette[0].h : 0, max: 360, isHue: true }
      ];
      metrics.forEach((m, i) => {
        const line = document.createElement('div');
        line.className = 'readout-line';
        const barW = m.isHue ? 0 : Math.round((m.val / m.max) * 80);
        line.innerHTML = `
          <span style="min-width:28px">${m.key}</span>
          ${m.isHue
            ? `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:hsl(${Math.round(m.val)},70%,55%)"></span>`
            : `<span class="readout-bar" style="width:0px"></span>`
          }
          <span class="readout-val">${m.isHue ? Math.round(m.val) + '°' : m.val.toFixed(2)}</span>
        `;
        readoutEl.appendChild(line);
        setTimeout(() => {
          if (stale()) return;
          line.classList.add('show');
          if (!m.isHue) {
            const bar = line.querySelector('.readout-bar');
            if (bar) bar.style.width = `${barW}px`;
          }
        }, 1200 + i * 180);
      });

      // ---- Phase 4: Result line
      const resultEl = document.getElementById('hud-result');
      const prof = global.PS.profile ? global.PS.profile.profileFromAnalysis(analysis) : null;
      if (resultEl && prof) {
        const noteNames = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
        const rootName = noteNames[prof.rootMidi % 12] + (Math.floor(prof.rootMidi / 12) - 1);
        resultEl.textContent = `▸ ${rootName} ${global.PS.scales.chooseScale(g).replace(/([A-Z])/g,' $1').trim()} · ${prof.bpm} bpm · ${prof.synthKey} · ${prof.scenario}`;
        setTimeout(() => {
          if (stale()) return;
          resultEl.classList.add('show');
        }, 2100);
      }

      // ---- Phase 5: Cleanup (keep corners + readout + boxes, remove result only)
      setTimeout(() => {
        if (stale()) return;
        if (resultEl) resultEl.classList.remove('show');
        // Dim boxes slightly so they don't compete with the music visuals
        boxContainer.querySelectorAll('.hud-box').forEach(b => b.style.opacity = '0.45');
        resolve();
      }, 3200);
    });
  }

  // Find interesting zones — scans multiple window sizes, keeps top-N non-overlapping
  function findInterestingZones(analysis, ir) {
    const { grid, cols, rows, global: g } = analysis;
    const cellW = ir.w / cols;
    const cellH = ir.h / rows;
    const candidates = [];

    // Scan with two window sizes for variety
    const windows = [
      { wr: 2, wc: 4 },  // small zones
      { wr: 4, wc: 8 },  // larger zones
    ];

    for (const { wr, wc } of windows) {
      for (let r = 0; r <= rows - wr; r += 2) {
        for (let c = 0; c <= cols - wc; c += 2) {
          let sumL = 0, sumS = 0, sumC = 0, edgeN = 0, n = 0;
          let hCos = 0, hSin = 0;
          for (let dr = 0; dr < wr; dr++) {
            for (let dc = 0; dc < wc; dc++) {
              const cell = grid[r + dr][c + dc];
              sumL += cell.lum;
              sumS += cell.sat;
              sumC += cell.contrast;
              if (cell.isEdge) edgeN++;
              const rad = cell.hue * Math.PI / 180;
              hCos += Math.cos(rad) * cell.sat;
              hSin += Math.sin(rad) * cell.sat;
              n++;
            }
          }
          const avgL = sumL / n;
          const avgS = sumS / n;
          const avgC = sumC / n;
          const edgeR = edgeN / n;
          let avgH = Math.atan2(hSin, hCos) * 180 / Math.PI;
          if (avgH < 0) avgH += 360;

          const rect = {
            x: ir.x + c * cellW, y: ir.y + r * cellH,
            w: wc * cellW, h: wr * cellH
          };

          // Score each zone on multiple axes, generate labeled candidates
          if (avgL > 0.65)
            candidates.push({ ...rect, score: avgL, label: `bright · lum ${avgL.toFixed(2)} → +octave`, color: '#f5f5f5', cat: 'bright' });
          if (avgL < 0.25)
            candidates.push({ ...rect, score: 1 - avgL, label: `dark · lum ${avgL.toFixed(2)} → minor key`, color: '#6b8aff', cat: 'dark' });
          if (edgeR > 0.3)
            candidates.push({ ...rect, score: edgeR, label: `edges · ${Math.round(edgeR * 100)}% → drums`, color: '#ff4444', cat: 'edge' });
          if (avgS > 0.45)
            candidates.push({ ...rect, score: avgS, label: `saturated · hue ${Math.round(avgH)}° → timbre`, color: `hsl(${Math.round(avgH)},75%,58%)`, cat: 'sat' });
          if (avgC > 0.4)
            candidates.push({ ...rect, score: avgC, label: `contrast · ${avgC.toFixed(2)} → melody jump`, color: '#ff9f43', cat: 'contrast' });
          if (avgS > 0.3 && (avgH < 60 || avgH > 300))
            candidates.push({ ...rect, score: avgS * 0.9, label: `warm · hue ${Math.round(avgH)}° → sawtooth`, color: '#ff6b6b', cat: 'warm' });
          if (avgS > 0.3 && avgH > 170 && avgH < 270)
            candidates.push({ ...rect, score: avgS * 0.9, label: `cool · hue ${Math.round(avgH)}° → sine pad`, color: '#48dbfb', cat: 'cool' });
        }
      }
    }

    // Sort by score, pick non-overlapping, max 2 per category
    candidates.sort((a, b) => b.score - a.score);
    const picked = [];
    const catCount = {};

    function overlaps(z) {
      return picked.some(p => {
        const ox = Math.max(0, Math.min(z.x + z.w, p.x + p.w) - Math.max(z.x, p.x));
        const oy = Math.max(0, Math.min(z.y + z.h, p.y + p.h) - Math.max(z.y, p.y));
        return (ox * oy) > (z.w * z.h * 0.3); // >30% overlap = too much
      });
    }

    for (const c of candidates) {
      if (picked.length >= 8) break;
      catCount[c.cat] = (catCount[c.cat] || 0);
      if (catCount[c.cat] >= 2) continue; // max 2 per category
      if (overlaps(c)) continue;
      picked.push(c);
      catCount[c.cat]++;
    }

    // Fallback: at least 3 zones
    if (picked.length < 3) {
      for (const c of candidates) {
        if (picked.length >= 3) break;
        if (!overlaps(c)) picked.push(c);
      }
    }

    return picked;
  }

  function clearHud() {
    const hud = document.getElementById('hud-layer');
    if (hud) {
      hud.hidden = true;
      hud.querySelectorAll('.corner').forEach(c => c.classList.remove('show'));
      const boxes = document.getElementById('hud-boxes');
      if (boxes) boxes.innerHTML = '';
      const readout = document.getElementById('readout-lines');
      if (readout) readout.innerHTML = '';
      const result = document.getElementById('hud-result');
      if (result) { result.classList.remove('show'); result.textContent = ''; }
      const beam = document.getElementById('hud-scanbeam');
      if (beam) beam.style.opacity = '0';
    }
  }

  // =========================================================================
  //  LIVE READOUT during playback (small floating label next to scanline)
  // =========================================================================
  function updateLiveReadout(progress) {
    if (!liveAnalysis) return;
    const { grid, cols, rows } = liveAnalysis;
    const lr = document.getElementById('live-readout');
    if (!lr) return;

    const ir = getImageRect();
    const col = Math.min(cols - 1, Math.floor(progress * cols));
    const x = ir.x + (col + 1) * (ir.w / cols) + 10;
    const y = ir.y + ir.h * 0.15;

    // Column averages
    let lumSum = 0, satSum = 0, hueSum = 0, edgeN = 0;
    for (let r = 0; r < rows; r++) {
      lumSum += grid[r][col].lum;
      satSum += grid[r][col].sat;
      hueSum += grid[r][col].hue;
      if (grid[r][col].isEdge) edgeN++;
    }
    const avgL = lumSum / rows;
    const avgS = satSum / rows;
    const avgH = hueSum / rows;
    const isSilent = (liveAnalysis.global.contrastMean < 0.15);

    // Note estimation (rough — just for display)
    const noteNames = ['C','D','E','F','G','A','B'];
    const noteIdx = Math.round(avgL * 6);
    const noteName = noteNames[Math.min(6, noteIdx)];

    lr.hidden = false;
    lr.style.left = `${Math.min(x, window.innerWidth - 160)}px`;
    lr.style.top = `${y}px`;

    if (avgL < 0.12 || avgS < 0.05) {
      lr.textContent = `· · silence · ·`;
      lr.style.borderColor = 'rgba(255,255,255,0.2)';
    } else {
      lr.innerHTML = `<span style="color:hsl(${Math.round(avgH)},70%,60%)">●</span> ${noteName}${Math.round(avgL * 3) + 3} · lum ${avgL.toFixed(2)}${edgeN > 4 ? ' · ⚡' : ''}`;
      lr.style.borderColor = `hsl(${Math.round(avgH)},60%,50%)`;
    }
  }

  function hideLiveReadout() {
    const lr = document.getElementById('live-readout');
    if (lr) lr.hidden = true;
  }

  // =========================================================================
  //  LIVE CANVAS — kick flash + subtle column highlight
  // =========================================================================
  function updatePlaybackOverlay(progress) {
    if (!ctx || !liveAnalysis || !canvasEl) return;
    const { grid, cols, rows } = liveAnalysis;

    const cw = containerEl.clientWidth;
    const ch = containerEl.clientHeight;
    if (canvasEl.width !== cw || canvasEl.height !== ch) {
      canvasEl.width = cw; canvasEl.height = ch;
    }
    ctx.clearRect(0, 0, cw, ch);
    canvasEl.style.opacity = '1';

    const ir = getImageRect();
    const cellW = ir.w / cols;
    const cellH = ir.h / rows;

    // Kick flash overlay
    if (kickFlashCol >= 0 && performance.now() - kickFlashTime < 150) {
      const alpha = 0.45 * (1 - (performance.now() - kickFlashTime) / 150);
      const fx = ir.x + kickFlashCol * cellW;
      for (let r = 0; r < rows; r++) {
        if (grid[r][kickFlashCol].isEdge) {
          ctx.fillStyle = `rgba(239, 80, 39, ${alpha})`;
          ctx.fillRect(fx, ir.y + r * cellH, cellW, cellH);
        }
      }
      // Full column subtle flash
      ctx.fillStyle = `rgba(239, 159, 39, ${alpha * 0.3})`;
      ctx.fillRect(fx, ir.y, cellW, ir.h);
    } else {
      kickFlashCol = -1;
    }

    // Update live readout position
    updateLiveReadout(progress);
  }

  function triggerKickFlash(progress) {
    if (!liveAnalysis) return;
    kickFlashCol = Math.min(liveAnalysis.cols - 1, Math.floor(progress * liveAnalysis.cols));
    kickFlashTime = performance.now();
  }

  // =========================================================================
  //  CLEANUP
  // =========================================================================
  function clearOverlay() {
    if (ctx && canvasEl) ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    clearHud();
    hideLiveReadout();
    kickFlashCol = -1;
    liveAnalysis = null;
  }

  // ---- Existing scanline / pulse / image loader
  function setScanProgress(p) {
    if (!scanEl || !imgEl || !containerEl) return;
    const ir = getImageRect();
    scanEl.style.setProperty('--scan-x', `${ir.x + ir.w * p}px`);
    scanEl.style.top = `${ir.y}px`;
    scanEl.style.height = `${ir.h}px`;
    scanEl.classList.add('active');
  }

  function hideScan() { if (scanEl) scanEl.classList.remove('active'); }

  function pulseImage(strength) {
    if (!imgEl) return;
    imgEl.style.setProperty('--img-scale', String(1.05 + (strength || 0.015)));
    clearTimeout(pulseImage._t);
    pulseImage._t = setTimeout(() => {
      if (imgEl) imgEl.style.setProperty('--img-scale', '1.05');
    }, 140);
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }

  // Show corner brackets during playback
  function showPlaybackHud() {
    const hud = document.getElementById('hud-layer');
    if (hud) {
      hud.hidden = false;
      hud.querySelectorAll('.corner').forEach(c => c.classList.add('show'));
    }
  }

  global.PS = global.PS || {};
  global.PS.visuals = {
    setupIdleAnimation, setScanProgress, hideScan, pulseImage, loadImage,
    runAnalysisAnimation, updatePlaybackOverlay, triggerKickFlash,
    clearOverlay, showPlaybackHud, hideLiveReadout
  };
})(window);
