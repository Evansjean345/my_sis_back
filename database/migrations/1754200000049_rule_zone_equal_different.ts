import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  MOTEUR DE RÈGLES — zones : retour à « égale à » / « différente de »
 * =========================================================================
 *
 * Entrée de zone et sortie de zone : la zone est ÉGALE ou DIFFÉRENTE de la
 * zone sélectionnée. « À l'intérieur de » (`in`) et « à l'extérieur de »
 * (`outside`), posés par la migration 048, redeviennent « égale à » (`eq`) :
 * même déclenchement.
 *
 * Les règles désactivées par la 048 (elles étaient en « différente de ») le
 * restent : la 048 n'a pas gardé l'opérateur d'origine. À revoir dans le
 * moteur de règles (remettre « différente de » si besoin) puis réactiver.
 */
export default class extends BaseSchema {
  async up() {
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
         AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(p.conditions) c
            WHERE c ->> 'field' = 'zone' AND c ->> 'operator' IN ('in', 'outside')
         )
    `)
  }

  async down() {
    // Rien à défaire : « égale à » reste valide avec la migration 048 annulée.
  }
}
