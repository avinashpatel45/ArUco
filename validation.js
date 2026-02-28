/**
 * validation.js
 * JSON-driven validation rule engine
 * Implements EN 12150 and ANSI Z97.1 compliance
 */

'use strict';

// ── Default rules (can be overridden by user-uploaded rules.json) ──────────
const DEFAULT_RULES = {
  version: '1.2.0',
  lastUpdated: '2025-01-01',
  globalFilters: {
    minFragmentAreaMm2: 0.5,
    maxFragmentAreaMm2: 12000,
    minSolidity: 0.75,
    minCircularity: 0.15,
    aiConfidenceThreshold: 0.80,
    borderExclusionPx: 3
  },
  standards: {
    EN_12150: {
      description: 'European standard for thermally toughened soda lime silicate safety glass',
      thicknessRules: [
        { minMm: 3,  maxMm: 6,  minFragments: 15, maxLargestMm2: 3500, maxElongationRatio: 4.0 },
        { minMm: 6,  maxMm: 8,  minFragments: 10, maxLargestMm2: 6000, maxElongationRatio: 4.0 },
        { minMm: 8,  maxMm: 10, minFragments: 10, maxLargestMm2: 6000, maxElongationRatio: 4.0 },
        { minMm: 10, maxMm: 12, minFragments: 10, maxLargestMm2: 8000, maxElongationRatio: 4.0 },
        { minMm: 12, maxMm: 20, minFragments: 10, maxLargestMm2: 10000, maxElongationRatio: 4.0 }
      ]
    },
    ANSI_Z97_1: {
      description: 'American National Standard for Safety Glazing Materials',
      minParticleCount: 40,
      maxLargestParticleMm2: 6450,
      maxLongShardMm: 75,
      edgeZoneWidthMm: 25,
      edgeZoneMaxMm2: 6450
    }
  }
};

class ValidationEngine {
  constructor() {
    this.rules = DEFAULT_RULES;
  }

  /** Load custom rules from JSON object */
  loadRules(rulesJson) {
    try {
      this.rules = { ...DEFAULT_RULES, ...rulesJson };
      console.log('[Validation] Loaded rules v' + this.rules.version);
    } catch (e) {
      console.warn('[Validation] Failed to load custom rules, using defaults:', e);
    }
  }

  get version() { return this.rules.version; }
  get globalFilters() { return this.rules.globalFilters; }

  /**
   * Run validation against computed metrics
   * @param {Object} metrics - { fragmentCount, largestFragmentMm2, averageFragmentMm2,
   *                             densityPer2500mm2, fragments[] }
   * @param {number} thicknessMm - glass thickness
   * @param {string} standard - 'EN_12150' | 'ANSI_Z97_1' | 'BOTH'
   * @returns {ValidationResult}
   */
  validate(metrics, thicknessMm, standard = 'EN_12150') {
    const violations = [];

    if (standard === 'EN_12150' || standard === 'BOTH') {
      violations.push(...this._validateEN12150(metrics, thicknessMm));
    }
    if (standard === 'ANSI_Z97_1' || standard === 'BOTH') {
      violations.push(...this._validateANSI(metrics));
    }

    const critical = violations.filter(v => v.severity === 'critical');

    return {
      pass: critical.length === 0,
      violations,
      criticalCount: critical.length,
      warningCount: violations.length - critical.length,
      standard,
      thicknessMm,
      rulesVersion: this.rules.version,
      timestamp: new Date().toISOString()
    };
  }

  // ── EN 12150 ─────────────────────────────────────────────────────────────

  _validateEN12150(metrics, thicknessMm) {
    const violations = [];
    const rule = this._getEN12150Rule(thicknessMm);

    if (!rule) {
      return [{
        ruleCode: 'EN_12150_THICKNESS',
        standard: 'EN 12150',
        severity: 'warning',
        description: `No EN 12150 rule defined for ${thicknessMm}mm glass`,
        measured: `${thicknessMm}mm`,
        required: '3–20mm'
      }];
    }

    // Rule 1: Minimum fragment count
    if (metrics.fragmentCount < rule.minFragments) {
      violations.push({
        ruleCode: 'EN_12150_MIN_COUNT',
        standard: 'EN 12150',
        severity: 'critical',
        description: `Insufficient fragments for ${thicknessMm}mm glass`,
        measured: `${metrics.fragmentCount} fragments`,
        required: `≥ ${rule.minFragments} per 50×50mm`
      });
    }

    // Rule 2: Largest fragment
    if (metrics.largestFragmentMm2 > rule.maxLargestMm2) {
      violations.push({
        ruleCode: 'EN_12150_MAX_FRAGMENT',
        standard: 'EN 12150',
        severity: 'critical',
        description: 'Fragment exceeds maximum allowed size',
        measured: `${metrics.largestFragmentMm2.toFixed(1)} mm²`,
        required: `≤ ${rule.maxLargestMm2} mm²`
      });
    }

    // Rule 3: Elongated shards
    if (metrics.fragments) {
      const elongated = metrics.fragments.filter(f => f.aspectRatio > rule.maxElongationRatio);
      if (elongated.length > 0) {
        violations.push({
          ruleCode: 'EN_12150_ELONGATED',
          standard: 'EN 12150',
          severity: 'critical',
          description: `${elongated.length} dangerous elongated shard(s) detected`,
          measured: `${elongated.length} shards (ratio > ${rule.maxElongationRatio}:1)`,
          required: '0 elongated shards'
        });
      }
    }

    return violations;
  }

  _getEN12150Rule(thicknessMm) {
    return this.rules.standards.EN_12150.thicknessRules.find(
      r => thicknessMm >= r.minMm && thicknessMm <= r.maxMm
    ) || null;
  }

  // ── ANSI Z97.1 ────────────────────────────────────────────────────────────

  _validateANSI(metrics) {
    const violations = [];
    const ansi = this.rules.standards.ANSI_Z97_1;

    if (metrics.fragmentCount < ansi.minParticleCount) {
      violations.push({
        ruleCode: 'ANSI_MIN_COUNT',
        standard: 'ANSI Z97.1',
        severity: 'critical',
        description: 'Insufficient particle count',
        measured: `${metrics.fragmentCount}`,
        required: `≥ ${ansi.minParticleCount} per 50×50mm`
      });
    }

    if (metrics.largestFragmentMm2 > ansi.maxLargestParticleMm2) {
      violations.push({
        ruleCode: 'ANSI_MAX_PARTICLE',
        standard: 'ANSI Z97.1',
        severity: 'critical',
        description: 'Particle exceeds maximum size',
        measured: `${metrics.largestFragmentMm2.toFixed(1)} mm²`,
        required: `≤ ${ansi.maxLargestParticleMm2} mm²`
      });
    }

    if (metrics.fragments) {
      const longShards = metrics.fragments.filter(f => f.maxDimensionMm > ansi.maxLongShardMm);
      if (longShards.length > 0) {
        violations.push({
          ruleCode: 'ANSI_LONG_SHARD',
          standard: 'ANSI Z97.1',
          severity: 'critical',
          description: `${longShards.length} shard(s) exceed max length`,
          measured: `Max: ${Math.max(...longShards.map(f => f.maxDimensionMm)).toFixed(1)}mm`,
          required: `≤ ${ansi.maxLongShardMm}mm`
        });
      }
    }

    return violations;
  }
}

// Export singleton
window.ValidationEngine = ValidationEngine;
window.validationEngine = new ValidationEngine();
