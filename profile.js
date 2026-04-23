// profile.js — derives a full musical profile from an image analysis
// Decides: root note, BPM, scenario (dramaturgy), synth palette, progression, swing/jitter
(function (global) {
  'use strict';

  // Scenarios = dramaturgy. Each field = measure at which the layer enters.
  // null = layer doesn't play at all.
  const SCENARIOS = {
    classic: { pad: 0, bass: 1, drumsKick: 2, drumsFull: 3, melody: 3 },
    stab:    { melody: 0, pad: 1, bass: 2, drumsKick: 2, drumsFull: 3 },
    tension: { drumsKick: 0, bass: 1, pad: 2, drumsFull: 3, melody: 3 },
    ambient: { pad: 0, melody: 2, bass: null, drumsKick: null, drumsFull: null },
    drop:    { drumsKick: 0, pad: 1, bass: 1, drumsFull: 1, melody: 2 }
  };

  // Progression = 4 chord roots (degrees in the current scale)
  // Works for any scale length since degrees will wrap gracefully
  const PROGRESSIONS = {
    classic:  [0, 3, 4, 0],
    ascend:   [0, 2, 3, 4],
    descend:  [4, 3, 2, 0],
    pendulum: [0, 4, 0, 3],
    drift:    [0, 2, 4, 2]
  };

  function profileFromAnalysis(analysis) {
    const g = analysis.global;
    const h = (g.palette[0] && g.palette[0].h) || 0;

    // -- 1. Root MIDI from dominant hue
    let rootMidi;
    if (h < 30 || h >= 330)      rootMidi = 45; // A2 (red)
    else if (h < 60)             rootMidi = 50; // D3 (orange)
    else if (h < 120)            rootMidi = 55; // G3 (yellow-green)
    else if (h < 210)            rootMidi = 53; // F3 (green-cyan)
    else if (h < 270)            rootMidi = 52; // E3 (blue)
    else                         rootMidi = 47; // B2 (violet)

    // -- 2. Auto BPM from edges + luminosity
    const bpm = Math.max(60, Math.min(140,
      Math.round(62 + g.edgeRatio * 85 + (1 - g.lumMean) * 18)
    ));

    // -- 3. Mood flags
    const warm = (h < 60 || h > 300);
    const bright = g.lumMean > 0.55;
    const dark = g.lumMean < 0.38;
    const saturated = g.satMean > 0.4;
    const pastel = g.satMean < 0.28;
    const dense = g.edgeRatio > 0.35;

    // -- 4. Scenario (dramaturgy)
    let scenario;
    if (pastel)               scenario = 'ambient';
    else if (dark && dense)   scenario = 'drop';
    else if (dark)            scenario = 'tension';
    else if (bright && warm)  scenario = 'stab';
    else                      scenario = 'classic';

    // -- 5. Synth palette
    let synthKey;
    if (pastel)                  synthKey = 'soft';
    else if (dark && !warm)      synthKey = 'dark';
    else if (warm && saturated)  synthKey = 'warm';
    else if (dense && bright)    synthKey = 'chip';
    else                         synthKey = 'cinematic';

    // -- 6. Progression
    let progKey;
    if (bright && warm)      progKey = 'classic';
    else if (dark)           progKey = 'descend';
    else if (dense)          progKey = 'pendulum';
    else if (pastel)         progKey = 'drift';
    else                     progKey = 'ascend';

    // -- 7. Humanization
    const swingAmt = Math.min(0.35, g.satMean * 0.4);
    const jitterSec = dense ? 0.014 : 0.007;

    return {
      rootMidi,
      bpm,
      scenario,
      scenarioMap: SCENARIOS[scenario],
      synthKey,
      progKey,
      progression: PROGRESSIONS[progKey],
      warm, bright, dark, saturated, pastel, dense,
      swingAmt, jitterSec,
      dominantHue: h
    };
  }

  function describeProfile(p) {
    const noteNames = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
    const rootName = noteNames[p.rootMidi % 12] + (Math.floor(p.rootMidi / 12) - 1);
    return `${rootName} · ${p.bpm}bpm · ${p.scenario} · ${p.synthKey} synths · ${p.progKey}`;
  }

  global.PS = global.PS || {};
  global.PS.profile = { profileFromAnalysis, describeProfile, SCENARIOS, PROGRESSIONS };
})(window);
