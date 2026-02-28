/**
 * ui.js
 * Glass Fragment Analyzer — UI Controller
 * Manages all screen transitions, overlays, result rendering, history
 */

'use strict';

const UI = {
  currentScreen: null,
  historyReports: [],

  // ── Initialization ──────────────────────────────────────────────────────
  init() {
    this._bindCameraControls();
    this._bindSettings();
    this._bindHistoryNav();

    // Handle device orientation
    window.addEventListener('orientationchange', () => {
      setTimeout(() => this._adjustLayout(), 300);
    });

    // Update report count badge
    window.db.countReports().then(n => {
      document.getElementById('history-badge').textContent = n > 0 ? n : '';
    }).catch(() => {});
  },

  // ── Screen Management ────────────────────────────────────────────────────
  showScreen(name) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const screen = document.getElementById(`screen-${name}`);
    if (screen) {
      screen.classList.add('active');
      this.currentScreen = name;

      if (name === 'camera') {
        startCamera();
      } else {
        stopCamera();
      }
      if (name === 'history') {
        this.loadHistory();
      }
    }
  },

  // ── Camera Screen ────────────────────────────────────────────────────────
  _bindCameraControls() {
    document.getElementById('btn-capture')?.addEventListener('click', () => {
      if (captureStill()) {
        document.getElementById('btn-analyze').classList.remove('hidden');
        document.getElementById('btn-capture').classList.add('secondary');
        this._hapticFeedback();
      }
    });

    document.getElementById('btn-analyze')?.addEventListener('click', () => {
      runAnalysis();
    });

    document.getElementById('btn-retake')?.addEventListener('click', () => {
      document.getElementById('capture-preview').classList.add('hidden');
      document.getElementById('btn-analyze').classList.add('hidden');
      document.getElementById('btn-capture').classList.remove('secondary');
      App.capturedImageData = null;
    });
  },

  updateCameraStatus(msg) {
    const el = document.getElementById('camera-status');
    if (el) el.textContent = msg;
  },

  showCapturePreview(dataUrl) {
    const preview = document.getElementById('capture-preview');
    if (preview) {
      preview.src = dataUrl;
      preview.classList.remove('hidden');
    }
    document.getElementById('preview-overlay')?.classList.remove('hidden');
  },

  // ── Settings ──────────────────────────────────────────────────────────────
  _bindSettings() {
    // Thickness selector
    document.getElementById('thickness-select')?.addEventListener('change', (e) => {
      App.glassThicknessMm = parseFloat(e.target.value);
    });

    // Standard selector
    document.getElementById('standard-select')?.addEventListener('change', (e) => {
      App.standard = e.target.value;
    });

    // Custom rules upload
    document.getElementById('rules-upload')?.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const rules = JSON.parse(ev.target.result);
          window.validationEngine.loadRules(rules);
          localStorage.setItem('customRules', ev.target.result);
          this.toast('Custom rules loaded v' + rules.version);
        } catch (err) {
          this.showError('Invalid rules JSON: ' + err.message);
        }
      };
      reader.readAsText(file);
    });
  },

  // ── Processing Screen ────────────────────────────────────────────────────
  showProcessing(stage, pct) {
    const screen = document.getElementById('screen-processing');
    const bar  = document.getElementById('progress-bar-fill');
    const label = document.getElementById('progress-label');
    const pctEl = document.getElementById('progress-pct');

    if (screen) screen.classList.add('active');
    if (bar)   bar.style.width = `${Math.round(pct * 100)}%`;
    if (label) label.textContent = stage;
    if (pctEl) pctEl.textContent = `${Math.round(pct * 100)}%`;
  },

  hideProcessing() {
    document.getElementById('screen-processing')?.classList.remove('active');
  },

  // ── Results Screen ────────────────────────────────────────────────────────
  renderResults(report, validation, regionRect) {
    const pass = report.pass;

    // Badge
    const badge = document.getElementById('result-badge');
    const badgeText = document.getElementById('result-badge-text');
    if (badge) {
      badge.className = 'result-badge ' + (pass ? 'pass' : 'fail');
    }
    if (badgeText) {
      badgeText.textContent = pass ? 'PASS' : 'FAIL';
    }

    // Standard & thickness label
    const stdEl = document.getElementById('result-standard');
    if (stdEl) stdEl.textContent = `${report.standard.replace('_', ' ')} · ${report.glassThicknessMm}mm`;

    // Metrics
    this._setMetric('metric-count',   report.fragmentCount, '');
    this._setMetric('metric-largest', report.largestFragmentMm2.toFixed(1), 'mm²');
    this._setMetric('metric-average', report.averageFragmentMm2.toFixed(1), 'mm²');
    this._setMetric('metric-density', report.densityPer2500mm2.toFixed(1), '/2500mm²');
    this._setMetric('metric-ppm',     report.pixelsPerMm.toFixed(2), 'px/mm');

    // Violations
    this._renderViolations(validation.violations);

    // Export button
    document.getElementById('btn-export')?.addEventListener('click', () => {
      exportReportJSON(report);
    }, { once: true });

    // New analysis
    document.getElementById('btn-new-analysis')?.addEventListener('click', () => {
      this.showScreen('camera');
      App.capturedImageData = null;
    }, { once: true });

    // Update history badge
    window.db.countReports().then(n => {
      document.getElementById('history-badge').textContent = n > 0 ? n : '';
    });
  },

  _setMetric(id, value, unit) {
    const el = document.getElementById(id);
    if (el) {
      const valEl = el.querySelector('.metric-value');
      const unitEl = el.querySelector('.metric-unit');
      if (valEl) valEl.textContent = value;
      if (unitEl) unitEl.textContent = unit;
    }
  },

  _renderViolations(violations) {
    const container = document.getElementById('violations-container');
    if (!container) return;

    if (!violations || violations.length === 0) {
      container.innerHTML = `
        <div class="violation pass-note">
          <span class="v-icon">✓</span>
          <span class="v-text">All validation checks passed</span>
        </div>`;
      return;
    }

    container.innerHTML = violations.map(v => `
      <div class="violation ${v.severity}">
        <div class="v-header">
          <span class="v-code">${v.ruleCode}</span>
          <span class="v-std">${v.standard}</span>
          <span class="v-sev ${v.severity}">${v.severity.toUpperCase()}</span>
        </div>
        <div class="v-desc">${v.description}</div>
        <div class="v-values">
          <span>Measured: <strong>${v.measured}</strong></span>
          <span>Required: <strong>${v.required}</strong></span>
        </div>
      </div>
    `).join('');
  },

  // ── History Screen ────────────────────────────────────────────────────────
  _bindHistoryNav() {
    document.getElementById('btn-export-all')?.addEventListener('click', exportAllReports);
  },

  async loadHistory() {
    const container = document.getElementById('history-list');
    if (!container) return;

    container.innerHTML = '<div class="loading-spinner">Loading…</div>';

    try {
      const reports = await window.db.getAllReports(100);
      this.historyReports = reports;

      if (reports.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">⬡</div>
            <p>No reports yet</p>
            <p class="sub">Complete an analysis to see results here</p>
          </div>`;
        return;
      }

      container.innerHTML = reports.map((r, i) => `
        <div class="history-item ${r.pass ? 'pass' : 'fail'}" data-index="${i}" onclick="UI.showHistoryDetail(${i})">
          <div class="hi-indicator ${r.pass ? 'pass' : 'fail'}"></div>
          <div class="hi-body">
            <div class="hi-top">
              <span class="hi-result ${r.pass ? 'pass' : 'fail'}">${r.pass ? 'PASS' : 'FAIL'}</span>
              <span class="hi-std">${r.standard?.replace('_', ' ')} · ${r.glassThicknessMm}mm</span>
            </div>
            <div class="hi-metrics">
              ${r.fragmentCount} fragments ·
              ${r.largestFragmentMm2?.toFixed(1)} mm² max
            </div>
            <div class="hi-time">${this._formatDate(r.timestamp)}</div>
          </div>
          <button class="hi-delete" onclick="event.stopPropagation(); UI.deleteReport(${r.id}, ${i})" title="Delete">✕</button>
        </div>
      `).join('');

    } catch (e) {
      container.innerHTML = `<div class="error-state">Failed to load reports: ${e.message}</div>`;
    }
  },

  showHistoryDetail(index) {
    const report = this.historyReports[index];
    if (!report) return;

    const modal = document.getElementById('history-modal');
    const content = document.getElementById('history-modal-content');
    if (!modal || !content) return;

    content.innerHTML = `
      <div class="modal-header">
        <h2>Report #${report.id}</h2>
        <button onclick="UI.closeModal()" class="modal-close">✕</button>
      </div>
      <div class="modal-result ${report.pass ? 'pass' : 'fail'}">
        ${report.pass ? '✓ PASS' : '✕ FAIL'}
      </div>
      <div class="modal-section">
        <div class="modal-row"><span>Date</span><strong>${this._formatDate(report.timestamp)}</strong></div>
        <div class="modal-row"><span>Standard</span><strong>${report.standard?.replace('_', ' ')}</strong></div>
        <div class="modal-row"><span>Thickness</span><strong>${report.glassThicknessMm} mm</strong></div>
      </div>
      <div class="modal-section">
        <div class="modal-row"><span>Fragments</span><strong>${report.fragmentCount}</strong></div>
        <div class="modal-row"><span>Largest</span><strong>${report.largestFragmentMm2?.toFixed(2)} mm²</strong></div>
        <div class="modal-row"><span>Average</span><strong>${report.averageFragmentMm2?.toFixed(2)} mm²</strong></div>
        <div class="modal-row"><span>Density</span><strong>${report.densityPer2500mm2?.toFixed(2)} /2500mm²</strong></div>
        <div class="modal-row"><span>px/mm</span><strong>${report.pixelsPerMm?.toFixed(3)}</strong></div>
        <div class="modal-row"><span>Rules v</span><strong>${report.rulesVersion}</strong></div>
      </div>
      ${report.violations?.length ? `
      <div class="modal-section">
        <div class="modal-label">Violations</div>
        ${report.violations.map(v => `
          <div class="violation ${v.severity} compact">
            <strong>${v.ruleCode}</strong> — ${v.description}
          </div>`).join('')}
      </div>` : ''}
      <button class="btn-primary full-width" onclick="exportReportJSON(UI.historyReports[${index}])">
        Export JSON
      </button>
    `;

    modal.classList.add('visible');
  },

  closeModal() {
    document.getElementById('history-modal')?.classList.remove('visible');
  },

  async deleteReport(id, index) {
    if (!confirm('Delete this report?')) return;
    await window.db.deleteReport(id);
    await this.loadHistory();
    this.toast('Report deleted');
  },

  // ── Utility ───────────────────────────────────────────────────────────────
  showError(msg) {
    const el = document.getElementById('error-toast');
    if (!el) { alert(msg); return; }
    el.textContent = msg;
    el.classList.add('visible');
    setTimeout(() => el.classList.remove('visible'), 5000);
  },

  toast(msg) {
    const el = document.getElementById('info-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('visible');
    setTimeout(() => el.classList.remove('visible'), 2500);
  },

  _formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  },

  _hapticFeedback() {
    if (navigator.vibrate) navigator.vibrate(50);
  },

  _adjustLayout() {
    const vh = window.innerHeight * 0.01;
    document.documentElement.style.setProperty('--vh', `${vh}px`);
  },

  // ── History tab nav ───────────────────────────────────────────────────────
  showTab(name) {
    this.showScreen(name);
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelector(`.tab-btn[data-tab="${name}"]`)?.classList.add('active');
  }
};

// Initial layout fix for iOS viewport height
UI._adjustLayout();

window.UI = UI;
