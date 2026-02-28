# Glass Fragment Analyzer PWA — Technical Documentation
## Complete Deployment, Calibration & Accuracy Guide

---

## 1. PROJECT STRUCTURE

```
glass-pwa/
├── index.html           # App shell — all screens
├── styles.css           # Full industrial dark theme
├── app.js               # Main controller: camera, AI, orchestration
├── ui.js                # Screen/UI management
├── worker.js            # Web Worker: all OpenCV heavy processing
├── db.js                # IndexedDB storage layer
├── validation.js        # EN 12150 + ANSI Z97.1 rule engine
├── manifest.json        # PWA manifest
├── service-worker.js    # Offline caching (cache-first)
├── opencv/
│   └── opencv.js        # OpenCV WASM (download separately — ~8MB)
├── tf-model/
│   ├── tf.min.js        # TensorFlow.js (download separately)
│   ├── model.json       # TFLite-converted MobileNet classifier
│   └── weights.bin      # Model weights
└── icons/
    ├── icon-72.png  ... icon-512.png  (generate with script below)
```

---

## 2. REQUIRED LIBRARY DOWNLOADS

These files are too large to include in the project bundle and must be downloaded once:

### OpenCV.js (WASM build with aruco module)
```bash
# Download the aruco-enabled build (~8MB WASM)
# Option A: From OpenCV releases
wget https://docs.opencv.org/4.10.0/opencv.js -O opencv/opencv.js

# Option B: Build from source with aruco enabled (recommended for accuracy)
# Clone OpenCV + opencv_contrib, then:
# python platforms/js/build_js.py build --build_wasm \
#   --cmake_option="-DOPENCV_EXTRA_MODULES_PATH=../../opencv_contrib/modules" \
#   --cmake_option="-DBUILD_LIST=core,imgproc,calib3d,objdetect,aruco"
```

### TensorFlow.js
```bash
# Download locally for offline support
wget https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.17.0/dist/tf.min.js \
     -O tf-model/tf.min.js
```

---

## 3. ICON GENERATION

Generate all required PWA icons from a single source image:

```bash
# Install ImageMagick
# macOS: brew install imagemagick
# Ubuntu: apt install imagemagick

# Create a source 512x512 icon (replace source.png with your icon)
for size in 72 96 128 144 152 192 384 512; do
  convert source.png -resize ${size}x${size} icons/icon-${size}.png
done
```

Or use an online tool: https://www.pwabuilder.com/imageGenerator

---

## 4. CALIBRATION SHEET SPECIFICATION

### Print Requirements
| Property | Specification |
|----------|--------------|
| Paper | A4 (210×297mm) or US Letter |
| Resolution | ≥ 600 DPI |
| Printer | Laser preferred |
| Paper type | Matte white |
| Color | Black on white |

### Layout (200×200mm grid with ArUco markers)
```
  ┌──────────────────────────────────────────┐
  │  [ID=0/TL]                   [ID=1/TR]  │
  │                                          │
  │        10mm × 10mm grid                  │
  │        (20 × 20 cells)                   │
  │        Total: 200 × 200mm                │
  │                                          │
  │  [ID=3/BL]                   [ID=2/BR]  │
  └──────────────────────────────────────────┘
```

### Generate with Python:
```python
import cv2, numpy as np

def generate_calibration_sheet(out="calibration_sheet.png", dpi=300):
    mm2px = dpi / 25.4
    w, h = int(210*mm2px), int(297*mm2px)
    sheet = np.ones((h, w), dtype=np.uint8) * 255

    grid_mm = 200
    grid_px = int(grid_mm * mm2px)
    ox = (w - grid_px) // 2
    oy = (h - grid_px) // 2
    pitch = int(10 * mm2px)

    # Draw 10mm grid
    for i in range(21):
        cv2.line(sheet, (ox + i*pitch, oy), (ox + i*pitch, oy+grid_px), 0, 1)
        cv2.line(sheet, (ox, oy + i*pitch), (ox+grid_px, oy + i*pitch), 0, 1)

    # ArUco markers (IDs 0=TL, 1=TR, 2=BR, 3=BL)
    adict = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    ms = int(30 * mm2px)  # 30mm marker
    mg = int(8 * mm2px)   # 8mm gap from grid edge

    positions = {
        0: (ox - ms - mg, oy - ms - mg),
        1: (ox + grid_px + mg, oy - ms - mg),
        2: (ox + grid_px + mg, oy + grid_px + mg),
        3: (ox - ms - mg, oy + grid_px + mg),
    }

    for mid, (mx, my) in positions.items():
        marker = cv2.aruco.generateImageMarker(adict, mid, ms)
        y1,y2 = max(0,my), min(h, my+ms)
        x1,x2 = max(0,mx), min(w, mx+ms)
        if y2 > y1 and x2 > x1:
            sheet[y1:y2, x1:x2] = marker[:y2-y1, :x2-x1]

    # Add label
    cv2.putText(sheet, "GLASS ANALYZER CALIBRATION v1.0",
                (ox, oy - ms - mg - 15), cv2.FONT_HERSHEY_SIMPLEX,
                0.6, 0, 1, cv2.LINE_AA)

    cv2.imwrite(out, sheet)
    print(f"Saved {out} — verify 200mm grid with ruler before use")

generate_calibration_sheet()
```

