import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  MOTEUR DE RÈGLES — zones : « à l'intérieur de » / « à l'extérieur de »
 * =========================================================================
 *
 * La condition d'une règle de zone décrit la POSITION du véhicule par rapport
 * à la zone choisie :
 *   - entrée de zone  : « à l'intérieur de » (`in`)       — il y entre ;
 *   - sortie de zone  : « à l'extérieur de » (`outside`)  — il en sort.
 * Les sites gardent « égal à » (`eq`).
 *
 * Reprise des règles existantes :
 *   - `eq` (« égale à ») devient `in` (entrée) ou `outside` (sortie) : même
 *     déclenchement ;
 *   - `neq` (« différente de », c.-à-d. une AUTRE zone) n'a plus d'équivalent :
 *     la condition est convertie de la même façon et la règle est DÉSACTIVÉE,
 *     à revoir avant de la réactiver.
 */
const CONVERSION = `
  CASE
    WHEN p.trigger_type = 'geofence_entry' THEN 'in'
    ELSE 'outside'
  END
`

export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      UPDATE policies p
         SET is_active = is_active AND NOT EXISTS (
               SELECT 1 FROM jsonb_array_elements(p.conditions) c
                WHERE c ->> 'field' = 'zone' AND c ->> 'operator' = 'neq'
             ),
             conditions = (
               SELECT jsonb_agg(
                        CASE
                          WHEN c ->> 'field' = 'zone' AND c ->> 'operator' IN ('eq', 'neq')
                            THEN jsonb_set(c, '{operator}', to_jsonb(${CONVERSION}))
                          ELSE c
                        END
                        ORDER BY i
                      )
                 FROM jsonb_array_elements(p.conditions) WITH ORDINALITY AS t(c, i)
             ),
             version = version + 1,
             updated_at = now()
       WHERE p.trigger_type IN ('geofence_entry', 'geofence_exit')
         AND p.deleted_at IS NULL
         AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(p.conditions) c
            WHERE c ->> 'field' = 'zone' AND c ->> 'operator' IN ('eq', 'neq')
         )
    `)
  }

  async down() {
    // Retour à « égale à » ; les règles désactivées par la migration le restent.
    this.schema.raw(`
      UPDATE policies p
         SET conditions = (
               SELECT jsonb_agg(
                        CASE
                          WHEN c ->> 'field' = 'zone' AND c ->> 'operator' IN ('in', 'outside')
                            THEN jsonb_set(c, '{operator}', '"eq"')
                          ELSE c
                        END
                        ORDER BY i
                      )
                 FROM jsonb_array_elements(p.conditions) WITH ORDINALITY AS t(c, i)
             ),
             version = version + 1,
             updated_at = now()
       WHERE p.trigger_type IN ('geofence_entry', 'geofence_exit')
         AND p.deleted_at IS NULL
    `)
  }
}
