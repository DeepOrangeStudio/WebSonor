// paint-shapes.js — shape analysis for paint mode
// Standalone module: blob detection, symmetry, dominant direction
// Zero dependency on audio pipeline
(function (global) {
  'use strict';

  const ANALYSIS_W = 80;
  const ANALYSIS_H = 50;
  const BG_THRESHOLD = 35; // pixel diff from bg to count as "painted"

  // Analyze shapes on a canvas element
  // Returns { blobCount, blobs[], symmetry, dominantDirection, sizeVariance }
  function analyzeShapes(canvasEl, bgColorHex) {
    bgColorHex = bgColorHex || '#0a0a0a';
    const bgR = parseInt(bgColorHex.slice(1, 3), 16);
    const bgG = parseInt(bgColorHex.slice(3, 5), 16);
    const bgB = parseInt(bgColorHex.slice(5, 7), 16);

    // Downscale to analysis resolution
    const tmp = document.createElement('canvas');
    tmp.width = ANALYSIS_W;
    tmp.height = ANALYSIS_H;
    const ctx = tmp.getContext('2d');
    ctx.drawImage(canvasEl, 0, 0, ANALYSIS_W, ANALYSIS_H);
    const { data } = ctx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H);

    // Build binary mask: 1 = painted, 0 = background
    const mask = new Uint8Array(ANALYSIS_W * ANALYSIS_H);
    for (let i = 0; i < mask.length; i++) {
      const idx = i * 4;
      const dr = Math.abs(data[idx] - bgR);
      const dg = Math.abs(data[idx + 1] - bgG);
      const db = Math.abs(data[idx + 2] - bgB);
      mask[i] = (dr + dg + db > BG_THRESHOLD) ? 1 : 0;
    }

    // Connected components via flood fill
    const labels = new Int16Array(ANALYSIS_W * ANALYSIS_H);
    labels.fill(-1);
    let nextLabel = 0;
    const blobData = []; // per-label: { area, sumX, sumY, minX, maxX, minY, maxY }

    for (let y = 0; y < ANALYSIS_H; y++) {
      for (let x = 0; x < ANALYSIS_W; x++) {
        const idx = y * ANALYSIS_W + x;
        if (mask[idx] === 0 || labels[idx] >= 0) continue;

        // Flood fill BFS
        const label = nextLabel++;
        const blob = { area: 0, sumX: 0, sumY: 0, minX: x, maxX: x, minY: y, maxY: y };
        const queue = [idx];
        labels[idx] = label;

        while (queue.length > 0) {
          const ci = queue.pop();
          const cx = ci % ANALYSIS_W;
          const cy = Math.floor(ci / ANALYSIS_W);
          blob.area++;
          blob.sumX += cx;
          blob.sumY += cy;
          if (cx < blob.minX) blob.minX = cx;
          if (cx > blob.maxX) blob.maxX = cx;
          if (cy < blob.minY) blob.minY = cy;
          if (cy > blob.maxY) blob.maxY = cy;

          // 4-connected neighbors
          const neighbors = [
            cy > 0 ? ci - ANALYSIS_W : -1,
            cy < ANALYSIS_H - 1 ? ci + ANALYSIS_W : -1,
            cx > 0 ? ci - 1 : -1,
            cx < ANALYSIS_W - 1 ? ci + 1 : -1
          ];
          for (const ni of neighbors) {
            if (ni >= 0 && mask[ni] === 1 && labels[ni] < 0) {
              labels[ni] = label;
              queue.push(ni);
            }
          }
        }

        blobData.push(blob);
      }
    }

    // Filter out tiny blobs (noise) — less than 0.5% of canvas
    const minArea = ANALYSIS_W * ANALYSIS_H * 0.005;
    const blobs = blobData
      .filter(b => b.area >= minArea)
      .map(b => {
        const w = b.maxX - b.minX + 1;
        const h = b.maxY - b.minY + 1;
        return {
          area: b.area / (ANALYSIS_W * ANALYSIS_H), // normalized 0-1
          centerX: b.sumX / b.area / ANALYSIS_W,     // normalized 0-1
          centerY: b.sumY / b.area / ANALYSIS_H,     // normalized 0-1
          width: w / ANALYSIS_W,
          height: h / ANALYSIS_H,
          aspectRatio: w / Math.max(1, h),            // >1 = horizontal, <1 = vertical
          elongation: Math.max(w, h) / Math.max(1, Math.min(w, h)) // 1 = square, high = elongated
        };
      })
      .sort((a, b) => b.area - a.area); // largest first

    // Dominant direction from blob aspect ratios
    let horizScore = 0, vertScore = 0;
    for (const b of blobs) {
      const weight = b.area;
      if (b.aspectRatio > 1.3) horizScore += weight;
      else if (b.aspectRatio < 0.7) vertScore += weight;
    }
    const totalDirWeight = horizScore + vertScore || 1;
    // -1 = strongly vertical, 0 = neutral, +1 = strongly horizontal
    const dominantDirection = (horizScore - vertScore) / totalDirWeight;

    // Symmetry: compare left half vs right half of the mask
    let matchCount = 0, totalChecked = 0;
    for (let y = 0; y < ANALYSIS_H; y++) {
      for (let x = 0; x < Math.floor(ANALYSIS_W / 2); x++) {
        const mirrorX = ANALYSIS_W - 1 - x;
        const left = mask[y * ANALYSIS_W + x];
        const right = mask[y * ANALYSIS_W + mirrorX];
        if (left === right) matchCount++;
        totalChecked++;
      }
    }
    const symmetry = totalChecked > 0 ? matchCount / totalChecked : 0;

    // Size variance: how different are blob sizes?
    let sizeVariance = 0;
    if (blobs.length >= 2) {
      const meanArea = blobs.reduce((a, b) => a + b.area, 0) / blobs.length;
      sizeVariance = Math.sqrt(
        blobs.reduce((a, b) => a + (b.area - meanArea) ** 2, 0) / blobs.length
      ) / Math.max(0.001, meanArea);
    }

    return {
      blobCount: blobs.length,
      blobs: blobs.slice(0, 20), // cap at 20 largest
      symmetry,                   // 0-1 (1 = perfectly symmetric)
      dominantDirection,           // -1 (vertical) to +1 (horizontal)
      sizeVariance                 // 0 = all same size, high = very different
    };
  }

  global.PS = global.PS || {};
  global.PS.paintShapes = { analyzeShapes };
})(window);
