// paint-bridge.js — connects PaintCanvas + shape analysis to the PixelScore audio pipeline
// Depends on: PS.PaintCanvas, PS.paintShapes, PS.analyzer, PS.profile, PS.sonifier, PS.scales
// Does NOT modify any existing module. Pure glue code.
(function (global) {
  'use strict';

  const PS = global.PS;

  class PaintBridge {
    constructor() {
      this.paintCanvas = null;
      this.isPlaying = false;
      this.currentAnalysis = null;
      this.currentProfile = null;
      this.currentPlan = null;
      this.currentShapes = null;
      this.density = 0.6;

      // Progressive layer entry based on coverage
      this.layerThresholds = {
        pad:    0.03,
        bass:   0.10,
        drums:  0.20,
        melody: 0.08
      };

      // Callbacks for UI updates
      this.onProfileUpdate = null;
      this.onLayerChange = null;
      this.onShapeUpdate = null;  // (shapeData) => {}
    }

    attach(paintCanvas) {
      this.paintCanvas = paintCanvas;
      paintCanvas.onStroke = (snapshot) => this._onPaintChange(snapshot);
      paintCanvas.onChange = (snapshot) => this._onPaintChange(snapshot);
    }

    _onPaintChange(snapshot) {
      // Standard image analysis
      const analysis = PS.analyzer.analyzeImage(snapshot.canvas);
      this.currentAnalysis = analysis;

      // Shape analysis (blobs, symmetry, direction)
      const shapes = PS.paintShapes.analyzeShapes(
        snapshot.canvas, this.paintCanvas.opts.backgroundColor
      );
      this.currentShapes = shapes;

      // Build profile
      const profile = PS.profile.profileFromAnalysis(analysis);
      this.currentProfile = profile;

      // Layer activation by coverage
      const cov = snapshot.coverage;
      const activeLayers = {
        pad:    cov >= this.layerThresholds.pad,
        bass:   cov >= this.layerThresholds.bass,
        drums:  cov >= this.layerThresholds.drums,
        melody: cov >= this.layerThresholds.melody
      };

      const coverageScenario = {
        pad:       activeLayers.pad ? 0 : null,
        bass:      activeLayers.bass ? 0 : null,
        drumsKick: activeLayers.drums ? 0 : null,
        drumsFull: activeLayers.drums ? 0 : null,
        melody:    activeLayers.melody ? 0 : null
      };

      const patchedProfile = {
        ...profile,
        scenarioMap: coverageScenario,
        scenario: 'paint'
      };

      // Draw live overlay on paint canvas
      if (this.paintCanvas && shapes.blobCount > 0) {
        this.paintCanvas.drawOverlay(shapes, analysis);
      }

      // Notify UI
      if (this.onProfileUpdate) this.onProfileUpdate(patchedProfile, analysis);
      if (this.onLayerChange) this.onLayerChange(activeLayers, cov);
      if (this.onShapeUpdate) this.onShapeUpdate(shapes, snapshot);

      // If playing, rebuild
      if (this.isPlaying) {
        this._rebuildAndContinue(analysis, patchedProfile, shapes, snapshot);
      }
    }

    async _rebuildAndContinue(analysis, profile, shapes, snapshot) {
      PS.sonifier.stop();

      // Build plan from standard pipeline
      const plan = PS.sonifier.buildPlan(analysis, profile, {
        density: this.density
      });

      // Apply shape-based modifications to the plan
      this._applyShapeModifiers(plan, shapes, snapshot);

      this.currentPlan = plan;

      await PS.sonifier.play(plan, {
        bpm: profile.bpm,
        density: this.density,
        loop: true,
        onMelodyNote: this._onMelodyNote,
        onKick: this._onKick,
        onScanTick: this._onScanTick,
        onPassChange: this._onPassChange
      });
    }

    // ================================================================
    //  SHAPE → MUSIC MODIFIERS (applied post-buildPlan)
    // ================================================================
    _applyShapeModifiers(plan, shapes, snapshot) {
      if (!shapes || !plan.melodyNotes) return;

      // ---- 1. Stroke speed → velocity scaling
      // Fast strokes = louder, slow strokes = softer
      const speedFactor = 0.6 + (snapshot.avgStrokeSpeed || 0) * 0.8; // 0.6 - 1.4
      plan.melodyNotes.forEach(n => {
        if (!n.rest) {
          n.velocity = Math.min(1, n.velocity * speedFactor);
        }
      });

      // ---- 2. Dominant direction → note duration bias
      // Horizontal shapes (dir > 0.3) → prefer longer notes (legato)
      // Vertical shapes (dir < -0.3) → prefer shorter notes (staccato)
      const dir = shapes.dominantDirection;
      if (Math.abs(dir) > 0.25) {
        plan.melodyNotes.forEach(n => {
          if (n.rest) return;
          if (dir > 0.3 && n.duration === '8n') {
            // Horizontal → stretch some 8th notes to quarter notes (legato)
            if (Math.random() < dir * 0.5) n.duration = '4n';
          } else if (dir < -0.3 && n.duration === '8n') {
            // Vertical → shorten some 8th notes to 16th notes (staccato)
            if (Math.random() < Math.abs(dir) * 0.5) n.duration = '16n';
          }
        });
      }

      // ---- 3. Blob count → drum pattern density
      // Few blobs (1-2) → sparse drums, many blobs (5+) → dense
      if (plan.drumEvents) {
        const blobDensity = Math.min(1, shapes.blobCount / 8);
        if (blobDensity < 0.3) {
          // Remove hihats and shakers for sparse feel
          plan.drumEvents = plan.drumEvents.filter(e =>
            e.type !== 'hihat' && e.type !== 'shaker' && e.type !== 'rimshot'
          );
        }
        // Many blobs: add extra hihat hits on off-beats
        if (blobDensity > 0.7 && shapes.blobCount > 5) {
          const existingTimes = new Set(plan.drumEvents.map(e => e.time));
          for (let m = 0; m < 4; m++) {
            for (const sx of ['1', '3']) {
              const t = `${m}:1:${sx}`;
              const t2 = `${m}:3:${sx}`;
              if (!existingTimes.has(t)) plan.drumEvents.push({ time: t, type: 'hihat' });
              if (!existingTimes.has(t2)) plan.drumEvents.push({ time: t2, type: 'hihat' });
            }
          }
        }
      }

      // ---- 4. Blob size variance → melodic jump range
      // All same size → stepwise motion. Very different sizes → big jumps.
      if (shapes.sizeVariance > 1.5) {
        plan.melodyNotes.forEach(n => {
          if (n.rest) return;
          // Boost occasional notes by an octave for contrast
          if (Math.random() < 0.15) n.midi += 12;
        });
      }

      // ---- 5. Symmetry → call & response
      // High symmetry (> 0.75) → second half of each measure mirrors the first half
      if (shapes.symmetry > 0.75) {
        for (let m = 0; m < 4; m++) {
          const measureNotes = plan.melodyNotes.filter(n => {
            if (n.rest) return false;
            const nm = parseInt(n.time.split(':')[0], 10);
            return nm === m;
          });
          // Mirror: copy first 4 notes to the last 4 positions (reversed pitch direction)
          const firstHalf = measureNotes.slice(0, 4).filter(n => !n.rest);
          const secondHalf = measureNotes.slice(4, 8).filter(n => !n.rest);
          if (firstHalf.length >= 2 && secondHalf.length >= 2) {
            for (let i = 0; i < Math.min(firstHalf.length, secondHalf.length); i++) {
              const src = firstHalf[firstHalf.length - 1 - i]; // reversed
              secondHalf[i].midi = src.midi;
              secondHalf[i].velocity = src.velocity * 0.85; // slightly softer echo
              secondHalf[i].noteName = src.noteName;
            }
          }
        }
      }

      // ---- 6. Largest blob elongation → pad arpeggio vs sustained
      if (shapes.blobs.length > 0) {
        const mainBlob = shapes.blobs[0];
        if (mainBlob.elongation > 3 && mainBlob.aspectRatio > 1.5) {
          // Very horizontal → force sustained pad (even if profile says arp)
          plan.padEvents.forEach(e => {
            if (e.isArp) {
              e.duration = '2m';
              e.isArp = false;
            }
          });
        }
      }
    }

    // Start playback
    async start() {
      if (!this.paintCanvas || !this.currentAnalysis) {
        if (this.paintCanvas) {
          const snapshot = this.paintCanvas.getSnapshot();
          this._onPaintChange(snapshot);
        }
        if (!this.currentAnalysis) return;
      }

      const profile = this.currentProfile;
      const coverageScenario = {
        pad: 0, bass: 0, drumsKick: 0, drumsFull: 0, melody: 0
      };
      const patchedProfile = { ...profile, scenarioMap: coverageScenario, scenario: 'paint' };

      const plan = PS.sonifier.buildPlan(this.currentAnalysis, patchedProfile, {
        density: this.density
      });

      // Apply shape modifiers
      if (this.currentShapes && this.paintCanvas) {
        this._applyShapeModifiers(plan, this.currentShapes, this.paintCanvas.getSnapshot());
      }

      this.currentPlan = plan;
      this.isPlaying = true;

      await PS.sonifier.play(plan, {
        bpm: patchedProfile.bpm,
        density: this.density,
        loop: true,
        onMelodyNote: this._onMelodyNote,
        onKick: this._onKick,
        onScanTick: this._onScanTick,
        onPassChange: this._onPassChange
      });
    }

    stop() {
      this.isPlaying = false;
      PS.sonifier.stop();
    }

    setDensity(d) { this.density = d; }

    _onMelodyNote = () => {};
    _onKick = () => {};
    _onScanTick = () => {};
    _onPassChange = () => {};

    destroy() {
      this.stop();
      if (this.paintCanvas) this.paintCanvas.destroy();
    }
  }

  global.PS = global.PS || {};
  global.PS.PaintBridge = PaintBridge;
})(window);
