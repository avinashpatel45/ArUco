# Glass Fragment Analyzer PWA

**Industrial tempered glass fragmentation analysis**  
EN 12150 · ANSI Z97.1 · 100% offline · No app store · No backend

---

## Features

- 📷 Rear camera capture (1920px resolution)
- 🔲 ArUco calibration marker detection
- 📐 Automatic perspective correction (homography)
- 🔍 50×50mm counting region, pixel-accurate
- 🤖 TensorFlow.js AI noise filtering
- ✅ EN 12150 and ANSI Z97.1 validation with PASS/FAIL
- 💾 Offline storage (IndexedDB)
- 📤 JSON report export
- 📱 Installable as PWA (no App Store required)

## Quick Setup

### 1. Download required libraries
```bash
# OpenCV with ArUco support (~8MB)
wget https://docs.opencv.org/4.10.0/opencv.js -O opencv/opencv.js

# TensorFlow.js (~900KB)
wget https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.17.0/dist/tf.min.js -O tf-model/tf.min.js
```

### 2. Add AI model
Train or source a MobileNetV2 binary classifier (fragment vs noise).  
See TECHNICAL_DOCS.md Section 5 for training instructions.  
Place `model.json` + `weights.bin` in `tf-model/`.

### 3. Generate icons
```bash
for size in 72 96 128 144 152 192 384 512; do
  convert your-icon.png -resize ${size}x${size} icons/icon-${size}.png
done
```

### 4. Deploy to GitHub Pages
```bash
git init && git add . && git commit -m "init"
git remote add origin https://github.com/you/glass-pwa.git
git push -u origin main
# Enable Pages in Settings → Pages → main → /
```

### 5. Install on iPhone
1. Open URL in **Safari**
2. Share → **Add to Home Screen**
3. Done — launches full-screen, works offline

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | Vanilla HTML/CSS/JS — no framework |
| CV | OpenCV.js (WASM) in Web Worker |
| AI | TensorFlow.js MobileNetV2 classifier |
| Storage | IndexedDB (fully offline) |
| Offline | Service Worker — cache-first |
| Deploy | GitHub Pages (HTTPS, free) |

## File Structure

```
index.html       App shell + all screens
styles.css       Industrial dark theme  
app.js           Camera, AI, orchestration
ui.js            Screen management, history
worker.js        Web Worker: OpenCV pipeline
db.js            IndexedDB CRUD
validation.js    EN 12150 + ANSI Z97.1 rules
service-worker.js Offline caching
manifest.json    PWA manifest
opencv/          OpenCV WASM (download separately)
tf-model/        TF.js model + weights
```

## License
Internal industrial use. Not for distribution.
