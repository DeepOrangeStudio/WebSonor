// paint.js — standalone paint canvas module
// Zero dependencies. Emits events via callbacks. Fully self-contained.
(function (global) {
  'use strict';

  const DEFAULTS = {
    width: 800,
    height: 500,
    brushSize: 18,
    brushColor: '#EF9F27',
    backgroundColor: '#0a0a0a',
    minBrush: 4,
    maxBrush: 60,
    undoLimit: 40
  };

  class PaintCanvas {
    constructor(containerEl, opts) {
      this.opts = { ...DEFAULTS, ...opts };
      this.container = containerEl;
      this.canvas = document.createElement('canvas');
      this.canvas.width = this.opts.width;
      this.canvas.height = this.opts.height;
      this.canvas.className = 'paint-canvas';
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.container.appendChild(this.canvas);

      // Overlay canvas for HUD (bounding boxes, blob outlines)
      this.overlay = document.createElement('canvas');
      this.overlay.width = this.opts.width;
      this.overlay.height = this.opts.height;
      this.overlay.className = 'paint-overlay';
      this.container.appendChild(this.overlay);
      this.overlayCtx = this.overlay.getContext('2d');

      // State
      this.brushSize = this.opts.brushSize;
      this.brushColor = this.opts.brushColor;
      this.tool = 'brush'; // brush | eraser
      this.isDrawing = false;
      this.lastX = 0;
      this.lastY = 0;
      this.strokeCount = 0;
      this.undoStack = [];
      this.pixelCoverage = 0; // 0-1 how much of canvas is painted

      // Stroke dynamics tracking
      this._strokePoints = [];       // [{x, y, t}] points in current stroke
      this.lastStrokeSpeed = 0;      // 0-1 normalized speed of last stroke
      this.lastStrokeDirection = 0;  // angle in degrees (0=right, 90=down)
      this.avgStrokeSpeed = 0;       // running average across strokes

      // Callbacks
      this.onStroke = null;   // called after each stroke ends (debounced)
      this.onChange = null;    // called on any change (throttled)

      // Debounce timer
      this._changeTimer = null;
      this._changeDelay = 200; // ms after last stroke before triggering analysis

      this._init();
      this.clear(false);
    }

    _init() {
      const c = this.canvas;

      // Mouse events
      c.addEventListener('mousedown', e => this._startStroke(e));
      c.addEventListener('mousemove', e => this._moveStroke(e));
      c.addEventListener('mouseup', () => this._endStroke());
      c.addEventListener('mouseleave', () => this._endStroke());

      // Touch events
      c.addEventListener('touchstart', e => { e.preventDefault(); this._startStroke(e.touches[0]); }, { passive: false });
      c.addEventListener('touchmove', e => { e.preventDefault(); this._moveStroke(e.touches[0]); }, { passive: false });
      c.addEventListener('touchend', () => this._endStroke());

      // Scroll to resize brush
      c.addEventListener('wheel', e => {
        e.preventDefault();
        this.brushSize = Math.max(this.opts.minBrush,
          Math.min(this.opts.maxBrush, this.brushSize - Math.sign(e.deltaY) * 3));
        if (this.onBrushChange) this.onBrushChange(this.brushSize);
      }, { passive: false });
    }

    _getPos(e) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) * (this.canvas.width / rect.width),
        y: (e.clientY - rect.top) * (this.canvas.height / rect.height)
      };
    }

    _startStroke(e) {
      this.isDrawing = true;
      const { x, y } = this._getPos(e);
      this.lastX = x;
      this.lastY = y;
      this._strokePoints = [{ x, y, t: performance.now() }];
      this._saveUndo();
      this._drawDot(x, y);
      this._scheduleChange();
    }

    _moveStroke(e) {
      if (!this.isDrawing) return;
      const { x, y } = this._getPos(e);
      this._drawLine(this.lastX, this.lastY, x, y);
      this._strokePoints.push({ x, y, t: performance.now() });
      this.lastX = x;
      this.lastY = y;
      this._scheduleChange();
    }

    _endStroke() {
      if (!this.isDrawing) return;
      this.isDrawing = false;
      this.strokeCount++;
      this._computeStrokeDynamics();
      this._updateCoverage();
      // Fire stroke callback after debounce
      if (this._changeTimer) clearTimeout(this._changeTimer);
      this._changeTimer = setTimeout(() => {
        if (this.onStroke) this.onStroke(this.getSnapshot());
      }, this._changeDelay);
    }

    _computeStrokeDynamics() {
      const pts = this._strokePoints;
      if (pts.length < 2) {
        this.lastStrokeSpeed = 0;
        this.lastStrokeDirection = 0;
        return;
      }

      // Speed: total distance / total time, normalized to canvas diagonal
      let totalDist = 0;
      for (let i = 1; i < pts.length; i++) {
        const dx = pts[i].x - pts[i - 1].x;
        const dy = pts[i].y - pts[i - 1].y;
        totalDist += Math.sqrt(dx * dx + dy * dy);
      }
      const totalTime = (pts[pts.length - 1].t - pts[0].t) / 1000; // seconds
      const diagonal = Math.sqrt(this.canvas.width ** 2 + this.canvas.height ** 2);
      const rawSpeed = totalTime > 0 ? (totalDist / diagonal) / totalTime : 0;
      // Normalize: 0-1 where 1 = very fast (crossing full canvas in ~0.3s)
      this.lastStrokeSpeed = Math.min(1, rawSpeed / 3);

      // Running average (exponential)
      this.avgStrokeSpeed = this.avgStrokeSpeed * 0.7 + this.lastStrokeSpeed * 0.3;

      // Direction: angle from first to last point
      const dx = pts[pts.length - 1].x - pts[0].x;
      const dy = pts[pts.length - 1].y - pts[0].y;
      this.lastStrokeDirection = Math.atan2(dy, dx) * 180 / Math.PI; // -180 to 180
    }

    _drawDot(x, y) {
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.arc(x, y, this.brushSize / 2, 0, Math.PI * 2);
      if (this.tool === 'eraser') {
        ctx.fillStyle = this.opts.backgroundColor;
      } else {
        ctx.fillStyle = this.brushColor;
      }
      ctx.fill();
    }

    _drawLine(x1, y1, x2, y2) {
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineWidth = this.brushSize;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (this.tool === 'eraser') {
        ctx.strokeStyle = this.opts.backgroundColor;
      } else {
        ctx.strokeStyle = this.brushColor;
      }
      ctx.stroke();
    }

    _scheduleChange() {
      if (this._changeTimer) clearTimeout(this._changeTimer);
      this._changeTimer = setTimeout(() => {
        if (this.onChange) this.onChange(this.getSnapshot());
      }, this._changeDelay);
    }

    _saveUndo() {
      this.undoStack.push(this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height));
      if (this.undoStack.length > this.opts.undoLimit) this.undoStack.shift();
    }

    _updateCoverage() {
      // Sample 200 random pixels to estimate coverage (fast)
      const data = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height).data;
      const total = this.canvas.width * this.canvas.height;
      const samples = 300;
      let painted = 0;
      const bgR = parseInt(this.opts.backgroundColor.slice(1, 3), 16);
      const bgG = parseInt(this.opts.backgroundColor.slice(3, 5), 16);
      const bgB = parseInt(this.opts.backgroundColor.slice(5, 7), 16);
      for (let i = 0; i < samples; i++) {
        const idx = Math.floor(Math.random() * total) * 4;
        const dr = Math.abs(data[idx] - bgR);
        const dg = Math.abs(data[idx + 1] - bgG);
        const db = Math.abs(data[idx + 2] - bgB);
        if (dr + dg + db > 30) painted++;
      }
      this.pixelCoverage = painted / samples;
    }

    // Public API
    clear(triggerCallback = true) {
      this._saveUndo();
      this.ctx.fillStyle = this.opts.backgroundColor;
      this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      this.strokeCount = 0;
      this.pixelCoverage = 0;
      if (triggerCallback && this.onStroke) {
        this.onStroke(this.getSnapshot());
      }
    }

    undo() {
      if (this.undoStack.length === 0) return;
      const imgData = this.undoStack.pop();
      this.ctx.putImageData(imgData, 0, 0);
      this._updateCoverage();
      this._scheduleChange();
    }

    setColor(color) {
      this.brushColor = color;
      this.tool = 'brush';
    }

    setEraser() {
      this.tool = 'eraser';
    }

    setBrush() {
      this.tool = 'brush';
    }

    setBrushSize(size) {
      this.brushSize = Math.max(this.opts.minBrush, Math.min(this.opts.maxBrush, size));
    }

    getSnapshot() {
      return {
        canvas: this.canvas,
        strokeCount: this.strokeCount,
        coverage: this.pixelCoverage,
        width: this.canvas.width,
        height: this.canvas.height,
        // Stroke dynamics
        strokeSpeed: this.lastStrokeSpeed,
        avgStrokeSpeed: this.avgStrokeSpeed,
        strokeDirection: this.lastStrokeDirection
      };
    }

    getImageElement() {
      // Returns the canvas as an image-compatible element for analyzeImage()
      return this.canvas;
    }

    // Draw live analysis overlay (called by bridge after shape analysis)
    drawOverlay(shapes, analysis) {
      const ctx = this.overlayCtx;
      const w = this.overlay.width;
      const h = this.overlay.height;
      ctx.clearRect(0, 0, w, h);

      if (!shapes || shapes.blobCount === 0) return;

      // ---- Blob bounding boxes with labels
      const accent = '#EF9F27';
      shapes.blobs.forEach((blob, i) => {
        const bx = blob.centerX * w - (blob.width * w) / 2;
        const by = blob.centerY * h - (blob.height * h) / 2;
        const bw = blob.width * w;
        const bh = blob.height * h;

        // Box stroke
        ctx.strokeStyle = i === 0 ? accent : 'rgba(239,159,39,0.4)';
        ctx.lineWidth = i === 0 ? 1.5 : 1;
        ctx.setLineDash(i === 0 ? [] : [4, 4]);
        ctx.strokeRect(bx, by, bw, bh);
        ctx.setLineDash([]);

        // Label
        const label = this._blobLabel(blob, i);
        ctx.font = `${Math.max(9, Math.round(w * 0.013))}px 'JetBrains Mono', monospace`;
        const textW = ctx.measureText(label).width;

        // Position label: above box if space, below otherwise
        let labelY = by - 5;
        if (labelY < 14) labelY = by + bh + 13;

        // Left or right align
        let labelX = bx;
        if (labelX + textW > w - 4) labelX = bx + bw - textW;

        // Background
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(labelX - 3, labelY - 11, textW + 6, 14);

        ctx.fillStyle = i === 0 ? accent : 'rgba(239,159,39,0.6)';
        ctx.fillText(label, labelX, labelY);
      });

      // ---- Symmetry indicator (center line if symmetric)
      if (shapes.symmetry > 0.65) {
        const alpha = (shapes.symmetry - 0.65) / 0.35 * 0.35;
        ctx.strokeStyle = `rgba(107,138,255,${alpha})`;
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(w / 2, 0);
        ctx.lineTo(w / 2, h);
        ctx.stroke();
        ctx.setLineDash([]);

        // Small label
        ctx.font = `${Math.max(9, Math.round(w * 0.012))}px 'JetBrains Mono', monospace`;
        ctx.fillStyle = `rgba(107,138,255,${alpha})`;
        ctx.fillText(`sym ${(shapes.symmetry * 100).toFixed(0)}%`, w / 2 + 6, 14);
      }

      // ---- Direction indicator (arrow in corner)
      if (Math.abs(shapes.dominantDirection) > 0.25) {
        const isHoriz = shapes.dominantDirection > 0;
        const arrowX = w - 30;
        const arrowY = h - 20;
        ctx.strokeStyle = 'rgba(239,159,39,0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (isHoriz) {
          ctx.moveTo(arrowX - 10, arrowY);
          ctx.lineTo(arrowX + 10, arrowY);
          ctx.lineTo(arrowX + 5, arrowY - 4);
          ctx.moveTo(arrowX + 10, arrowY);
          ctx.lineTo(arrowX + 5, arrowY + 4);
        } else {
          ctx.moveTo(arrowX, arrowY - 10);
          ctx.lineTo(arrowX, arrowY + 10);
          ctx.lineTo(arrowX - 4, arrowY + 5);
          ctx.moveTo(arrowX, arrowY + 10);
          ctx.lineTo(arrowX + 4, arrowY + 5);
        }
        ctx.stroke();
      }
    }

    _blobLabel(blob, index) {
      const sizeTag = blob.area > 0.15 ? 'large' : blob.area > 0.03 ? 'medium' : 'small';
      const shapeTag = blob.elongation > 3
        ? (blob.aspectRatio > 1 ? 'h-line' : 'v-line')
        : blob.elongation > 1.8
          ? (blob.aspectRatio > 1 ? 'wide' : 'tall')
          : 'blob';
      const effect = blob.elongation > 3 && blob.aspectRatio > 1.5 ? 'legato'
                   : blob.elongation > 3 && blob.aspectRatio < 0.7 ? 'staccato'
                   : blob.area > 0.15 ? 'pad'
                   : blob.area < 0.02 ? 'perc'
                   : 'melody';
      return `${sizeTag} ${shapeTag} → ${effect}`;
    }

    clearOverlay() {
      if (this.overlayCtx) {
        this.overlayCtx.clearRect(0, 0, this.overlay.width, this.overlay.height);
      }
    }

    destroy() {
      if (this._changeTimer) clearTimeout(this._changeTimer);
      this.canvas.remove();
      this.overlay.remove();
    }
  }

  global.PS = global.PS || {};
  global.PS.PaintCanvas = PaintCanvas;
})(window);
