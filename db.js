/**
 * db.js
 * IndexedDB storage layer for Glass Fragment Analyzer
 * Stores reports with full metadata, fully offline
 */

'use strict';

const DB_NAME = 'GlassAnalyzerDB';
const DB_VERSION = 2;
const STORE_REPORTS = 'reports';

class GlassDB {
  constructor() {
    this.db = null;
    this._ready = this._init();
  }

  /** Initialize IndexedDB */
  async _init() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (event) => {
        const db = event.target.result;

        // Create reports store if not exists
        if (!db.objectStoreNames.contains(STORE_REPORTS)) {
          const store = db.createObjectStore(STORE_REPORTS, {
            keyPath: 'id',
            autoIncrement: true
          });
          store.createIndex('timestamp', 'timestamp', { unique: false });
          store.createIndex('pass', 'pass', { unique: false });
          store.createIndex('standard', 'standard', { unique: false });
        }

        // V2 migration: add sessionId index
        if (event.oldVersion < 2) {
          try {
            const store = event.target.transaction.objectStore(STORE_REPORTS);
            if (!store.indexNames.contains('sessionId')) {
              store.createIndex('sessionId', 'sessionId', { unique: true });
            }
          } catch (_) {}
        }
      };

      req.onsuccess = (event) => {
        this.db = event.target.result;
        console.log('[DB] IndexedDB ready');
        resolve(this.db);
      };

      req.onerror = (event) => {
        console.error('[DB] Failed to open:', event.target.error);
        reject(event.target.error);
      };
    });
  }

  async ready() {
    await this._ready;
    return this.db;
  }

  // ── CRUD ──────────────────────────────────────────────────────────────────

  /** Insert a new report. Returns the assigned numeric ID. */
  async insertReport(report) {
    await this.ready();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE_REPORTS, 'readwrite');
      const store = tx.objectStore(STORE_REPORTS);

      // Ensure sessionId
      if (!report.sessionId) {
        report.sessionId = crypto.randomUUID ? crypto.randomUUID()
          : Math.random().toString(36).slice(2) + Date.now().toString(36);
      }
      report.timestamp = report.timestamp || new Date().toISOString();

      const req = store.add(report);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  /** Get all reports, newest first */
  async getAllReports(limit = 200) {
    await this.ready();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE_REPORTS, 'readonly');
      const store = tx.objectStore(STORE_REPORTS);
      const index = store.index('timestamp');

      const results = [];
      const req = index.openCursor(null, 'prev'); // descending

      req.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor && results.length < limit) {
          results.push(cursor.value);
          cursor.continue();
        } else {
          resolve(results);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }

  /** Get a single report by ID */
  async getReport(id) {
    await this.ready();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE_REPORTS, 'readonly');
      const req = tx.objectStore(STORE_REPORTS).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  /** Update notes on a report */
  async updateNotes(id, notes) {
    await this.ready();
    const report = await this.getReport(id);
    if (!report) throw new Error('Report not found: ' + id);
    report.notes = notes;
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE_REPORTS, 'readwrite');
      const req = tx.objectStore(STORE_REPORTS).put(report);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  /** Delete a report */
  async deleteReport(id) {
    await this.ready();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE_REPORTS, 'readwrite');
      const req = tx.objectStore(STORE_REPORTS).delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  /** Count total stored reports */
  async countReports() {
    await this.ready();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE_REPORTS, 'readonly');
      const req = tx.objectStore(STORE_REPORTS).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  /** Get summary statistics */
  async getStats() {
    const all = await this.getAllReports();
    if (!all.length) return { total: 0, pass: 0, fail: 0, avgFragments: 0 };
    const pass = all.filter(r => r.pass).length;
    const avgFragments = all.reduce((s, r) => s + (r.fragmentCount || 0), 0) / all.length;
    return { total: all.length, pass, fail: all.length - pass, avgFragments };
  }

  /** Export all reports as JSON string */
  async exportAll() {
    const reports = await this.getAllReports();
    return JSON.stringify({
      exportedAt: new Date().toISOString(),
      appVersion: '1.0.0',
      reportCount: reports.length,
      reports
    }, null, 2);
  }
}

window.GlassDB = GlassDB;
window.db = new GlassDB();
