// Migration: ELP AI Gateway application identities
// Created: 2026-11-29
//
// DOWN: reversible (drops the added columns and the usage ledgers)
//
// Each ELP platform (iQuash, ELP GPT, GRUS BrandGrowth, Claude Code) is a
// client profile with an app_slug and its own policy: priority, shared-pool
// allocation, rate and token limits, model allowlist, paid/confidential
// permissions. Usage is kept in per-app daily ledgers so reporting and quota
// enforcement survive the raw `requests` prune. Re-runnable: boot may replay
// migrations over an existing database.

import type { Db } from '../types.js';

function hasColumn(db: Db, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.some(candidate => candidate.name === column);
}

const PROFILE_COLUMNS: Array<[string, string]> = [
  ['app_slug', 'TEXT'],
  ['app_priority', "TEXT NOT NULL DEFAULT 'production'"],
  ['allocation_pct', 'REAL'],
  ['rpm_limit', 'INTEGER'],
  ['daily_token_limit', 'INTEGER'],
  ['allowed_models', 'TEXT'],
  ['allow_paid', 'INTEGER NOT NULL DEFAULT 0'],
  ['allow_confidential', 'INTEGER NOT NULL DEFAULT 0'],
  ['redact_pii', 'INTEGER NOT NULL DEFAULT 0'],
  ['key_source', "TEXT NOT NULL DEFAULT 'dashboard'"],
];

export function up(db: Db): void {
  for (const [name, type] of PROFILE_COLUMNS) {
    if (!hasColumn(db, 'client_profiles', name)) {
      db.prepare(`ALTER TABLE client_profiles ADD COLUMN ${name} ${type}`).run();
    }
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_client_profiles_app_slug
      ON client_profiles(app_slug) WHERE app_slug IS NOT NULL;

    CREATE TABLE IF NOT EXISTS elp_app_usage_daily (
      profile_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      requests INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      rejected_count INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      latency_ms_total INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (profile_id, day)
    );

    CREATE TABLE IF NOT EXISTS elp_app_model_usage_daily (
      profile_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      platform TEXT NOT NULL,
      model_id TEXT NOT NULL,
      requests INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (profile_id, day, platform, model_id)
    );
  `);
}

export function down(db: Db): void {
  db.exec(`
    DROP TABLE IF EXISTS elp_app_model_usage_daily;
    DROP TABLE IF EXISTS elp_app_usage_daily;
    DROP INDEX IF EXISTS idx_client_profiles_app_slug;
  `);
  for (const [name] of [...PROFILE_COLUMNS].reverse()) {
    if (hasColumn(db, 'client_profiles', name)) {
      db.prepare(`ALTER TABLE client_profiles DROP COLUMN ${name}`).run();
    }
  }
}
