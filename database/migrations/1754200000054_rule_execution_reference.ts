import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  RÉFÉRENCE DES ALERTES DE CONDUITE — `AL-2026-0412`
 * =========================================================================
 *
 * Chaque exécution d'une règle (« alerte de conduite ») reçoit une référence
 * lisible, reprise dans l'e-mail, le SMS, la notification push et
 * l'historique des règles :
 *
 *     AL-<année à Abidjan>-<numéro sur 4 chiffres au minimum>
 *
 * Le numéro vient d'une séquence unique (il ne repart pas à 1 chaque année :
 * une référence reste ainsi unique même si l'année change en cours de
 * traitement).
 *
 * Sans réécriture de table : la colonne est ajoutée SANS valeur par défaut
 * (une valeur volatile réécrirait toutes les lignes), puis la valeur par
 * défaut est posée — elle ne vaut que pour les nouvelles exécutions. Les
 * exécutions antérieures gardent `reference` NULL ; les lectures leur
 * calculent une référence de repli à partir de l'identifiant (`AL-AAAA-<id>`).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      CREATE SEQUENCE IF NOT EXISTS policy_execution_reference_seq;
      ALTER TABLE policy_executions ADD COLUMN IF NOT EXISTS reference text;
      ALTER TABLE policy_executions ALTER COLUMN reference SET DEFAULT
        'AL-' || to_char(now() AT TIME ZONE 'Africa/Abidjan', 'YYYY') || '-' ||
        lpad(nextval('policy_execution_reference_seq')::text, 4, '0');
      CREATE UNIQUE INDEX IF NOT EXISTS uq_policy_executions_reference
        ON policy_executions (reference) WHERE reference IS NOT NULL;
    `)
  }

  async down() {
    this.schema.raw(`
      DROP INDEX IF EXISTS uq_policy_executions_reference;
      ALTER TABLE policy_executions DROP COLUMN IF EXISTS reference;
      DROP SEQUENCE IF EXISTS policy_execution_reference_seq;
    `)
  }
}
