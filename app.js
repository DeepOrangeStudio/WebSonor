// app.js — orchestrator: DOM wiring, UX flow
(function () {
  'use strict';

  const PS = window.PS;
  const { analyzer, sonifier, codewriter, visuals, profile, strudelExport } = PS;

  const $ = id => document.getElementById(id);
  const stage = $('stage');
  const bgImage = $('bg-image');
  const scanline = $('scanline');
  const imgContainer = $('image-container');
  const dropZone = $('drop-zone');
  const chooseBtn = $('choose-btn');
  const fileInput = $('file-input');
  const playBtn = $('play-btn');
  const newBtn = $('new-btn');
  const controls = $('controls');
  const infoBar = $('info-bar');
  const infoText = $('info-text');
  const bpmInput = $('bpm');
  const bpmVal = $('bpm-val');
  const densityInput = $('density');
  const codeText = $('code-text');

  let state = 'idle';
  let currentAnalysis = null;
  let currentProfile = null;
  let currentPlan = null;
  let currentProgress = 0;
  const writer = new codewriter.CodeWriter(codeText);

  visuals.setupIdleAnimation(bgImage, scanline, imgContainer);

  // ---- File handling
  chooseBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', e => {
    const file = e.target.files && e.target.files[0];
    if (file) loadFile(file);
  });

  ['dragenter', 'dragover'].forEach(ev => {
    dropZone.addEventListener(ev, e => {
      e.preventDefault(); dropZone.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach(ev => {
    dropZone.addEventListener(ev, e => {
      e.preventDefault(); dropZone.classList.remove('dragover');
    });
  });
  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) loadFile(file);
  });

  stage.addEventListener('dragover', e => e.preventDefault());
  stage.addEventListener('drop', e => {
    e.preventDefault();
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) loadFile(file);
  });

  async function loadFile(file) {
    // Always clean up previous state fully
    if (state === 'playing') sonifier.stop();
    visuals.hideScan();
    visuals.clearOverlay();
    visuals.hideLiveReadout();
    writer.reset();

    const url = URL.createObjectURL(file);
    try {
      const img = await visuals.loadImage(url);
      bgImage.src = url;
      bgImage.classList.add('loaded');

      // Analyze
      currentAnalysis = analyzer.analyzeImage(img);
      currentProfile = profile.profileFromAnalysis(currentAnalysis);

      // Hide drop zone, show info bar with "analyzing..." text
      dropZone.classList.add('hidden');
      infoBar.hidden = false;
      infoText.textContent = 'analyzing...';

      // Hide controls during animation
      controls.hidden = true;

      // Run HUD analysis animation (~3s)
      await visuals.runAnalysisAnimation(currentAnalysis);

      // Auto-set BPM from profile
      bpmInput.value = currentProfile.bpm;
      bpmVal.textContent = currentProfile.bpm;

      // Show controls + full info
      controls.hidden = false;
      infoText.textContent = profile.describeProfile(currentProfile) + ' · press Play';

      state = 'loaded';
      writer.reset();
      fileInput.value = ''; // allow re-uploading same file
    } catch (err) {
      console.error(err);
      alert('Could not load image: ' + err.message);
    }
  }

  // ---- Playback
  function renderInfo(pass, variationName) {
    const bpm = bpmInput.value;
    const density = densityInput.value;
    let text = profile.describeProfile(currentProfile) +
      ` · ${bpm}bpm · density ${density}%`;
    if (pass != null && pass > 0) {
      text += ` · pass ${pass + 1} → ${variationName}`;
    } else if (state === 'playing') {
      text += ` · pass 1 → baseline`;
    }
    infoText.textContent = text;
  }

  playBtn.addEventListener('click', async () => {
    if (state === 'playing') stopPlayback();
    else await startPlayback();
  });

  async function startPlayback() {
    if (!currentAnalysis || !currentProfile) return;
    const bpm = Number(bpmInput.value);
    const density = Number(densityInput.value) / 100;

    currentPlan = sonifier.buildPlan(currentAnalysis, currentProfile, { density });

    const lines = codewriter.generatePseudoCode(currentPlan);
    writer.reset();
    writer.queueLines(lines);

    const secPerBar = (60 / bpm) * 4;
    state = 'playing';
    playBtn.textContent = '■ Stop';
    renderInfo(0, 'baseline');
    visuals.showPlaybackHud();

    // Show Strudel export button
    const strudelBtn = $('strudel-btn');
    if (strudelBtn) strudelBtn.hidden = false;

    const hl = codewriter.CodeWriter.highlightLayer;
    await sonifier.play(currentPlan, {
      bpm, density,
      onMelodyNote: () => { visuals.pulseImage(0.005); hl('melody'); },
      onKick: () => {
        visuals.pulseImage(0.015);
        visuals.triggerKickFlash(currentProgress);
        hl('drums');
      },
      onBassNote: () => { hl('bass'); },
      onPadChord: () => { hl('pad'); },
      onScanTick: (progress, elapsed) => {
        currentProgress = progress;
        visuals.setScanProgress(progress);
        visuals.updatePlaybackOverlay(progress);
        writer.tick(elapsed, secPerBar);
      },
      onPassChange: (passIdx, variationIdx, variationName) => {
        renderInfo(passIdx, variationName);
      },
      onEnd: () => {
        visuals.hideScan();
        visuals.clearOverlay();
        state = 'loaded';
        playBtn.textContent = '▶ Play';
      }
    });
  }

  function stopPlayback() {
    sonifier.stop();
    visuals.hideScan();
    visuals.clearOverlay();
    visuals.hideLiveReadout();
    state = 'loaded';
    playBtn.textContent = '▶ Play';
  }

  // ---- New image
  newBtn.addEventListener('click', () => {
    stopPlayback();
    writer.reset();
    visuals.clearOverlay();
    bgImage.classList.remove('loaded');
    bgImage.src = '';
    dropZone.classList.remove('hidden');
    controls.hidden = true;
    infoBar.hidden = true;
    state = 'idle';
  });

  // ---- Strudel export
  const strudelBtn = $('strudel-btn');
  if (strudelBtn) {
    strudelBtn.addEventListener('click', () => {
      if (!currentPlan || !strudelExport) return;
      const code = strudelExport.generateStrudelCode(currentPlan);
      strudelExport.copyToClipboard(code).then(() => {
        const orig = strudelBtn.textContent;
        strudelBtn.textContent = 'Copied!';
        setTimeout(() => { strudelBtn.textContent = orig; }, 1500);
      });
    });
  }

  // ---- BPM live update
  bpmInput.addEventListener('input', () => {
    bpmVal.textContent = bpmInput.value;
    if (state === 'playing' && window.Tone) {
      Tone.Transport.bpm.value = Number(bpmInput.value);
    }
  });

  // ---- Keyboard
  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && state !== 'idle') {
      e.preventDefault();
      if (state === 'playing') stopPlayback();
      else startPlayback();
    } else if (e.code === 'Escape' && state === 'playing') {
      stopPlayback();
    }
  });
})();
