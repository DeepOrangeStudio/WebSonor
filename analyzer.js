// analyzer.js — image → grid of musical features
(function (global) {
  'use strict';

  const COLS = 32;
  const ROWS = 16;
  const CELL_PX = 8; // internal resolution per cell (32*8 = 256 analysis width)

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h, s, l = (max + min) / 2;
    if (max === min) { h = 0; s = 0; }
    else {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = ((g - b) / d + (g < b ? 6 : 0)); break;
        case g: h = ((b - r) / d + 2); break;
        default: h = ((r - g) / d + 4);
      }
      h *= 60;
    }
    return { h, s, l };
  }

  function analyzeImage(imgElement) {
    const W = COLS * CELL_PX;
    const H = ROWS * CELL_PX;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(imgElement, 0, 0, W, H);
    const { data } = ctx.getImageData(0, 0, W, H);

    const grid = [];
    for (let row = 0; row < ROWS; row++) {
      grid[row] = [];
      for (let col = 0; col < COLS; col++) {
        // Collect pixel stats for this cell
        const lums = [];
        let sumL = 0, sumS = 0;
        let sumCos = 0, sumSin = 0;
        for (let dy = 0; dy < CELL_PX; dy++) {
          for (let dx = 0; dx < CELL_PX; dx++) {
            const x = col * CELL_PX + dx;
            const y = row * CELL_PX + dy;
            const i = (y * W + x) * 4;
            const { h, s, l } = rgbToHsl(data[i], data[i + 1], data[i + 2]);
            lums.push(l);
            sumL += l;
            sumS += s;
            const rad = (h * Math.PI) / 180;
            sumCos += Math.cos(rad) * s;
            sumSin += Math.sin(rad) * s;
          }
        }
        const n = lums.length;
        const lum = sumL / n;
        const sat = sumS / n;
        let hue = Math.atan2(sumSin, sumCos) * 180 / Math.PI;
        if (hue < 0) hue += 360;

        // Contrast = normalized stddev of luminance
        const variance = lums.reduce((a, v) => a + (v - lum) * (v - lum), 0) / n;
        const contrast = Math.min(1, Math.sqrt(variance) * 3.5);

        // Simple axis-aligned gradient magnitude within the cell
        let gradH = 0, gradV = 0;
        for (let dy = 0; dy < CELL_PX; dy++) {
          for (let dx = 0; dx < CELL_PX - 1; dx++) {
            gradH += Math.abs(lums[dy * CELL_PX + dx + 1] - lums[dy * CELL_PX + dx]);
          }
        }
        for (let dx = 0; dx < CELL_PX; dx++) {
          for (let dy = 0; dy < CELL_PX - 1; dy++) {
            gradV += Math.abs(lums[(dy + 1) * CELL_PX + dx] - lums[dy * CELL_PX + dx]);
          }
        }
        gradH /= (CELL_PX * (CELL_PX - 1));
        gradV /= (CELL_PX * (CELL_PX - 1));

        grid[row][col] = {
          lum, hue, sat, contrast,
          edgeH: Math.min(1, gradH * 4),
          edgeV: Math.min(1, gradV * 4),
          isEdge: (gradH + gradV) > 0.08
        };
      }
    }

    // Global aggregates
    let totalLum = 0, totalSat = 0, totalContrast = 0, edgeCount = 0;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        totalLum += grid[r][c].lum;
        totalSat += grid[r][c].sat;
        totalContrast += grid[r][c].contrast;
        if (grid[r][c].isEdge) edgeCount++;
      }
    }
    const cellCount = ROWS * COLS;
    const lumMean = totalLum / cellCount;
    const satMean = totalSat / cellCount;
    const contrastMean = totalContrast / cellCount;
    const edgeRatio = edgeCount / cellCount;

    // Palette: 12 hue bins weighted by saturation
    const bins = new Array(12).fill(0);
    const binSumS = new Array(12).fill(0);
    const binSumL = new Array(12).fill(0);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const cell = grid[r][c];
        const bin = Math.floor(cell.hue / 30) % 12;
        const w = cell.sat + 0.05; // small floor so neutral images aren't empty
        bins[bin] += w;
        binSumS[bin] += cell.sat * w;
        binSumL[bin] += cell.lum * w;
      }
    }
    const palette = bins
      .map((v, i) => ({ v, i }))
      .sort((a, b) => b.v - a.v)
      .slice(0, 3)
      .map(({ v, i }) => ({
        h: i * 30 + 15,
        s: v > 0 ? binSumS[i] / v : 0,
        l: v > 0 ? binSumL[i] / v : 0.5,
        weight: v
      }));

    // Lower quarter luminosity (for bass cues)
    let lqSum = 0, lqN = 0;
    for (let r = Math.floor(ROWS * 0.75); r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) { lqSum += grid[r][c].lum; lqN++; }
    }
    const lowerQuarterLum = lqSum / lqN;

    return {
      grid,
      global: { lumMean, satMean, contrastMean, edgeRatio, palette, lowerQuarterLum },
      cols: COLS,
      rows: ROWS
    };
  }

  global.PS = global.PS || {};
  global.PS.analyzer = { analyzeImage, COLS, ROWS };
})(window);