---

## 5. AI MODEL TRAINING

### Data Collection
```
Minimum dataset:
  - fragment/ : 2000+ patches (real shattered tempered glass)
  - noise/    : 2000+ patches (dust, dirt, scratches, reflections)

Each patch: 64×64 RGB, extracted from analysis images
```

### Training (Python/TensorFlow)
```python
import tensorflow as tf
from tensorflow.keras import layers

# Lightweight MobileNetV2 classifier
base = tf.keras.applications.MobileNetV2(
    input_shape=(64, 64, 3), include_top=False,
    weights='imagenet', alpha=0.35
)
base.trainable = False

model = tf.keras.Sequential([
    base,
    layers.GlobalAveragePooling2D(),
    layers.Dropout(0.3),
    layers.Dense(64, activation='relu'),
    layers.Dense(2, activation='softmax'),  # [noise, fragment]
])

model.compile(
    optimizer='adam',
    loss='sparse_categorical_crossentropy',
    metrics=['accuracy']
)

# Data augmentation
aug = tf.keras.preprocessing.image.ImageDataGenerator(
    rescale=1./255,
    rotation_range=20,
    brightness_range=[0.6, 1.4],
    horizontal_flip=True,
    vertical_flip=True,
    validation_split=0.2
)

train = aug.flow_from_directory('patches/', target_size=(64,64),
    batch_size=32, class_mode='sparse', subset='training')
val = aug.flow_from_directory('patches/', target_size=(64,64),
    batch_size=32, class_mode='sparse', subset='validation')

model.fit(train, validation_data=val, epochs=25)

# Save for TF.js
model.save('model_savedmodel')
```

### Convert to TF.js format
```bash
pip install tensorflowjs
tensorflowjs_converter \
  --input_format=tf_saved_model \
  --output_format=tfjs_graph_model \
  model_savedmodel/ \
  tf-model/

# This generates model.json + weights.bin
# Copy both to glass-pwa/tf-model/
```

---

## 6. GITHUB PAGES DEPLOYMENT

GitHub Pages is the easiest free hosting for the PWA.

### Step 1: Create Repository
```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/yourusername/glass-pwa.git
git push -u origin main
```

### Step 2: Enable GitHub Pages
1. Go to repository → Settings → Pages
2. Source: Deploy from branch → `main` → `/` (root)
3. Click Save
4. Wait ~2 minutes → your URL: `https://yourusername.github.io/glass-pwa/`

### Step 3: HTTPS (required for camera + service worker)
GitHub Pages automatically provides HTTPS. ✓

### Step 4: Update manifest.json start_url
Change `"start_url": "/index.html"` to `"start_url": "/glass-pwa/index.html"` if hosted in a subdirectory.

### Alternative: Self-hosted (nginx)
```nginx
server {
    listen 443 ssl;
    root /var/www/glass-pwa;
    index index.html;

    # Required headers for SharedArrayBuffer (needed by WASM)
    add_header Cross-Origin-Opener-Policy same-origin;
    add_header Cross-Origin-Embedder-Policy require-corp;

    # Cache static assets
    location ~* \.(js|css|png|woff2)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
    }

    # Service worker must not be cached
    location = /service-worker.js {
        add_header Cache-Control "no-store";
    }
}
```

---

## 7. ADD TO HOME SCREEN GUIDE

