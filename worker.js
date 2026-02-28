/**
 * worker.js
 * Web Worker — all heavy OpenCV processing runs here
 * Keeps the main thread (UI) responsive during analysis
 *
 * Message protocol:
 *   IN:  { type: 'ANALYZE', payload: { imageData, width, height, pixelRatio, config } }
 *   OUT: { type: 'PROGRESS', payload: { stage, pct } }
 *        { type: 'RESULT',   payload: AnalysisResult }
 *        { type: 'ERROR',    payload: { message } }
 */

'use strict';

// Load OpenCV WASM in worker context
importScripts('/opencv/opencv.js');

let cvReady = false;
let pendingMessage = null;

// ── OpenCV readiness ─────────────────────────────────────────────────────────
function onOpenCVReady() {
  cvReady = true;
  console.log('[Worker] OpenCV ready');
  if (pendingMessage) {
    handleMessage(pendingMessage);
    pendingMessage = null;
  }
}

if (typeof cv !== 'undefined' && cv.getBuildInformation) {
  onOpenCVReady();
} else {
  // OpenCV.js calls this when WASM is fully loaded
  self.Module = { onRuntimeInitialized: onOpenCVReady };
}

// ── Message handler ──────────────────────────────────────────────────────────
self.onmessage = function(event) {
  if (!cvReady) {
    pendingMessage = event;
    return;
  }
  handleMessage(event);
};

function handleMessage(event) {
  const { type, payload } = event.data;
  if (type === 'ANALYZE') {
    try {
      const result = runPipeline(payload);
      self.postMessage({ type: 'RESULT', payload: result });
    } catch (err) {
      self.postMessage({ type: 'ERROR', payload: { message: err.message || String(err) } });
    }
  }
}

function progress(stage, pct) {
  self.postMessage({ type: 'PROGRESS', payload: { stage, pct } });
}

