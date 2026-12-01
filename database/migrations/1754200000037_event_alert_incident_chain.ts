import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  ÉVÉNEMENTS → ALERTES → INCIDENTS — mise en service de la chaîne
 * =========================================================================
 *
 * Les tables `events`, `alerts`, `incident_alerts` (migration 007) existent
 * mais n'étaient alimentées par rien. Référentiel :
 * `domain/event/code_legacy/event/` (fichier « LISTE DES ÉVÉNEMENTS SISBM
 * CORE », MAJ du 29/11).
 *
 * ① `events` : les 36 types du fichier Excel (`ck_events_type`), la famille
 *   et le sujet de l'événement. Les lignes d'un ancien type — la table n'est
 *   alimentée par aucun code jusqu'ici — sont supprimées (nombre en NOTICE).
 * ② `alerts` : famille et sujet ; index des alertes OUVERTES par type et
 *   sujet (une alerte ouverte absorbe les répétitions).
 * ③ `incidents` : type d'événement et sujet des incidents ouverts
 *   automatiquement ; index des incidents ouverts par type et sujet.
 * ④ `device_event_states` : mémoire des détecteurs par boîtier (une alarme
 *   ne fait un événement qu'au moment où elle apparaît).
 */
const TYPES = `
  'tracker_disconnected','power_cut',
  'overspeed','schedule_violation','geofence_entry','geofence_exit','site_entry','site_exit',
  'parking_duration',
  'ignition_on','ignition_off','engine_start','engine_cut',
  'vehicle_battery_low','abnormal_voltage','gps_signal_lost','gps_unavailable',
  'gps_antenna_disconnected','gsm_lost','tracker_offline','transmission_error',
  'remote_command_failed',
  'platform_login','login_failed','platform_logout','account_created','rights_modified',
  'account_deleted','settings_modified','remote_command_requested','report_created',
  'incident_declared','incident_qualified','incident_closed','invoice_generated',
  'subscription_expired'
`
const FAMILLES = `'security','driving','engine','technical','system'`
const ANCIENS = `
  'overspeed','geofence_enter','geofence_exit','schedule_violation',
  'ignition_on','ignition_off','unauthorized_start','prolonged_stop',
  'harsh_acceleration','harsh_braking','harsh_cornering',
  'power_cut','low_battery','sos','towing',
  'device_online','device_offline','gps_lost','gps_restored',
  'immobilization_executed','immobilization_restored'
`

export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      -- ① events
      ALTER TABLE events DROP CONSTRAINT ck_events_type;
      DO $$
      DECLARE removed integer;
      BEGIN
        DELETE FROM events WHERE event_type NOT IN (${TYPES});
        GET DIAGNOSTICS removed = ROW_COUNT;
        RAISE NOTICE 'événements d''un ancien type supprimés : %', removed;
      END $$;
      ALTER TABLE events ADD CONSTRAINT ck_events_type CHECK (event_type IN (${TYPES}));
      ALTER TABLE events
        ADD COLUMN family      text,
        ADD COLUMN subject_key text;
      ALTER TABLE events ADD CONSTRAINT ck_events_family
        CHECK (family IS NULL OR family IN (${FAMILLES}));
      CREATE INDEX idx_events_org_family_occurred
        ON events (organization_id, family, occurred_at DESC);

      -- ② alerts
      ALTER TABLE alerts
        ADD COLUMN family      text,
        ADD COLUMN subject_key text;
      ALTER TABLE alerts ADD CONSTRAINT ck_alerts_family
        CHECK (family IS NULL OR family IN (${FAMILLES}));
      CREATE INDEX idx_alerts_open_subject
        ON alerts (organization_id, alert_type, subject_key)
        WHERE status IN ('new', 'acknowledged');

      -- ③ incidents
      ALTER TABLE incidents
        ADD COLUMN event_type  text,
        ADD COLUMN subject_key text;
      CREATE INDEX idx_incidents_open_event
        ON incidents (organization_id, event_type, subject_key)
        WHERE status IN ('open', 'in_progress') AND event_type IS NOT NULL;

      -- ④ mémoire des détecteurs
      CREATE TABLE device_event_states (
        device_id       uuid PRIMARY KEY REFERENCES devices (id) ON DELETE CASCADE,
        organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
        vehicle_id      uuid REFERENCES vehicles (id) ON DELETE SET NULL,
        state           jsonb NOT NULL DEFAULT '{}'::jsonb,
        updated_at      timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_device_event_states_state CHECK (jsonb_typeof(state) = 'object')
      );
    `)
  }

  /** Les événements supprimés à la montée (ancien type) ne sont pas restaurés. */
  async down() {
    this.schema.raw(`
      DROP TABLE IF EXISTS device_event_states;

      DROP INDEX IF EXISTS idx_incidents_open_event;
      ALTER TABLE incidents DROP COLUMN IF EXISTS subject_key, DROP COLUMN IF EXISTS event_type;

      DROP INDEX IF EXISTS idx_alerts_open_subject;
      ALTER TABLE alerts DROP CONSTRAINT IF EXISTS ck_alerts_family;
      ALTER TABLE alerts DROP COLUMN IF EXISTS subject_key, DROP COLUMN IF EXISTS family;

      DROP INDEX IF EXISTS idx_events_org_family_occurred;
      ALTER TABLE events DROP CONSTRAINT IF EXISTS ck_events_family;
      ALTER TABLE events DROP COLUMN IF EXISTS subject_key, DROP COLUMN IF EXISTS family;
      ALTER TABLE events DROP CONSTRAINT ck_events_type;
      DO $$
      DECLARE removed integer;
      BEGIN
        DELETE FROM events WHERE event_type NOT IN (${ANCIENS});
        GET DIAGNOSTICS removed = ROW_COUNT;
        RAISE NOTICE 'événements d''un nouveau type supprimés : %', removed;
      END $$;
      ALTER TABLE events ADD CONSTRAINT ck_events_type CHECK (event_type IN (${ANCIENS}));
    `)
  }
}
