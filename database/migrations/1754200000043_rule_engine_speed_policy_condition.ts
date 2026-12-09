import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  MOTEUR DE RÈGLES — vitesse de conduite ≥ limite du Contrôle de vitesse
 * =========================================================================
 *
 * La règle « vitesse de conduite » ne compare plus la vitesse à la
 * limitation générale (90 km/h) mais à la limite d'une politique choisie
 * dans « Contrôle de vitesse » (`speed_policies`) :
 *   condition { field: 'speed_policy', operator: 'gte', value: <politique> }
 * La règle « temps de stationnement » garde = / < / > (≠ retiré).
 *
 * Reprise des règles existantes (aucune n'est supprimée) :
 *   - vitesse : si le client a UNE SEULE politique active de portée globale,
 *     la règle la reprend ; sinon elle est DÉSACTIVÉE et sa condition attend
 *     le choix d'une politique (le formulaire le demande à l'ouverture) ;
 *   - stationnement « ≠ » : la règle est DÉSACTIVÉE (opérateur à revoir).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      DO $$
      DECLARE
        r record;
        unique_policy record;
        nb integer;
        cible jsonb;
      BEGIN
        FOR r IN
          SELECT p.id, p.organization_id, p.conditions
            FROM policies p
           WHERE p.trigger_type = 'overspeed'
             AND p.deleted_at IS NULL
             AND EXISTS (
               SELECT 1 FROM jsonb_array_elements(p.conditions) c WHERE c ->> 'field' = 'speed'
             )
        LOOP
          SELECT count(*) INTO nb FROM speed_policies sp
           WHERE sp.organization_id = r.organization_id AND sp.deleted_at IS NULL
             AND sp.is_active AND sp.scope = 'global';
          cible := COALESCE(r.conditions -> 0 -> 'target', '{"type":"all"}'::jsonb);
          IF nb = 1 THEN
            SELECT sp.id, sp.name, sp.limit_kph INTO unique_policy FROM speed_policies sp
             WHERE sp.organization_id = r.organization_id AND sp.deleted_at IS NULL
               AND sp.is_active AND sp.scope = 'global';
            UPDATE policies
               SET conditions = jsonb_build_array(jsonb_build_object(
                     'id', 'c1', 'field', 'speed_policy', 'operator', 'gte',
                     'value', unique_policy.id::text,
                     'valueLabel', unique_policy.name || ' (' || unique_policy.limit_kph || ' km/h)',
                     'target', cible)),
                   version = version + 1
             WHERE id = r.id;
          ELSE
            UPDATE policies
               SET conditions = jsonb_build_array(jsonb_build_object(
                     'id', 'c1', 'field', 'speed_policy', 'operator', 'gte',
                     'value', '', 'target', cible)),
                   is_active = false,
                   version = version + 1
             WHERE id = r.id;
          END IF;
        END LOOP;

        UPDATE policies p
           SET is_active = false, version = version + 1
         WHERE p.trigger_type = 'parking_duration'
           AND p.deleted_at IS NULL
           AND p.is_active
           AND EXISTS (
             SELECT 1 FROM jsonb_array_elements(p.conditions) c WHERE c ->> 'operator' = 'neq'
           );
      END $$;
    `)
  }

  async down() {
    // Reprise non réversible : les anciennes conditions (90 km/h) n'ont pas de sens à restaurer.
  }
}
