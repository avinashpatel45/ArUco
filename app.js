/**
 * app.js
 * Glass Fragment Analyzer — Main Application Controller
 * Orchestrates: Camera → Worker (OpenCV) → TF.js AI → Validation → DB → UI
 */

'use strict';

// ── App state ────────────────────────────────────────────────────────────────
const App = {
  // Camera
  stream: null,
  videoEl: null,
  capturedImageData: null,
  capturedWidth: 0,
  capturedHeight: 0,

  // Analysis
  worker: null,
  tfModel: null,
  tfModelLoading: false,

  // Settings
  glassThicknessMm: 6,
  standard: 'EN_12150',

  // Current result
  lastResult: null,
  lastReportId: null,
};

// ── Boot sequence ────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  console.log('[App] Booting Glass Fragment Analyzer');

  registerServiceWorker();
  UI.init();
  UI.showScreen('camera');

  // Pre-load TF.js model in background
  loadTFModel().catch(e => console.warn('[TF] Model load warning:', e));

  // Init Web Worker
  App.worker = new Worker('/worker.js');
  App.worker.onmessage = handleWorkerMessage;
  App.worker.onerror = (e) => {
    UI.hideProcessing();
    UI.showError('Processing error: ' + e.message);
  };

  // Load any stored custom rules
  const storedRules = localStorage.getItem('customRules');
  if (storedRules) {
    try {
      window.validationEngine.loadRules(JSON.parse(storedRules));
    } catch (_) {}
  }

  console.log('[App] Ready');
});

// ── Service Worker ────────────────────────────────────────────────────────────
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/service-worker.js')
      .then(reg => console.log('[SW] Registered:', reg.scope))
      .catch(err => console.warn('[SW] Registration failed:', err));
  }
}

// ── Camera ────────────────────────────────────────────────────────────────────
async function startCamera() {
  if (App.stream) stopCamera();

  try {
    // Request highest available resolution from rear camera
    const constraints = {
      video: {
        facingMode: { ideal: 'environment' },
        width:  { ideal: 1920, min: 640 },
        height: { ideal: 1080, min: 480 },
        focusMode: 'continuous',
        exposureMode: 'continuous',
      },
      audio: false
    };

    App.stream = await navigator.mediaDevices.getUserMedia(constraints);
    const video = document.getElementById('camera-video');
    App.videoEl = video;
    video.srcObject = App.stream;
    await video.play();

    // Show actual resolution
    const track = App.stream.getVideoTracks()[0];
    const settings = track.getSettings();
    UI.updateCameraStatus(`${settings.width}×${settings.height} — Tap to focus`);
    console.log('[Camera] Started:', settings.width, '×', settings.height);

    return true;
  } catch (err) {
    const msg = err.name === 'NotAllowedError'
      ? 'Camera permission denied. Tap the lock icon in your browser bar.'
      : 'Camera error: ' + err.message;
    UI.showError(msg);
    return false;
  }
}

function stopCamera() {
  if (App.stream) {
    App.stream.getTracks().forEach(t => t.stop());
    App.stream = null;
  }
}

/** Capture a still image from the video stream */
function captureStill() {
  const video = document.getElementById('camera-video');
  if (!video || !App.stream) {
    UI.showError('Camera not active. Tap Start Camera first.');
    return false;
  }

  const canvas = document.getElementById('capture-canvas');
  canvas.width  = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0);

  App.capturedImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  App.capturedWidth  = canvas.width;
  App.capturedHeight = canvas.height;

  // Show preview
  UI.showCapturePreview(canvas.toDataURL('image/jpeg', 0.92));

  console.log('[Camera] Captured', canvas.width, '×', canvas.height);
  return true;
}

// ── TF.js AI Model ────────────────────────────────────────────────────────────
async function loadTFModel() {
  if (App.tfModel || App.tfModelLoading) return;
  App.tfModelLoading = true;
  try {
    // Requires TensorFlow.js to be loaded in index.html
    if (typeof tf === 'undefined') {
      console.warn('[TF] TensorFlow.js not loaded');
      return;
    }
    App.tfModel = await tf.loadLayersModel('/tf-model/model.json');
    console.log('[TF] Model loaded');
  } catch (e) {
    console.warn('[TF] Model unavailable, using heuristic fallback:', e.message);
    App.tfModel = null;
  } finally {
    App.tfModelLoading = false;
  }
}

/**
 * Classify fragment patches via TF.js MobileNet CNN
 * Returns array of booleans: true = real fragment
 */
async function classifyPatches(fragments) {
  if (!App.tfModel) {
    // Heuristic fallback when model is unavailable
    return fragments.map(f =>
      f.areaMm2 >= 1.0 && f.areaMm2 <= 5000 && f.solidity >= 0.72 && f.circularity >= 0.12
    );
  }

  const THRESHOLD = window.validationEngine.globalFilters.aiConfidenceThreshold || 0.80;
  const results = [];

  // Process in batches to manage memory
  const BATCH = 16;
  for (let i = 0; i < fragments.length; i += BATCH) {
    const batch = fragments.slice(i, i + BATCH);
    const tensors = batch.map(f => {
      // patchData is Uint8ClampedArray [R,G,B,A, ...]
      return tf.tidy(() => {
        const t = tf.tensor3d(f.patchData, [64, 64, 4])
          .slice([0, 0, 0], [64, 64, 3])  // drop alpha
          .toFloat()
          .div(255.0)
          .expandDims(0);                  // [1, 64, 64, 3]
        return t;
      });
    });

    const input = tf.concat(tensors, 0); // [N, 64, 64, 3]
    tensors.forEach(t => t.dispose());

    const output = App.tfModel.predict(input); // [N, 2]
    const scores = await output.array();
    input.dispose(); output.dispose();

    for (const score of scores) {
      // score[1] = fragment confidence
      results.push(score[1] >= THRESHOLD);
    }
  }

  return results;
}

