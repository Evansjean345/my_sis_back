import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  MOTEUR DE RÈGLES — vitesse de conduite : « supérieure à » / « égale à »
 * =========================================================================
 *
 * La règle « vitesse de conduite » propose deux opérateurs, une condition
 * chacun : vitesse > limite de la politique du Contrôle de vitesse, et
 * vitesse = limite (au km/h près). « ≥ » (`gte`) n'est plus proposé.
 *
 * Reprise des règles existantes : leurs conditions « ≥ » passent en « > »
 * (même règle, à 1 km/h près). Aucune règle n'est désactivée.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      UPDATE policies p
         SET conditions = (
               SELECT jsonb_agg(
                        CASE
                          WHEN c ->> 'field' = 'speed_policy' AND c ->> 'operator' = 'gte'
                            THEN jsonb_set(c, '{operator}', '"gt"')
                          ELSE c
                        END
                        ORDER BY i
                      )
                 FROM jsonb_array_elements(p.conditions) WITH ORDINALITY AS t(c, i)
             ),
             version = version + 1
       WHERE p.trigger_type = 'overspeed'
         AND p.deleted_at IS NULL
         AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(p.conditions) c
            WHERE c ->> 'field' = 'speed_policy' AND c ->> 'operator' = 'gte'
         )
    `)
  }

  async down() {
    this.schema.raw(`
      UPDATE policies p
         SET conditions = (
               SELECT jsonb_agg(
                        CASE
                          WHEN c ->> 'field' = 'speed_policy' AND c ->> 'operator' = 'gt'
                            THEN jsonb_set(c, '{operator}', '"gte"')
                          ELSE c
                        END
                        ORDER BY i
                      )
                 FROM jsonb_array_elements(p.conditions) WITH ORDINALITY AS t(c, i)
             ),
             version = version + 1
       WHERE p.trigger_type = 'overspeed'
         AND p.deleted_at IS NULL
    `)
  }
}