### iPhone (Safari)
1. Open URL in **Safari** (not Chrome — Chrome on iOS doesn't support full PWA install)
2. Tap the **Share** button (⬡ at bottom)
3. Scroll down → **Add to Home Screen**
4. Edit name → **Add**
5. App appears on home screen, launches in full-screen standalone mode

### Android (Chrome)
1. Open URL in **Chrome**
2. Banner appears automatically after 30 seconds, OR:
3. Tap Chrome **⋮ menu** → **Add to Home Screen** or **Install App**
4. Tap **Install**

### Desktop Chrome/Edge
1. Address bar shows **+** or install icon on the right
2. Click → **Install**
3. App launches as separate window

---

## 8. ACCURACY TESTING METHODOLOGY

### Target: ≥95% accuracy vs manual count

### Test Protocol
```
Setup:
- 50 unique tempered glass samples (variety of thickness)
- 2 trained technicians count independently (blinded to app)
- 3 app captures per sample under same lighting
- Ground truth = average of 2 manual counts

Accuracy formula:
  accuracy_i = (1 - |app_count_i - gt_i| / gt_i) × 100

Report:
  - Mean accuracy across all samples
  - Samples achieving ≥95% accuracy
  - Bland-Altman method comparison plot
```

### Python Analysis Script
```python
import numpy as np

manual = [47, 23, 61, 38, 55, ...]  # manual counts
app    = [45, 24, 59, 39, 53, ...]  # app counts

errors   = [abs(a-g)/g for a,g in zip(app,manual)]
accuracy = [(1-e)*100 for e in errors]

print(f"Mean accuracy:    {np.mean(accuracy):.1f}%")
print(f"Samples >=95%:    {sum(a>=95 for a in accuracy)}/{len(accuracy)}")
print(f"Bias (app-manual):{np.mean([a-g for a,g in zip(app,manual)]):.1f}")
print(f"Limits of agree:  ±{1.96*np.std([a-g for a,g in zip(app,manual)]):.1f}")
```

---

## 9. LIGHTING RECOMMENDATIONS

```
       ┌─────────────────────────┐
       │    LED Ring Light        │   5600K, CRI>90, diffused
       │  (around phone camera)   │   Power: 20–40W equivalent
       └─────────────────────────┘
                   │
                   │ 25–35cm
                   ↓
    ┌──────────────────────────────┐
    │   CALIBRATION SHEET          │
    │   (on black matte surface)   │
    └──────────────────────────────┘
```

**Checklist:**
- ✅ Diffused LED ring light — no hot spots
- ✅ 5600K color temperature (daylight balanced)
- ✅ 1500+ lux at glass surface
- ✅ Black matte background (maximizes fragment contrast)
- ✅ Phone distance: 25–35cm from glass
- ✅ Phone approximately vertical (±5°)
- ❌ No window light — UV glare ruins fragment edges
- ❌ No fluorescent bulbs — color banding
- ❌ No direct flash — specular reflections

---

## 10. SAFARI MEMORY LIMIT TROUBLESHOOTING

Safari on iOS enforces strict memory limits (~1GB). Key mitigation:

### Problem: App crashes during analysis
**Fix:**
1. Image is capped at 1280px before OpenCV processing
2. All `cv.Mat` objects use explicit `.delete()` in finally blocks
3. Single still capture (not live video frames)
4. Web Worker isolates WASM memory from main thread

### Problem: OpenCV WASM fails to load
**Fix:**
- Reduce WASM size by building with only required modules
- Add `<script>` with defer, not async (Safari WASM timing bug)
- Check console for CORS errors

### Problem: TF.js runs out of memory
**Fix:**
- Process patches in batches of 16 (already implemented)
- Call `tf.disposeVariables()` after inference
- Use float16 quantized model (<1MB)

### Problem: Camera access denied
**Fix:**
- HTTPS is **required** for camera access (not optional)
- Safari: grant permission in Settings → Privacy → Camera
- Test with `navigator.mediaDevices.getUserMedia` in console

---

## 11. RULES.JSON CUSTOMIZATION

Replace `localStorage` rules by uploading a custom `rules.json` via the Settings area (file upload input):

```json
{
  "version": "2.0.0",
  "globalFilters": {
    "minFragmentAreaMm2": 0.5,
    "maxFragmentAreaMm2": 12000,
    "minSolidity": 0.75,
    "minCircularity": 0.15,
    "aiConfidenceThreshold": 0.80,
    "borderExclusionPx": 3
  },
  "standards": {
    "EN_12150": {
      "thicknessRules": [
        { "minMm": 4, "maxMm": 6, "minFragments": 15, "maxLargestMm2": 3500, "maxElongationRatio": 4.0 }
      ]
    }
  }
}
```

Rules are persisted in `localStorage` and survive app restarts.

---

## 12. SERVICE WORKER UPDATE PROCEDURE

When you deploy a new version:

1. Change `CACHE_NAME` in `service-worker.js` (e.g., `glass-analyzer-v1.3`)
2. The new SW will install on next visit
3. Old cache is automatically purged in the `activate` event
4. Users get the new version on next page reload

To force immediate update in the browser:
```javascript
// Open Chrome DevTools → Application → Service Workers → Update
// Or call from console:
navigator.serviceWorker.getRegistration().then(r => r.update())
```

---

*Document version 1.0 — Glass Fragment Analyzer PWA*
