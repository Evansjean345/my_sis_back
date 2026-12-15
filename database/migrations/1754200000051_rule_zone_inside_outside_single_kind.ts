import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  MOTEUR DE RÈGLES — zones : « à l'intérieur de » / « à l'extérieur de »
 * =========================================================================
 *
 * Les zones n'ont plus de type (migration 050) ; l'opérateur décrit la
 * position du véhicule par rapport à la zone sélectionnée :
 *   - entrée de zone : « à l'intérieur de » (`in`) ;
 *   - sortie de zone : « à l'extérieur de » (`outside`).
 *
 * ① « égale à » (`eq`) devient `in` (entrée) ou `outside` (sortie) : même
 *   déclenchement.
 * ② « différente de » (`neq`) n'a pas d'équivalent : la condition est convertie
 *   de la même façon et la règle est DÉSACTIVÉE, à revoir avant de la
 *   réactiver.
 *
 * `down` : `in` / `outside` redeviennent « égale à » (`eq`) ; les règles
 * désactivées le restent.
 */
export default class extends BaseSchema {
  private convertir(nouvel: string, operateurs: string[]) {
    const liste = operateurs.map((o) => `'${o}'`).join(', ')
    return `
      UPDATE policies p
         SET conditions = (
               SELECT jsonb_agg(
                        CASE
                          WHEN c ->> 'field' = 'zone' AND c ->> 'operator' IN (${liste})
                            THEN jsonb_set(c, '{operator}', ${nouvel})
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
            WHERE c ->> 'field' = 'zone' AND c ->> 'operator' IN (${liste})
         )
    `
  }

  async up() {
    // ② d'abord : repérer les « différente de » avant la conversion.
    this.schema.raw(`
      UPDATE policies p
         SET is_active = false
       WHERE p.trigger_type IN ('geofence_entry', 'geofence_exit')
         AND p.deleted_at IS NULL
         AND p.is_active
         AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(p.conditions) c
            WHERE c ->> 'field' = 'zone' AND c ->> 'operator' = 'neq'
         )
    `)
    // ① entrée → « à l'intérieur de », sortie → « à l'extérieur de ».
    this.schema.raw(
      this.convertir(
        `CASE WHEN p.trigger_type = 'geofence_entry' THEN '"in"'::jsonb ELSE '"outside"'::jsonb END`,
        ['eq', 'neq']
      )
    )
  }

  async down() {
    this.schema.raw(this.convertir(`'"eq"'::jsonb`, ['in', 'outside']))
  }
}
