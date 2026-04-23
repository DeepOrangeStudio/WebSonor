// scales.js — scale definitions, hue→timbre mapping, music helpers
(function (global) {
  'use strict';

  const SCALES = {
    pentaMajor:    { degrees: [0, 2, 4, 7, 9],             name: 'pentatonic major' },
    pentaMinor:    { degrees: [0, 3, 5, 7, 10],            name: 'pentatonic minor' },
    dorian:        { degrees: [0, 2, 3, 5, 7, 9, 10],      name: 'dorian' },
    mixolydian:    { degrees: [0, 2, 4, 5, 7, 9, 10],      name: 'mixolydian' },
    wholeTone:     { degrees: [0, 2, 4, 6, 8, 10],         name: 'whole tone' },
    // New scales
    phrygian:      { degrees: [0, 1, 3, 5, 7, 8, 10],      name: 'phrygian' },
    lydian:        { degrees: [0, 2, 4, 6, 7, 9, 11],      name: 'lydian' },
    harmonicMinor: { degrees: [0, 2, 3, 5, 7, 8, 11],      name: 'harmonic minor' },
    blues:         { degrees: [0, 3, 5, 6, 7, 10],         name: 'blues' }
  };

  // Choose scale from global image analysis (expanded from 5 to 9 scales)
  function chooseScale(g) {
    const { lumMean, satMean, contrastMean, edgeRatio } = g;

    // Very desaturated → whole tone (dreamy, no tension)
    if (satMean < 0.20) return 'wholeTone';

    // Very bright + pastel-ish → lydian (dreamy, bright)
    if (lumMean > 0.68 && satMean < 0.40) return 'lydian';

    // Very bright + saturated → pentatonic major (happy, open)
    if (lumMean > 0.60) return 'pentaMajor';

    // Very dark + dense edges → harmonic minor (dramatic, cinematic)
    if (lumMean < 0.30 && edgeRatio > 0.30) return 'harmonicMinor';

    // Very dark + saturated → phrygian (dark, intense, exotic)
    if (lumMean < 0.30 && satMean > 0.40) return 'phrygian';

    // Dark → pentatonic minor
    if (lumMean < 0.38) return 'pentaMinor';

    // Warm + medium contrast → blues
    const h = (g.palette[0] && g.palette[0].h) || 0;
    if ((h < 60 || h > 300) && contrastMean > 0.25 && contrastMean < 0.50) return 'blues';

    // Saturated + dark-ish → dorian
    if (satMean > 0.45 && lumMean < 0.55) return 'dorian';

    // Default
    return 'mixolydian';
  }

  // degree (can be negative or > scale length) → MIDI note number
  function degreeToMidi(scaleKey, degree, rootMidi) {
    if (rootMidi == null) rootMidi = 48; // C3
    const scale = SCALES[scaleKey];
    const len = scale.degrees.length;
    const octaveOffset = Math.floor(degree / len);
    const idx = ((degree % len) + len) % len;
    return rootMidi + octaveOffset * 12 + scale.degrees[idx];
  }

  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function midiToNoteName(midi) {
    const names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
    const oct = Math.floor(midi / 12) - 1;
    return names[((midi % 12) + 12) % 12] + oct;
  }

  // Hue → synth timbre (per spec table)
  function hueToTimbre(hue, sat, lum) {
    let h = ((hue % 360) + 360) % 360;
    let t;
    if (h < 30 || h >= 330)      t = { osc: 'sawtooth', harm: 1,   modIdx: 8,  hpf: 400 };
    else if (h < 60)             t = { osc: 'triangle', harm: 2,   modIdx: 4,  hpf: 350 };
    else if (h < 90)             t = { osc: 'square',   harm: 3,   modIdx: 3,  hpf: 500 };
    else if (h < 150)            t = { osc: 'triangle', harm: 1,   modIdx: 2,  hpf: 250 };
    else if (h < 210)            t = { osc: 'sine',     harm: 2,   modIdx: 1.5,hpf: 300 };
    else if (h < 260)            t = { osc: 'sine',     harm: 0.5, modIdx: 6,  hpf: 250 };
    else if (h < 300)            t = { osc: 'sawtooth', harm: 0.5, modIdx: 10, hpf: 400 };
    else                         t = { osc: 'square',   harm: 4,   modIdx: 5,  hpf: 450 };

    if (sat < 0.3) { t.osc = 'sine'; t.modIdx *= 0.5; }
    t.octaveShift = 0;
    if (lum > 0.85) t.octaveShift = 1;
    else if (lum < 0.15) t.octaveShift = -1;
    return t;
  }

  function padTimbreFromPalette(palette) {
    if (!palette || palette.length === 0) return { osc: 'triangle', detune: 0 };
    const totalW = palette.reduce((a, c) => a + (c.weight || 1), 0) || 1;
    const avgH = palette.reduce((a, c) => a + c.h * (c.weight || 1), 0) / totalW;
    const avgS = palette.reduce((a, c) => a + c.s * (c.weight || 1), 0) / totalW;
    if (avgS < 0.22) return { osc: 'triangle', detune: 0, flavor: 'pastel' };
    if (avgH < 60 || avgH > 300) return { osc: 'sawtooth', detune: 7, flavor: 'warm' };
    if (avgH >= 180 && avgH < 260) return { osc: 'sine', detune: 0, flavor: 'cool' };
    if (avgH >= 90 && avgH < 150)  return { osc: 'triangle', detune: 3, flavor: 'nature' };
    return { osc: 'triangle', detune: 5, flavor: 'neutral' };
  }

  // Build enriched chord (triad + optional extensions)
  // Returns array of scale degrees for a chord rooted at rootDeg
  function buildChord(scaleKey, rootDeg, enrichLevel) {
    // enrichLevel: 0 = triad, 1 = add 7th, 2 = add 7th + color tone (9th or sus4)
    const degs = [rootDeg, rootDeg + 2, rootDeg + 4]; // basic triad
    if (enrichLevel >= 1) {
      degs.push(rootDeg + 6); // 7th
    }
    if (enrichLevel >= 2) {
      // Alternate between add9 and sus4 feel
      if (rootDeg % 2 === 0) {
        degs.push(rootDeg + 8); // 9th (=2nd up an octave)
      } else {
        degs[1] = rootDeg + 3; // sus4 replaces the 3rd
      }
    }
    return degs;
  }

  // Determine chord enrichment level from analysis
  function chordEnrichLevel(g) {
    // More saturated + medium lum = richer chords
    if (g.satMean > 0.5 && g.lumMean > 0.35 && g.lumMean < 0.65) return 2;
    if (g.satMean > 0.3) return 1;
    return 0;
  }

  global.PS = global.PS || {};
  global.PS.scales = {
    SCALES, chooseScale, degreeToMidi, midiToFreq, midiToNoteName,
    hueToTimbre, padTimbreFromPalette, buildChord, chordEnrichLevel
  };
})(window);