// ── Main pipeline ─────────────────────────────────────────────────────────────
function runPipeline({ imageData, width, height, glassThicknessMm, config }) {
  let src, gray, clahe, blurred, thresh, opened, edges,
      warped, regionMat = null;

  try {
    progress('Loading image', 0.05);

    // ── STEP 1: Load into OpenCV Mat ─────────────────────────────────────
    src = cv.matFromImageData({ data: imageData, width, height });

    // ── STEP 2: Preprocessing ─────────────────────────────────────────────
    progress('Preprocessing', 0.10);

    // Resize to max 1280px
    const scale = Math.min(1, 1280 / width);
    let resized;
    if (scale < 1) {
      resized = new cv.Mat();
      cv.resize(src, resized, new cv.Size(
        Math.round(width * scale),
        Math.round(height * scale)
      ));
    } else {
      resized = src.clone();
    }

    gray = new cv.Mat();
    cv.cvtColor(resized, gray, cv.COLOR_RGBA2GRAY);

    // CLAHE — local contrast enhancement
    clahe = new cv.Mat();
    const claheObj = new cv.CLAHE(2.0, new cv.Size(8, 8));
    claheObj.apply(gray, clahe);
    claheObj.delete();

    // Gaussian blur 5×5
    blurred = new cv.Mat();
    cv.GaussianBlur(clahe, blurred, new cv.Size(5, 5), 0);

    // Adaptive threshold
    thresh = new cv.Mat();
    cv.adaptiveThreshold(blurred, thresh, 255,
      cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, 11, 2);

    // Morphological opening — remove noise specks
    opened = new cv.Mat();
    const kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3));
    cv.morphologyEx(thresh, opened, cv.MORPH_OPEN, kernel);
    kernel.delete();

    // Canny
    edges = new cv.Mat();
    cv.Canny(opened, edges, 30, 100);

    // ── STEP 3: Calibration (ArUco) ───────────────────────────────────────
    progress('Detecting calibration markers', 0.25);

    const calibration = detectAndCalibrate(resized, gray);
    if (!calibration.valid) {
      throw new Error('Calibration failed: ' + calibration.reason);
    }

    // Warp to top-down view
    warped = new cv.Mat();
    const dstSize = new cv.Size(resized.cols, resized.rows);
    cv.warpPerspective(resized, warped, calibration.homography, dstSize);
    calibration.homography.delete();

    // ── STEP 4: 50×50mm counting region ───────────────────────────────────
    progress('Computing counting region', 0.40);

    const ppm = calibration.pixelsPerMm;
    const regionPx = Math.round(50 * ppm);
    const cx = Math.floor(warped.cols / 2);
    const cy = Math.floor(warped.rows / 2);
    const rx = Math.max(0, cx - Math.floor(regionPx / 2));
    const ry = Math.max(0, cy - Math.floor(regionPx / 2));
    const rw = Math.min(regionPx, warped.cols - rx);
    const rh = Math.min(regionPx, warped.rows - ry);

    // Preprocess the warped region for contour detection
    const regionRect = new cv.Rect(rx, ry, rw, rh);
    regionMat = warped.roi(regionRect);

    const regionGray = new cv.Mat();
    cv.cvtColor(regionMat, regionGray, cv.COLOR_RGBA2GRAY);
    const regionClahe = new cv.Mat();
    const claheObj2 = new cv.CLAHE(2.0, new cv.Size(8, 8));
    claheObj2.apply(regionGray, regionClahe);
    claheObj2.delete();
    const regionBlur = new cv.Mat();
    cv.GaussianBlur(regionClahe, regionBlur, new cv.Size(5, 5), 0);
    const regionThresh = new cv.Mat();
    cv.adaptiveThreshold(regionBlur, regionThresh, 255,
      cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, 11, 2);
    const kn = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3));
    const regionOpened = new cv.Mat();
    cv.morphologyEx(regionThresh, regionOpened, cv.MORPH_OPEN, kn);
    kn.delete();
    regionGray.delete(); regionClahe.delete(); regionBlur.delete();
    regionThresh.delete();

    // ── STEP 5: Contour detection ─────────────────────────────────────────
    progress('Detecting fragments', 0.55);

    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    cv.findContours(regionOpened, contours, hierarchy,
      cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    regionOpened.delete();
    hierarchy.delete();

    // ── Filter contours ───────────────────────────────────────────────────
    const border = config?.borderExclusionPx ?? 3;
    const minAreaPx2 = (config?.minFragmentAreaMm2 ?? 0.5) * ppm * ppm;
    const maxAreaPx2 = (config?.maxFragmentAreaMm2 ?? 12000) * ppm * ppm;
    const minSolidity = config?.minSolidity ?? 0.75;
    const minCircularity = config?.minCircularity ?? 0.15;

    const fragments = [];

    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const area = cv.contourArea(c);

      if (area < minAreaPx2 || area > maxAreaPx2) { c.delete(); continue; }

      const rect = cv.boundingRect(c);
      if (rect.x <= border || rect.y <= border ||
          rect.x + rect.width >= rw - border ||
          rect.y + rect.height >= rh - border) { c.delete(); continue; }

      // Solidity
      const hull = new cv.Mat();
      cv.convexHull(c, hull);
      const hullArea = cv.contourArea(hull);
      hull.delete();
      if (hullArea <= 0) { c.delete(); continue; }
      const solidity = area / hullArea;
      if (solidity < minSolidity) { c.delete(); continue; }

      // Circularity
      const perimeter = cv.arcLength(c, true);
      const circularity = perimeter > 0 ? (4 * Math.PI * area) / (perimeter * perimeter) : 0;
      if (circularity < minCircularity) { c.delete(); continue; }

      // Moments for centroid
      const M = cv.moments(c);
      const cx2 = M.m00 > 0 ? M.m10 / M.m00 : rect.x + rect.width / 2;
      const cy2 = M.m00 > 0 ? M.m01 / M.m00 : rect.y + rect.height / 2;

      const areaMm2 = area / (ppm * ppm);
      const maxDim = Math.max(rect.width, rect.height);
      const minDim = Math.min(rect.width, rect.height) || 1;
      const aspectRatio = maxDim / minDim;
      const maxDimensionMm = maxDim / ppm;

      // Extract 64×64 patch bytes for AI
      const patchX = Math.max(0, rect.x - 4);
      const patchY = Math.max(0, rect.y - 4);
      const patchW = Math.min(rect.width + 8, rw - patchX);
      const patchH = Math.min(rect.height + 8, rh - patchY);
      const patchRect = new cv.Rect(patchX, patchY, patchW, patchH);
      const patch = regionMat.roi(patchRect);
      const patchResized = new cv.Mat();
      cv.resize(patch, patchResized, new cv.Size(64, 64));
      const patchData = new Uint8ClampedArray(patchResized.data);
      patch.delete(); patchResized.delete();

      fragments.push({
        areaMm2,
        solidity,
        circularity,
        aspectRatio,
        maxDimensionMm,
        cx: cx2, cy: cy2,
        rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
        patchData
      });

      c.delete();
    }
    contours.delete();

    resized.delete();

    progress('Contours extracted', 0.75);

    // Return raw fragments for AI filtering on main thread (TF.js not in worker)
    return {
      fragments,
      pixelsPerMm: ppm,
      regionRect: { x: rx, y: ry, w: rw, h: rh },
      calibrationValid: true,
      glassThicknessMm
    };

  } finally {
    // Explicit cleanup — critical for Safari memory limits
    const mats = [src, gray, clahe, blurred, thresh, opened, edges, warped, regionMat];
    for (const m of mats) {
      try { if (m && !m.isDeleted()) m.delete(); } catch (_) {}
    }
  }
}