// ── Main Analysis Flow ─────────────────────────────────────────────────────────
async function runAnalysis() {
  if (!App.capturedImageData) {
    UI.showError('No image captured. Tap Capture first.');
    return;
  }

  UI.showProcessing('Initializing pipeline…', 0);
  UI.showScreen('processing');

  try {
    // Send image to Web Worker for OpenCV processing
    App.worker.postMessage({
      type: 'ANALYZE',
      payload: {
        imageData: App.capturedImageData.data.buffer,
        width: App.capturedWidth,
        height: App.capturedHeight,
        glassThicknessMm: App.glassThicknessMm,
        config: window.validationEngine.globalFilters
      }
    }, [App.capturedImageData.data.buffer]); // Transfer buffer — avoids copy

  } catch (err) {
    UI.hideProcessing();
    UI.showError('Failed to start analysis: ' + err.message);
  }
}

// ── Worker message handler ─────────────────────────────────────────────────────
function handleWorkerMessage(event) {
  const { type, payload } = event.data;

  if (type === 'PROGRESS') {
    UI.showProcessing(payload.stage, payload.pct);
    return;
  }

  if (type === 'ERROR') {
    UI.hideProcessing();
    UI.showScreen('camera');
    UI.showError(payload.message);
    return;
  }

  if (type === 'RESULT') {
    handleWorkerResult(payload);
  }
}

async function handleWorkerResult(workerResult) {
  UI.showProcessing('Running AI filter…', 0.78);

  const { fragments, pixelsPerMm, regionRect, glassThicknessMm } = workerResult;

  // ── AI Filtering ────────────────────────────────────────────────────────
  let confirmedFragments = fragments;
  try {
    await loadTFModel();
    const classifications = await classifyPatches(fragments);
    confirmedFragments = fragments.filter((_, i) => classifications[i]);
    console.log(`[AI] Confirmed ${confirmedFragments.length}/${fragments.length} fragments`);
  } catch (e) {
    console.warn('[AI] Classification error, using all fragments:', e);
  }

  UI.showProcessing('Computing metrics…', 0.88);

  // ── Metrics ──────────────────────────────────────────────────────────────
  const count = confirmedFragments.length;
  const areas = confirmedFragments.map(f => f.areaMm2);
  const largestMm2 = areas.length ? Math.max(...areas) : 0;
  const averageMm2 = areas.length ? areas.reduce((a, b) => a + b, 0) / areas.length : 0;
  const densityPer2500 = (count / 2500) * 2500; // count per 50×50mm = per 2500mm²

  const metrics = {
    fragmentCount: count,
    largestFragmentMm2: largestMm2,
    averageFragmentMm2: averageMm2,
    densityPer2500mm2: densityPer2500,
    fragments: confirmedFragments.map(f => ({
      areaMm2: f.areaMm2,
      aspectRatio: f.aspectRatio,
      maxDimensionMm: f.maxDimensionMm,
      cx: f.cx, cy: f.cy,
      rect: f.rect
    }))
  };

  UI.showProcessing('Validating standards…', 0.94);

  // ── Validation ────────────────────────────────────────────────────────────
  const validation = window.validationEngine.validate(
    metrics, glassThicknessMm, App.standard
  );

  // ── Persist ───────────────────────────────────────────────────────────────
  const report = {
    sessionId: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36),
    timestamp: new Date().toISOString(),
    glassThicknessMm,
    standard: App.standard,
    fragmentCount: count,
    largestFragmentMm2: largestMm2,
    averageFragmentMm2: averageMm2,
    densityPer2500mm2: densityPer2500,
    pixelsPerMm,
    pass: validation.pass,
    violations: validation.violations,
    rulesVersion: validation.rulesVersion,
    fragmentDetails: metrics.fragments
  };

  try {
    App.lastReportId = await window.db.insertReport(report);
    console.log('[DB] Saved report #' + App.lastReportId);
  } catch (e) {
    console.warn('[DB] Save failed:', e);
  }

  App.lastResult = { report, validation, regionRect, pixelsPerMm };

  UI.showProcessing('Complete', 1.0);

  // Small delay for UX polish
  setTimeout(() => {
    UI.renderResults(report, validation, regionRect);
    UI.showScreen('results');
  }, 400);
}

// ── Exports ───────────────────────────────────────────────────────────────────
function exportReportJSON(report) {
  const json = JSON.stringify(report, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const ts = new Date(report.timestamp).toISOString().replace(/[:.]/g, '-').slice(0, 19);
  a.href = url;
  a.download = `glass-report-${ts}-${report.pass ? 'PASS' : 'FAIL'}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function exportAllReports() {
  const json = await window.db.exportAll();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `glass-all-reports-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

// ── Global bindings (called from HTML) ───────────────────────────────────────
window.App = App;
window.startCamera = startCamera;
window.stopCamera = stopCamera;
window.captureStill = captureStill;
window.runAnalysis = runAnalysis;
window.exportReportJSON = exportReportJSON;
window.exportAllReports = exportAllReports;
