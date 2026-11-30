import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  MOTEUR DE RÈGLES — refonte : 7 règles, sites (points d'intérêt)
 * =========================================================================
 *
 * Référentiel : `domain/policy/code_legacy/rule/` (`RULE_TRIGGERS`,
 * `RULE_CONDITIONS`, `RULE_ENGINE_ACTION_TYPES`).
 *
 * ① Trois nouveaux déclencheurs : `site_entry` (entrée de site),
 *   `site_exit` (sortie de site), `parking_duration` (temps de
 *   stationnement). Les déclencheurs existants restent valides en base :
 *   les règles déjà enregistrées ne sont ni supprimées ni modifiées.
 *
 * ② Sites (points d'intérêt) : aucune table nouvelle. Ils sont stockés dans
 *   `geofences` avec `kind = 'poi'` (prévu par la migration 005 et déjà
 *   exclu de `ck_geofences_alert_kind`, migration 033). Index partiel pour
 *   les lister par client.
 *
 * Retour arrière : les règles qui utilisent un nouveau déclencheur ne
 * peuvent pas exister avec l'ancienne contrainte ; elles sont supprimées
 * (actions, cibles et exécutions en cascade), nombre tracé (NOTICE). Les
 * sites restent dans `geofences` (`poi` y était déjà autorisé).
 */
const KEPT = `'overspeed','geofence_exit','geofence_entry','schedule_violation','power_cut',
  'disconnection','sos','jamming','engine_start','engine_stop'`
const ADDED = `'site_entry','site_exit','parking_duration'`

export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      ALTER TABLE policies DROP CONSTRAINT ck_policies_trigger;
      ALTER TABLE policies ADD CONSTRAINT ck_policies_trigger
        CHECK (trigger_type IN (${KEPT}, ${ADDED}));

      CREATE INDEX IF NOT EXISTS idx_geofences_org_poi ON geofences (organization_id)
        WHERE kind = 'poi' AND deleted_at IS NULL;
    `)
  }

  async down() {
    this.schema.raw(`
      DROP INDEX IF EXISTS idx_geofences_org_poi;

      DO $$
      DECLARE removed integer;
      BEGIN
        DELETE FROM policies WHERE trigger_type IN (${ADDED});
        GET DIAGNOSTICS removed = ROW_COUNT;
        RAISE NOTICE 'règles supprimées (site_entry, site_exit, parking_duration) : %', removed;
      END $$;

      ALTER TABLE policies DROP CONSTRAINT ck_policies_trigger;
      ALTER TABLE policies ADD CONSTRAINT ck_policies_trigger CHECK (trigger_type IN (${KEPT}));
    `)
  }
}
