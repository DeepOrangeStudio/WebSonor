// sonifier.js — map analysis+profile → Tone.js events, schedule playback
// v4: all sound improvements — pan, velocity dynamics, ambient layer, arpeggios,
//     walking bass, enriched chords, expanded drums, per-pass FX, vibrato
(function (global) {
  'use strict';

  const S = global.PS.scales;
  const {
    SCALES, chooseScale, degreeToMidi, midiToFreq, midiToNoteName,
    hueToTimbre, buildChord, chordEnrichLevel
  } = S;

  let buses = null;
  let inst = null;
  let currentSynthKey = null;
  let rafActive = false;
  let passCounter = 0;

  const VARIATION_NAMES = [
    'baseline', 'octave bump', 'bass syncopation', 'pad inversion', 'drop'
  ];

  // =========================================================================
  //  SYNTH PRESETS
  // =========================================================================
  const SYNTH_PRESETS = {
    soft: () => ({
      melody: new Tone.FMSynth({ oscillator: { type: 'sine' }, harmonicity: 2, modulationIndex: 1.5, envelope: { attack: 0.03, decay: 0.4, sustain: 0.4, release: 1.2 } }),
      bass: new Tone.MonoSynth({ oscillator: { type: 'sine' }, envelope: { attack: 0.02, decay: 0.2, sustain: 0.3, release: 0.5 }, filter: { Q: 1 }, filterEnvelope: { attack: 0.02, decay: 0.2, sustain: 0.4, release: 0.3, baseFrequency: 80, octaves: 1.5 } }),
      pad: new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'sine' }, envelope: { attack: 2, decay: 0.5, sustain: 0.8, release: 3 } })
    }),
    warm: () => ({
      melody: new Tone.FMSynth({ oscillator: { type: 'sawtooth' }, harmonicity: 1, modulationIndex: 8, envelope: { attack: 0.005, decay: 0.2, sustain: 0.3, release: 0.5 } }),
      bass: new Tone.MonoSynth({ oscillator: { type: 'sawtooth' }, envelope: { attack: 0.005, decay: 0.15, sustain: 0.4, release: 0.3 }, filter: { Q: 2 }, filterEnvelope: { attack: 0.01, decay: 0.1, sustain: 0.2, release: 0.2, baseFrequency: 120, octaves: 2 } }),
      pad: new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'sawtooth' }, envelope: { attack: 0.8, decay: 0.3, sustain: 0.7, release: 1.8 } })
    }),
    dark: () => ({
      melody: new Tone.FMSynth({ oscillator: { type: 'triangle' }, harmonicity: 0.5, modulationIndex: 12, envelope: { attack: 0.02, decay: 0.8, sustain: 0.0, release: 0.4 } }),
      bass: new Tone.FMSynth({ oscillator: { type: 'sine' }, harmonicity: 0.5, modulationIndex: 3, envelope: { attack: 0.01, decay: 0.3, sustain: 0.6, release: 0.8 } }),
      pad: new Tone.PolySynth(Tone.AMSynth, { harmonicity: 2, envelope: { attack: 1.2, decay: 0.5, sustain: 0.8, release: 3 }, modulation: { type: 'square' } })
    }),
    chip: () => ({
      melody: new Tone.FMSynth({ oscillator: { type: 'square' }, harmonicity: 2, modulationIndex: 2, envelope: { attack: 0.001, decay: 0.05, sustain: 0.6, release: 0.08 } }),
      bass: new Tone.MonoSynth({ oscillator: { type: 'square' }, envelope: { attack: 0.001, decay: 0.1, sustain: 0.3, release: 0.1 }, filter: { Q: 3 }, filterEnvelope: { attack: 0.005, decay: 0.05, sustain: 0.2, release: 0.1, baseFrequency: 200, octaves: 2 } }),
      pad: new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'square' }, envelope: { attack: 0.02, decay: 0.2, sustain: 0.5, release: 0.3 } })
    }),
    cinematic: () => ({
      melody: new Tone.FMSynth({ oscillator: { type: 'triangle' }, harmonicity: 3, modulationIndex: 4, envelope: { attack: 0.05, decay: 0.4, sustain: 0.4, release: 0.8 } }),
      bass: new Tone.MonoSynth({ oscillator: { type: 'sawtooth' }, envelope: { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 }, filter: { Q: 1.5 }, filterEnvelope: { attack: 0.02, decay: 0.3, sustain: 0.3, release: 0.5, baseFrequency: 100, octaves: 2.5 } }),
      pad: new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'triangle' }, envelope: { attack: 2, decay: 0.6, sustain: 0.7, release: 3.5 } })
    })
  };

  // =========================================================================
  //  BUSES (persistent)
  // =========================================================================
  function initBuses() {
    if (buses) return buses;
    const master = new Tone.Limiter(-1).toDestination();
    const compressor = new Tone.Compressor({ threshold: -12, ratio: 2 }).connect(master);
    const reverb = new Tone.Reverb({ decay: 3, wet: 0.3 }).connect(compressor);
    reverb.generate().catch(() => {});

    // Melody chain: panner → HPF → delay → reverb
    const melodyPan = new Tone.Panner(0);
    const melodyHPF = new Tone.Filter(250, 'highpass');
    const melodyDelay = new Tone.FeedbackDelay({ delayTime: '8n', feedback: 0.2, wet: 0.15 });
    melodyPan.chain(melodyHPF, melodyDelay, reverb);

    // Per-pass FX (inserted after melody, before reverb) — bypass by default
    const melodyChorus = new Tone.Chorus({ frequency: 2.5, delayTime: 3.5, depth: 0.4, wet: 0 }).connect(melodyDelay);
    const padPhaser = new Tone.Phaser({ frequency: 0.3, octaves: 3, baseFrequency: 400, wet: 0 });

    const bassLPF = new Tone.Filter(220, 'lowpass');
    bassLPF.connect(compressor);

    const padDuck = new Tone.Gain(1);
    const padFilter = new Tone.Filter(800, 'lowpass');
    const padWidener = new Tone.StereoWidener(0.6);
    padFilter.chain(padPhaser, padDuck, padWidener, reverb);

    const drumBus = new Tone.Compressor({ threshold: -14, ratio: 4 }).connect(compressor);

    const kick = new Tone.MembraneSynth({ pitchDecay: 0.05, octaves: 4, envelope: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.1 } }).connect(drumBus);
    kick.volume.value = -2;

    const hihatFilter = new Tone.Filter(8000, 'bandpass'); hihatFilter.Q.value = 2;
    const hihat = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.02 } });
    hihat.volume.value = -18; hihat.chain(hihatFilter, drumBus);

    const snareFilter = new Tone.Filter(2000, 'bandpass'); snareFilter.Q.value = 1.2;
    const snare = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.15, sustain: 0, release: 0.05 } });
    snare.volume.value = -12; snare.chain(snareFilter, drumBus);

    // Expanded percussion
    const openHatFilter = new Tone.Filter(6000, 'highpass');
    const openHat = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.2, sustain: 0.05, release: 0.15 } });
    openHat.volume.value = -20; openHat.chain(openHatFilter, drumBus);

    const rimshot = new Tone.MetalSynth({ frequency: 400, envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.02 }, harmonicity: 5.1, modulationIndex: 16, resonance: 3000, octaves: 0.5 });
    rimshot.volume.value = -22; rimshot.connect(drumBus);

    const shakerFilter = new Tone.Filter(10000, 'highpass');
    const shaker = new Tone.NoiseSynth({ noise: { type: 'pink' }, envelope: { attack: 0.001, decay: 0.02, sustain: 0, release: 0.01 } });
    shaker.volume.value = -26; shaker.chain(shakerFilter, drumBus);

    // Ambient texture layer
    const ambientFilter = new Tone.Filter(800, 'lowpass');
    const ambientGain = new Tone.Gain(0);
    const ambient = new Tone.Noise('pink');
    ambient.chain(ambientFilter, ambientGain, reverb);

    buses = {
      master, compressor, reverb,
      melodyPan, melodyHPF, melodyDelay, melodyChorus,
      bassLPF,
      padDuck, padFilter, padWidener, padPhaser,
      drumBus, kick, hihat, snare, hihatFilter, snareFilter,
      openHat, openHatFilter, rimshot, shaker, shakerFilter,
      ambient, ambientFilter, ambientGain
    };
    return buses;
  }

  function configureInstruments(synthKey) {
    if (inst && currentSynthKey === synthKey) return inst;
    if (inst) {
      try { inst.melody && inst.melody.dispose(); } catch (e) {}
      try { inst.bass && inst.bass.dispose(); } catch (e) {}
      try { inst.pad && inst.pad.dispose(); } catch (e) {}
    }
    const built = SYNTH_PRESETS[synthKey]();
    built.melody.volume.value = -6;
    built.bass.volume.value = -4;
    built.pad.volume.value = -14;
    built.melody.connect(buses.melodyPan);
    built.bass.connect(buses.bassLPF);
    built.pad.connect(buses.padFilter);
    inst = built;
    currentSynthKey = synthKey;
    return inst;
  }

  // =========================================================================
  //  BUILD PLAN
  // =========================================================================
  function buildPlan(analysis, profile, options) {
    options = options || {};
    const { grid, global: g, cols, rows } = analysis;
    const scaleKey = options.scaleOverride || chooseScale(g);
    const rootMidi = profile.rootMidi;
    const density = options.density != null ? options.density : 0.6;
    const scaleLen = SCALES[scaleKey].degrees.length;
    const sc = profile.scenarioMap;
    const enrichLevel = chordEnrichLevel(g);

    // Per-column aggregates
    const colLum = [], colContrast = [], colSat = [], colHue = [];
    for (let c = 0; c < cols; c++) {
      let sL = 0, sC = 0, sS = 0, sCos = 0, sSin = 0;
      for (let r = 0; r < rows; r++) {
        sL += grid[r][c].lum; sC += grid[r][c].contrast; sS += grid[r][c].sat;
        const rad = grid[r][c].hue * Math.PI / 180;
        sCos += Math.cos(rad) * grid[r][c].sat; sSin += Math.sin(rad) * grid[r][c].sat;
      }
      colLum[c] = sL / rows; colContrast[c] = sC / rows; colSat[c] = sS / rows;
      let h = Math.atan2(sSin, sCos) * 180 / Math.PI;
      if (h < 0) h += 360;
      colHue[c] = h;
    }

    // ---- MELODY (all 4 measures, with pan + velocity dynamics + vibrato marking)
    const melodyNotes = [];
    let prevDegree = scaleLen + 2, prevDir = 1, consecSameDir = 0, sameCount = 0;
    const silenceThreshold = Math.max(0.05, 0.2 - density * 0.15);
    const perMeasure = 8;
    let notesInMeas = 0, silencesInMeas = 0, skipNext = false;
    let lastWasRest = true; // for accent-after-silence
    const melodyEnabled = (sc.melody != null);

    for (let c = 0; c < cols; c++) {
      if (skipNext) { skipNext = false; continue; }
      const idxInMeas = c % perMeasure;
      if (idxInMeas === 0) { notesInMeas = 0; silencesInMeas = 0; }

      const prevLum = c === 0 ? colLum[0] : colLum[c - 1];
      const deltaLum = colLum[c] - prevLum;
      const absD = Math.abs(deltaLum);
      let dir = Math.sign(deltaLum) || prevDir || 1;
      if (consecSameDir >= 4) dir = -prevDir;

      let jump;
      if (absD < 0.08) jump = 0;
      else if (absD < 0.22) jump = 1;
      else if (absD < 0.45) jump = 2;
      else jump = 3 + (Math.random() > 0.5 ? 1 : 0);

      let degree = prevDegree + dir * jump;
      if (jump === 0 && sameCount >= 2) degree = prevDegree + (Math.random() > 0.5 ? 1 : -1);

      const minD = scaleLen, maxD = 2 * scaleLen;
      while (degree > maxD) degree -= scaleLen;
      while (degree < minD) degree += scaleLen;

      const actualDir = Math.sign(degree - prevDegree);
      if (actualDir !== 0) { if (actualDir === prevDir) consecSameDir++; else consecSameDir = 1; prevDir = actualDir; }
      sameCount = (degree === prevDegree) ? sameCount + 1 : 0;

      const timbre = hueToTimbre(colHue[c], colSat[c], colLum[c]);
      const midi = degreeToMidi(scaleKey, degree, rootMidi) + 12 * timbre.octaveShift;

      // Velocity dynamics: crescendo over 4 measures + accent after silence + ghost notes
      const measure = Math.floor(c / perMeasure);
      const crescendo = 0.7 + (measure / 3) * 0.3; // 0.7 → 1.0
      let velocity = (0.35 + colSat[c] * 0.6) * crescendo;
      if (idxInMeas === 0 || idxInMeas === 4) velocity = Math.min(1, velocity + 0.15);
      if (lastWasRest) velocity = Math.min(1, velocity + 0.2); // accent after silence
      const isGhost = colContrast[c] < 0.10 && colSat[c] < 0.2;
      if (isGhost) velocity = 0.15;

      // Stereo pan from column position (-0.7 → +0.7)
      const pan = ((c / (cols - 1)) - 0.5) * 1.4;

      const isSilent = colContrast[c] < silenceThreshold && !isGhost;
      const remaining = perMeasure - idxInMeas - 1;
      const requiredSilences = Math.ceil(perMeasure * 0.25);
      const mustSilence = (silencesInMeas + remaining < requiredSilences) && velocity < 0.5;
      const bbs = `${measure}:${Math.floor(idxInMeas / 2)}:${(idxInMeas % 2) * 2}`;
      const canPlay = melodyEnabled && !isSilent && !mustSilence;

      if (!canPlay) {
        silencesInMeas++;
        melodyNotes.push({ col: c, time: bbs, rest: true });
        lastWasRest = true;
        continue;
      }

      let mode = 'normal';
      const canExtendFwd = (idxInMeas < perMeasure - 1) && (c < cols - 1);
      if (colContrast[c] > 0.55 && velocity > 0.55 && canExtendFwd) mode = 'subdivide';
      else if (colContrast[c] < 0.18 && canExtendFwd && Math.random() < 0.6) mode = 'hold';

      const baseNote = {
        col: c, midi, velocity, timbre, pan,
        noteName: midiToNoteName(midi),
        vibrato: mode === 'hold' // vibrato on held notes
      };

      if (mode === 'normal') {
        melodyNotes.push({ ...baseNote, time: bbs, duration: '8n' });
      } else if (mode === 'subdivide') {
        const bbsHalf = `${measure}:${Math.floor(idxInMeas / 2)}:${(idxInMeas % 2) * 2 + 1}`;
        melodyNotes.push({ ...baseNote, time: bbs, duration: '16n' });
        melodyNotes.push({ ...baseNote, time: bbsHalf, midi: midi + 12, velocity: velocity * 0.7, duration: '16n', noteName: midiToNoteName(midi + 12) });
      } else if (mode === 'hold') {
        melodyNotes.push({ ...baseNote, time: bbs, duration: '4n' });
        skipNext = true;
      }

      prevDegree = degree;
      notesInMeas++;
      lastWasRest = false;
    }

    // ---- BASS (all 4 measures, walking bass for warm/cinematic)
    const bassNotes = [];
    const useWalkingBass = (profile.synthKey === 'warm' || profile.synthKey === 'cinematic');
    if (sc.bass != null) {
      const lowerStart = Math.floor(rows * 0.75);
      if (useWalkingBass) {
        // Walking bass: step through scale degrees, changing direction on beat 1
        let walkDeg = 0;
        let walkDir = 1;
        for (let m = 0; m < 4; m++) {
          for (let beat = 0; beat < 4; beat++) {
            if (beat === 0) walkDir = (Math.random() > 0.5) ? 1 : -1;
            const midi = degreeToMidi(scaleKey, walkDeg, rootMidi - 12);
            bassNotes.push({ time: `${m}:${beat}:0`, midi, velocity: 0.8, noteName: midiToNoteName(midi) });
            walkDeg += walkDir;
            if (walkDeg > 4) { walkDeg = 3; walkDir = -1; }
            if (walkDeg < -2) { walkDeg = -1; walkDir = 1; }
          }
        }
      } else {
        for (let m = 0; m < 4; m++) {
          for (let beat = 0; beat < 4; beat++) {
            const colStart = m * 8 + beat * 2;
            let sC = 0, n = 0;
            for (let r = lowerStart; r < rows; r++) {
              for (let c = colStart; c < Math.min(cols, colStart + 2); c++) { sC += grid[r][c].contrast; n++; }
            }
            const avgContrast = sC / Math.max(1, n);
            let pick;
            if (avgContrast < 0.18) pick = [1, 0, 0, 0][beat];
            else if (avgContrast < 0.4) pick = [1, 0, 0, 5][beat];
            else pick = [1, 0, 1, 5][beat];
            if (!pick) continue;
            if (m === 3 && beat === 3) continue;
            let degree = (pick === 1) ? (Math.random() < 0.6 ? 0 : Math.random() < 0.7 ? 4 : 2) : 4;
            const midi = degreeToMidi(scaleKey, degree, rootMidi - 12);
            bassNotes.push({ time: `${m}:${beat}:0`, midi, velocity: 0.85, noteName: midiToNoteName(midi) });
          }
        }
      }
    }

    // ---- PAD (enriched chords, arpeggio for chip/cinematic)
    const padEvents = [];
    const useArpeggio = (profile.synthKey === 'chip' || profile.synthKey === 'cinematic');
    if (sc.pad != null) {
      for (let m = 0; m < 4; m++) {
        const rootDeg = profile.progression[m % profile.progression.length];
        const chordDegs = buildChord(scaleKey, rootDeg, enrichLevel);
        const freqs = chordDegs.map(d => midiToFreq(degreeToMidi(scaleKey, d, rootMidi)));

        if (useArpeggio) {
          // Arpeggio: cycle through chord tones
          const arpSpeed = profile.synthKey === 'chip' ? 4 : 2; // notes per beat
          const stepsPerMeasure = 4 * arpSpeed;
          for (let step = 0; step < stepsPerMeasure; step++) {
            const noteIdx = step % freqs.length;
            const beat = Math.floor(step / arpSpeed);
            const sub = step % arpSpeed;
            const subDiv = arpSpeed === 4 ? sub : sub * 2; // 16th or 8th
            padEvents.push({
              time: `${m}:${beat}:${subDiv}`,
              freqs: [freqs[noteIdx]],
              duration: arpSpeed === 4 ? '16n' : '8n',
              isArp: true
            });
          }
        } else {
          padEvents.push({ time: `${m}:0:0`, freqs, duration: '2m' });
        }
      }
    }

    // ---- DRUMS (all 4 measures, expanded percussion)
    const drumEvents = [];
    if (sc.drumsKick != null) {
      const edgeRatio = g.edgeRatio;
      const kickPat = edgeRatio < 0.15 ? [1,0,0,0,0,0,0,0, 1,0,0,0,0,0,0,0]
                    : edgeRatio < 0.35 ? [1,0,0,0,1,0,0,0, 1,0,0,0,1,0,0,0]
                    :                    [1,0,0,0,1,0,0,1, 1,0,0,0,1,0,0,0];
      const hatPat  = edgeRatio < 0.15 ? new Array(16).fill(0)
                    :                    [0,0,1,0,0,0,1,0, 0,0,1,0,0,0,1,0];
      const snarePat= edgeRatio < 0.35 ? new Array(16).fill(0)
                    :                    [0,0,0,0,1,0,0,0, 0,0,0,0,1,0,0,0];
      // Expanded: open hihat on off-beats, rimshot on diagonals, shaker on texture
      const openHatPat = edgeRatio > 0.25 ? [0,0,0,0,0,0,0,0, 0,0,0,0,0,0,1,0] : new Array(16).fill(0);
      const rimshotPat = g.contrastMean > 0.35 ? [0,0,0,0,0,0,0,0, 0,0,0,1,0,0,0,0] : new Array(16).fill(0);
      const shakerPat = edgeRatio > 0.30 ? [0,1,0,1,0,1,0,1, 0,1,0,1,0,1,0,1] : new Array(16).fill(0);

      for (let m = 0; m < 4; m++) {
        for (let step = 0; step < 16; step++) {
          const beat = Math.floor(step / 4);
          const sx = step % 4;
          const t = `${m}:${beat}:${sx}`;
          if (kickPat[step]) drumEvents.push({ time: t, type: 'kick' });
          if (hatPat[step] && density > 0.3) drumEvents.push({ time: t, type: 'hihat' });
          if (snarePat[step]) drumEvents.push({ time: t, type: 'snare' });
          if (openHatPat[step]) drumEvents.push({ time: t, type: 'openhat' });
          if (rimshotPat[step] && density > 0.4) drumEvents.push({ time: t, type: 'rimshot' });
          if (shakerPat[step] && density > 0.5) drumEvents.push({ time: t, type: 'shaker' });
        }
      }
    }

    // ---- TRANSITIONS
    const transitions = {};
    if (sc.drumsKick != null) {
      transitions.drumFill = [
        { time: '3:3:0', type: 'hihat' }, { time: '3:3:1', type: 'hihat' },
        { time: '3:3:2', type: 'snare' }, { time: '3:3:3', type: 'hihat' }
      ];
    }
    if (sc.bass != null) {
      const fifthMidi = degreeToMidi(scaleKey, 4, rootMidi - 12);
      transitions.bassTurnaround = { time: '3:3:2', midi: fifthMidi, velocity: 0.75 };
    }
    if (sc.melody != null) {
      const pickupMidi = degreeToMidi(scaleKey, scaleLen, rootMidi);
      transitions.melodyPickup = {
        time: '3:3:3', midi: pickupMidi, velocity: 0.55, duration: '16n',
        timbre: hueToTimbre(colHue[0], colSat[0], colLum[0])
      };
    }

    // ---- AMBIENT texture config
    const ambientConfig = {
      type: (profile.warm) ? 'brown' : 'pink',
      filterFreq: profile.warm ? 400 : (profile.dark ? 2000 : 800),
      gain: 0.06
    };

    return {
      profile, scaleKey, scaleName: SCALES[scaleKey].name,
      rootMidi, density, enrichLevel,
      melodyNotes, bassNotes, padEvents, drumEvents,
      transitions, ambientConfig, useArpeggio,
      analysis
    };
  }

  // =========================================================================
  //  PLAY
  // =========================================================================
  async function play(plan, options) {
    options = options || {};
    const shouldLoop = options.loop !== false;
    await Tone.start();
    initBuses();
    configureInstruments(plan.profile.synthKey);

    const g = plan.analysis.global;
    buses.reverb.decay = 2 + (1 - g.satMean) * 3;
    buses.reverb.wet.value = 0.3;
    buses.melodyDelay.feedback.value = 0.15 + g.contrastMean * 0.2;
    buses.padFilter.frequency.value = 400 + g.satMean * 1800;

    // Reset per-pass FX
    buses.melodyChorus.wet.value = 0;
    buses.padPhaser.wet.value = 0;

    // Ambient texture layer
    const ac = plan.ambientConfig;
    try {
      buses.ambient.type = ac.type;
      buses.ambientFilter.frequency.value = ac.filterFreq;
      buses.ambientGain.gain.value = ac.gain;
      buses.ambient.start();
    } catch (e) {}

    const bpm = options.bpm || plan.profile.bpm;
    Tone.Transport.bpm.value = bpm;
    Tone.Transport.cancel(0);
    Tone.Transport.position = 0;
    Tone.Transport.swingSubdivision = '8n';
    Tone.Transport.swing = plan.profile.swingAmt;

    if (shouldLoop) {
      Tone.Transport.loop = true;
      Tone.Transport.loopStart = 0;
      Tone.Transport.loopEnd = '4:0:0';
    } else {
      Tone.Transport.loop = false;
    }

    passCounter = 0;
    const sc = plan.profile.scenarioMap;
    const jitter = plan.profile.jitterSec;
    const jitterTime = () => (Math.random() - 0.5) * jitter;
    const getMeasure = bbs => parseInt(bbs.split(':')[0], 10);

    // ---- MELODY
    plan.melodyNotes.forEach(note => {
      if (note.rest) return;
      const m = getMeasure(note.time);
      Tone.Transport.schedule(time => {
        if (passCounter === 0 && sc.melody != null && m < sc.melody) return;
        const p = passCounter % 5;
        let midi = note.midi;
        if (p === 1 && m === 2) midi += 12;

        // Stereo pan
        buses.melodyPan.pan.setValueAtTime(note.pan, time);

        const t = note.timbre;
        try {
          inst.melody.set({ harmonicity: t.harm, modulationIndex: t.modIdx });
          buses.melodyHPF.frequency.setValueAtTime(t.hpf, time);
        } catch (e) {}

        // Vibrato on held notes
        if (note.vibrato) {
          try {
            inst.melody.frequency.setValueAtTime(midiToFreq(midi), time);
            // Subtle vibrato: ±15 cents at 5Hz for duration of note
            const vibDepth = midiToFreq(midi) * 0.009;
            const dur = Tone.Time(note.duration || '4n').toSeconds();
            for (let vt = 0.05; vt < dur; vt += 0.2) {
              inst.melody.frequency.setValueAtTime(
                midiToFreq(midi) + Math.sin(vt * 5 * Math.PI * 2) * vibDepth,
                time + vt
              );
            }
          } catch (e) {}
        }

        inst.melody.triggerAttackRelease(
          midiToFreq(midi), note.duration || '8n', time + jitterTime(), note.velocity
        );
        if (options.onMelodyNote) {
          Tone.Draw.schedule(() => options.onMelodyNote(note, time), time);
        }
      }, note.time);
    });

    // ---- BASS
    plan.bassNotes.forEach(note => {
      const m = getMeasure(note.time);
      Tone.Transport.schedule(time => {
        if (passCounter === 0 && sc.bass != null && m < sc.bass) return;
        if (passCounter % 5 === 4 && m === 0) return;
        inst.bass.triggerAttackRelease(
          midiToFreq(note.midi), '8n', time + jitterTime() * 0.5, note.velocity
        );
        if (options.onBassNote) Tone.Draw.schedule(() => options.onBassNote(note, time), time);
      }, note.time);
    });

    // Pass 2 extra bass syncopation
    if (sc.bass != null) {
      for (let m = 0; m < 4; m++) {
        for (const offbeat of [`${m}:1:2`, `${m}:3:2`]) {
          Tone.Transport.schedule(time => {
            if (passCounter % 5 !== 2) return;
            const midi = degreeToMidi(plan.scaleKey, 0, plan.rootMidi - 12);
            inst.bass.triggerAttackRelease(midiToFreq(midi), '16n', time + jitterTime() * 0.3, 0.65);
          }, offbeat);
        }
      }
    }

    // ---- PAD
    plan.padEvents.forEach(ev => {
      const m = getMeasure(ev.time);
      Tone.Transport.schedule(time => {
        if (passCounter === 0 && sc.pad != null && m < sc.pad) return;
        const p = passCounter % 5;
        let freqs = ev.freqs;
        if (p === 3 && freqs.length >= 3) {
          freqs = [freqs[0] * 2, freqs[1], freqs[2] * 1.5];
        }
        const vel = ev.isArp ? 0.4 : 0.55;
        inst.pad.triggerAttackRelease(freqs, ev.duration, time, vel);
        if (options.onPadChord && !ev.isArp) Tone.Draw.schedule(() => options.onPadChord(ev, time), time);
      }, ev.time);
    });

    // ---- DRUMS
    plan.drumEvents.forEach(ev => {
      const m = getMeasure(ev.time);
      Tone.Transport.schedule(time => {
        if (passCounter === 0 && sc.drumsKick != null) {
          if (m < sc.drumsKick) return;
          if (ev.type !== 'kick' && (sc.drumsFull == null || m < sc.drumsFull)) return;
        }
        if (passCounter % 5 === 4 && m === 0) return;
        switch (ev.type) {
          case 'kick':
            buses.kick.triggerAttackRelease('C1', '8n', time, 1);
            buses.padDuck.gain.cancelScheduledValues(time);
            buses.padDuck.gain.setValueAtTime(0.55, time);
            buses.padDuck.gain.linearRampToValueAtTime(1, time + 0.08);
            if (options.onKick) Tone.Draw.schedule(() => options.onKick(time), time);
            break;
          case 'hihat': buses.hihat.triggerAttackRelease('32n', time); break;
          case 'snare': buses.snare.triggerAttackRelease('16n', time, 0.8); break;
          case 'openhat': buses.openHat.triggerAttackRelease('8n', time, 0.5); break;
          case 'rimshot': buses.rimshot.triggerAttackRelease('32n', time, 0.4); break;
          case 'shaker': buses.shaker.triggerAttackRelease('64n', time, 0.3); break;
        }
      }, ev.time);
    });

    // ---- TRANSITIONS
    const tr = plan.transitions;
    if (tr.drumFill) {
      tr.drumFill.forEach(ev => {
        Tone.Transport.schedule(time => {
          if (sc.drumsKick == null) return;
          if (ev.type === 'hihat') buses.hihat.triggerAttackRelease('32n', time, 0.7);
          else if (ev.type === 'snare') buses.snare.triggerAttackRelease('16n', time, 0.6);
        }, ev.time);
      });
    }
    if (tr.bassTurnaround) {
      Tone.Transport.schedule(time => {
        if (sc.bass == null) return;
        inst.bass.triggerAttackRelease(midiToFreq(tr.bassTurnaround.midi), '8n', time, tr.bassTurnaround.velocity);
      }, tr.bassTurnaround.time);
    }
    if (tr.melodyPickup) {
      const pk = tr.melodyPickup;
      Tone.Transport.schedule(time => {
        if (sc.melody == null) return;
        const t = pk.timbre;
        try { inst.melody.set({ harmonicity: t.harm, modulationIndex: t.modIdx }); } catch (e) {}
        inst.melody.triggerAttackRelease(midiToFreq(pk.midi), pk.duration || '16n', time, pk.velocity);
      }, pk.time);
    }

    // ---- PER-PASS EFFECTS: applied on wrap
    function applyPassEffects(p) {
      const v = p % 5;
      // Pass 2: chorus on melody
      buses.melodyChorus.wet.value = (v === 2) ? 0.4 : 0;
      // Pass 3: phaser on pad
      buses.padPhaser.wet.value = (v === 3) ? 0.5 : 0;
      // Pass 4 (drop): cut reverb
      buses.reverb.wet.value = (v === 4) ? 0.08 : 0.3;
    }

    // ---- Duration & RAF
    const secPerBeat = 60 / bpm;
    const durationSec = 4 * 4 * secPerBeat;

    if (!shouldLoop) {
      Tone.Transport.scheduleOnce(time => {
        Tone.Transport.stop(time + 0.05);
        Tone.Draw.schedule(() => { if (options.onEnd) options.onEnd(); }, time);
      }, '4:0:0');
    }

    rafActive = true;
    const startedAt = performance.now();
    let lastProgress = 0;

    const tickLoop = () => {
      if (!rafActive) return;
      const nowSec = (performance.now() - startedAt) / 1000;
      const progress = shouldLoop
        ? (Tone.Transport.seconds % durationSec) / durationSec
        : Math.min(1, Tone.Transport.seconds / durationSec);
      if (shouldLoop && progress < lastProgress - 0.3) {
        passCounter++;
        applyPassEffects(passCounter);
        if (options.onPassChange) {
          options.onPassChange(passCounter, passCounter % 5, VARIATION_NAMES[passCounter % 5]);
        }
      }
      lastProgress = progress;
      if (options.onScanTick) options.onScanTick(progress, nowSec);
      if (!shouldLoop && progress >= 1) { rafActive = false; return; }
      requestAnimationFrame(tickLoop);
    };

    Tone.Transport.start('+0.05');
    requestAnimationFrame(tickLoop);
  }

  // =========================================================================
  //  STOP
  // =========================================================================
  function stop() {
    rafActive = false;
    passCounter = 0;
    try {
      Tone.Transport.stop();
      Tone.Transport.cancel(0);
      Tone.Transport.position = 0;
      Tone.Transport.loop = false;
      if (inst && inst.pad) inst.pad.releaseAll();
      if (buses) {
        try { buses.ambient.stop(); } catch (e) {}
        buses.melodyChorus.wet.value = 0;
        buses.padPhaser.wet.value = 0;
        buses.reverb.wet.value = 0.3;
        buses.ambientGain.gain.value = 0;
      }
    } catch (e) {}
  }

  global.PS = global.PS || {};
  global.PS.sonifier = { buildPlan, play, stop };
})(window);