// ── ArUco Detection + Homography ──────────────────────────────────────────────
function detectAndCalibrate(colorMat, grayMat) {
  try {
    // Use OpenCV.js aruco module
    const dictionary = cv.getPredefinedDictionary(cv.DICT_4X4_50);
    const parameters = new cv.DetectorParameters();
    const detector = new cv.ArucoDetector(dictionary, parameters);

    const corners = new cv.MatVector();
    const ids = new cv.Mat();
    const rejected = new cv.MatVector();

    detector.detectMarkers(colorMat, corners, ids, rejected);
    detector.delete(); parameters.delete(); dictionary.delete();
    rejected.delete();

    if (ids.rows < 4) {
      ids.delete(); corners.delete();
      return { valid: false, reason: `Only ${ids.rows}/4 ArUco markers detected` };
    }

    // Build ID→center map
    const markerCenters = {};
    for (let i = 0; i < ids.rows; i++) {
      const id = ids.intAt(i, 0);
      const c = corners.get(i); // 4 corners
      let sumX = 0, sumY = 0;
      for (let j = 0; j < 4; j++) {
        sumX += c.floatAt(0, j * 2);
        sumY += c.floatAt(0, j * 2 + 1);
      }
      markerCenters[id] = { x: sumX / 4, y: sumY / 4 };
      c.delete();
    }
    ids.delete(); corners.delete();

    // Require IDs 0,1,2,3 = TL,TR,BR,BL
    if (![0, 1, 2, 3].every(id => id in markerCenters)) {
      return { valid: false, reason: 'Markers 0–3 not all detected. Use correct calibration sheet.' };
    }

    // Source points (detected marker centers in image)
    const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, [
      markerCenters[0].x, markerCenters[0].y, // TL
      markerCenters[1].x, markerCenters[1].y, // TR
      markerCenters[2].x, markerCenters[2].y, // BR
      markerCenters[3].x, markerCenters[3].y, // BL
    ]);

    // Destination: rectangular region with 50px margin
    const margin = 50;
    const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [
      margin,                  margin,                  // TL
      colorMat.cols - margin,  margin,                  // TR
      colorMat.cols - margin,  colorMat.rows - margin,  // BR
      margin,                  colorMat.rows - margin,  // BL
    ]);

    const H = cv.findHomography(srcPts, dstPts, cv.RANSAC);
    srcPts.delete(); dstPts.delete();

    if (H.empty()) {
      H.delete();
      return { valid: false, reason: 'Homography computation failed' };
    }

    // px/mm ratio: the physical target is 200×200mm, spanning (cols-100)×(rows-100) px
    const usableW = colorMat.cols - 100;
    const usableH = colorMat.rows - 100;
    const ppm = ((usableW / 200) + (usableH / 200)) / 2;

    if (ppm < 2 || ppm > 50) {
      H.delete();
      return { valid: false, reason: `px/mm ratio out of range: ${ppm.toFixed(2)}. Check distance/sheet.` };
    }

    return { valid: true, homography: H, pixelsPerMm: ppm };

  } catch (err) {
    return { valid: false, reason: 'OpenCV aruco error: ' + (err.message || err) };
  }
}
