import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  AFFECTATIONS DATÉES DES CONDUCTEURS ET BARÈME DU SCORE DE CONDUITE
 * =========================================================================
 *
 * ① driver_assignments
 *   Un conducteur est affecté à un véhicule pour une période : date de début,
 *   date de fin facultative (bornes INCLUSES), type `principal` ou
 *   `temporary` (une affectation temporaire a toujours une date de fin).
 *   Plusieurs conducteurs se succèdent sur un véhicule, jamais en même temps :
 *   l'exclusion `ex_driver_assignments_vehicle_overlap` refuse deux périodes
 *   qui se chevauchent sur le même véhicule. Chaque trajet et chaque
 *   événement d'un véhicule appartient ainsi à UN conducteur au plus.
 *   Une relève se fait donc d'un jour sur l'autre (fin le 20, début le 21).
 *
 * ② drivers.vehicle_id devient le cache du « véhicule actuel »
 *   Source de vérité : les affectations. `vehicle_id` reflète l'affectation
 *   en cours aujourd'hui (temporaire d'abord, sinon principale) :
 *     - toute écriture d'affectation le recalcule (trigger) ;
 *     - les anciennes écritures directes de `vehicle_id` (création avec
 *       véhicule, PUT /drivers/:id/vehicle, changement d'organisation,
 *       suppression, transfert de véhicule) restent valables : elles
 *       clôturent les affectations en cours et, si un véhicule est donné,
 *       ouvrent une affectation principale à partir d'aujourd'hui ;
 *     - `sisbm_refresh_driver_vehicles()` remet le cache à jour après un
 *       changement de jour (fin ou début d'une affectation sans écriture).
 *   La variable de session `sisbm.driver_sync` évite que le recalcul du
 *   cache ne relance la clôture des affectations.
 *
 * ③ driver_score_rules
 *   Barème GLOBAL du score de conduite : des points signés par critère
 *   (malus négatif, bonus positif). Score = 100 + Σ points × quantité,
 *   borné entre 0 et 100. Liste des critères :
 *   `app/domain/fleet/code_legacy/driver_scoring.ts`.
 *
 * Reprise de l'existant : chaque conducteur rattaché à un véhicule reçoit une
 * affectation principale ouverte, commencée le jour de sa dernière mise à
 * jour. Un véhicule partagé par plusieurs conducteurs n'en garde qu'un (le
 * plus récemment modifié) : les autres sont détachés (NOTICE au migrate).
 */

const CRITERES: Array<[string, number]> = [
  ['trip', 0],
  ['overspeed', -5],
  ['stop', 0],
  ['parking_hour', 0],
  ['parking_prolonged', -2],
  ['schedule_violation', -5],
  ['distance_100km', 1],
  ['geofence_entry', 0],
  ['geofence_exit', 0],
  ['geofence_hour', 0],
  ['site_entry', 1],
  ['site_exit', 0],
]

export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      CREATE EXTENSION IF NOT EXISTS btree_gist;

      CREATE TABLE driver_assignments (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        driver_id   uuid NOT NULL REFERENCES drivers (id) ON DELETE CASCADE,
        vehicle_id  uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
        kind        text NOT NULL DEFAULT 'principal',
        starts_on   date NOT NULL,
        ends_on     date,
        created_at  timestamptz NOT NULL DEFAULT now(),
        updated_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_driver_assignments_kind CHECK (kind IN ('principal','temporary')),
        CONSTRAINT ck_driver_assignments_dates CHECK (ends_on IS NULL OR ends_on >= starts_on),
        CONSTRAINT ck_driver_assignments_temporary_end CHECK (kind <> 'temporary' OR ends_on IS NOT NULL),
        CONSTRAINT ex_driver_assignments_vehicle_overlap EXCLUDE USING gist (
          vehicle_id WITH =,
          daterange(starts_on, ends_on, '[]') WITH &&
        )
      );
      CREATE INDEX idx_driver_assignments_driver ON driver_assignments (driver_id, starts_on DESC);
      CREATE INDEX idx_driver_assignments_vehicle ON driver_assignments (vehicle_id, starts_on DESC);
      CREATE TRIGGER trg_driver_assignments_updated_at BEFORE UPDATE ON driver_assignments
        FOR EACH ROW EXECUTE FUNCTION sisbm_set_updated_at();
    `)

    // Cloisonnement : même règle que drivers.vehicle_id (migration 018).
    this.schema.raw(`
      CREATE OR REPLACE FUNCTION sisbm_check_driver_assignment_tenant()
      RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE
        org_conducteur uuid;
        org_vehicule   uuid;
      BEGIN
        SELECT organization_id INTO org_conducteur FROM drivers  WHERE id = NEW.driver_id;
        SELECT organization_id INTO org_vehicule   FROM vehicles WHERE id = NEW.vehicle_id;
        IF org_conducteur IS NOT NULL AND org_conducteur IS DISTINCT FROM org_vehicule THEN
          RAISE EXCEPTION 'CM-17 : le conducteur (%) et le vehicule (%) appartiennent a des organisations differentes',
            org_conducteur, org_vehicule
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END $$;

      CREATE TRIGGER trg_driver_assignments_tenant
        BEFORE INSERT OR UPDATE OF driver_id, vehicle_id ON driver_assignments
        FOR EACH ROW EXECUTE FUNCTION sisbm_check_driver_assignment_tenant();
    `)

    // Cache drivers.vehicle_id : affectation en cours aujourd'hui.
    this.schema.raw(`
      CREATE OR REPLACE FUNCTION sisbm_current_driver_vehicle(p_driver uuid)
      RETURNS uuid
      LANGUAGE sql STABLE AS $$
        SELECT vehicle_id FROM driver_assignments
         WHERE driver_id = p_driver
           AND starts_on <= current_date
           AND (ends_on IS NULL OR ends_on >= current_date)
         ORDER BY (kind = 'temporary') DESC, starts_on DESC
         LIMIT 1
      $$;

      CREATE OR REPLACE FUNCTION sisbm_refresh_driver_vehicles(p_driver uuid DEFAULT NULL)
      RETURNS integer
      LANGUAGE plpgsql AS $$
      DECLARE
        n integer;
      BEGIN
        PERFORM set_config('sisbm.driver_sync', 'on', true);
        UPDATE drivers d
           SET vehicle_id = sisbm_current_driver_vehicle(d.id)
         WHERE (p_driver IS NULL OR d.id = p_driver)
           AND d.deleted_at IS NULL
           AND d.vehicle_id IS DISTINCT FROM sisbm_current_driver_vehicle(d.id);
        GET DIAGNOSTICS n = ROW_COUNT;
        PERFORM set_config('sisbm.driver_sync', 'off', true);
        RETURN n;
      END $$;

      CREATE OR REPLACE FUNCTION sisbm_driver_assignments_changed()
      RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP <> 'INSERT' THEN
          PERFORM sisbm_refresh_driver_vehicles(OLD.driver_id);
        END IF;
        IF TG_OP <> 'DELETE' THEN
          PERFORM sisbm_refresh_driver_vehicles(NEW.driver_id);
        END IF;
        RETURN NULL;
      END $$;

      CREATE TRIGGER trg_driver_assignments_cache
        AFTER INSERT OR UPDATE OR DELETE ON driver_assignments
        FOR EACH ROW EXECUTE FUNCTION sisbm_driver_assignments_changed();
    `)

    // Écritures directes sur drivers (anciens chemins) → affectations.
    this.schema.raw(`
      -- Clôt les affectations EN COURS d'un conducteur (filtre facultatif sur
      -- les véhicules hors d'une organisation) : la veille, ou suppression si
      -- elles commencent aujourd'hui ; \`avec_futures\` supprime aussi celles à venir.
      CREATE OR REPLACE FUNCTION sisbm_end_driver_assignments(
        p_driver uuid, p_hors_org uuid DEFAULT NULL, avec_futures boolean DEFAULT false
      )
      RETURNS void
      LANGUAGE sql AS $$
        DELETE FROM driver_assignments a
         WHERE a.driver_id = p_driver
           AND (a.starts_on = current_date OR (avec_futures AND a.starts_on > current_date))
           AND (p_hors_org IS NULL OR NOT EXISTS (
                 SELECT 1 FROM vehicles v WHERE v.id = a.vehicle_id AND v.organization_id = p_hors_org));
        UPDATE driver_assignments a
           SET ends_on = current_date - 1
         WHERE a.driver_id = p_driver
           AND a.starts_on < current_date
           AND (a.ends_on IS NULL OR a.ends_on >= current_date)
           AND (p_hors_org IS NULL OR NOT EXISTS (
                 SELECT 1 FROM vehicles v WHERE v.id = a.vehicle_id AND v.organization_id = p_hors_org));
      $$;

      CREATE OR REPLACE FUNCTION sisbm_driver_vehicle_written()
      RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF current_setting('sisbm.driver_sync', true) = 'on' THEN
          RETURN NULL;
        END IF;

        -- Conducteur supprimé : plus aucune affectation en cours ni à venir.
        IF NEW.deleted_at IS NOT NULL THEN
          PERFORM sisbm_end_driver_assignments(NEW.id, NULL, true);
          RETURN NULL;
        END IF;

        -- Changement d'organisation : seules restent les affectations à ses véhicules.
        IF TG_OP = 'UPDATE' AND NEW.organization_id IS NOT NULL
           AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
          PERFORM sisbm_end_driver_assignments(NEW.id, NEW.organization_id, true);
        END IF;

        -- Nouveau véhicule (ou aucun) : fin des affectations en cours, puis
        -- affectation principale ouverte à partir d'aujourd'hui. Les
        -- affectations planifiées (à venir) sont conservées.
        IF (TG_OP = 'INSERT' AND NEW.vehicle_id IS NOT NULL)
           OR (TG_OP = 'UPDATE' AND NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id) THEN
          PERFORM sisbm_end_driver_assignments(NEW.id);
          IF NEW.vehicle_id IS NOT NULL THEN
            INSERT INTO driver_assignments (driver_id, vehicle_id, kind, starts_on)
            VALUES (NEW.id, NEW.vehicle_id, 'principal', current_date);
          END IF;
        END IF;
        RETURN NULL;
      END $$;

      CREATE TRIGGER trg_drivers_vehicle_written
        AFTER INSERT OR UPDATE OF vehicle_id, organization_id, deleted_at ON drivers
        FOR EACH ROW EXECUTE FUNCTION sisbm_driver_vehicle_written();
    `)

    // Reprise : une affectation principale par véhicule (conducteur le plus récent).
    this.schema.raw(`
      DO $$
      DECLARE
        detaches integer;
      BEGIN
        INSERT INTO driver_assignments (driver_id, vehicle_id, kind, starts_on)
        SELECT DISTINCT ON (d.vehicle_id) d.id, d.vehicle_id, 'principal',
               LEAST(d.updated_at::date, current_date)
          FROM drivers d
         WHERE d.vehicle_id IS NOT NULL AND d.deleted_at IS NULL
         ORDER BY d.vehicle_id, d.updated_at DESC;

        PERFORM set_config('sisbm.driver_sync', 'on', true);
        UPDATE drivers d SET vehicle_id = NULL
         WHERE d.vehicle_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM driver_assignments a WHERE a.driver_id = d.id);
        GET DIAGNOSTICS detaches = ROW_COUNT;
        PERFORM set_config('sisbm.driver_sync', 'off', true);
        IF detaches > 0 THEN
          RAISE NOTICE 'driver_assignments : % conducteur(s) detache(s) d''un vehicule partage', detaches;
        END IF;
      END $$;
    `)

    this.schema.raw(`
      CREATE TABLE driver_score_rules (
        criterion  text PRIMARY KEY,
        points     numeric(6,2) NOT NULL DEFAULT 0,
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_driver_score_rules_criterion CHECK (criterion IN (${CRITERES.map(([c]) => `'${c}'`).join(',')})),
        CONSTRAINT ck_driver_score_rules_points CHECK (points BETWEEN -100 AND 100)
      );
      CREATE TRIGGER trg_driver_score_rules_updated_at BEFORE UPDATE ON driver_score_rules
        FOR EACH ROW EXECUTE FUNCTION sisbm_set_updated_at();
      INSERT INTO driver_score_rules (criterion, points) VALUES
        ${CRITERES.map(([c, p]) => `('${c}', ${p})`).join(',\n        ')};
    `)
  }

  async down() {
    this.schema.raw(`
      DROP TABLE IF EXISTS driver_score_rules;
      DROP TRIGGER IF EXISTS trg_drivers_vehicle_written ON drivers;
      DROP FUNCTION IF EXISTS sisbm_driver_vehicle_written();
      DROP FUNCTION IF EXISTS sisbm_end_driver_assignments(uuid, uuid, boolean);
      DROP TABLE IF EXISTS driver_assignments;
      DROP FUNCTION IF EXISTS sisbm_driver_assignments_changed();
      DROP FUNCTION IF EXISTS sisbm_refresh_driver_vehicles(uuid);
      DROP FUNCTION IF EXISTS sisbm_current_driver_vehicle(uuid);
      DROP FUNCTION IF EXISTS sisbm_check_driver_assignment_tenant();
    `)
  }
}
