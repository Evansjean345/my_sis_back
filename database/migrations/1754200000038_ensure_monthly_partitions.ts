import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  PARTITIONS MENSUELLES — rattrapage et anticipation
 * =========================================================================
 *
 * Les migrations 004 et 010 ne créaient les partitions de `ingest_messages`,
 * `positions` et `audit_logs` que pour « mois précédent → 3 mois plus tard »
 * au moment où elles tournaient. Une fois ce délai passé, PostgreSQL refuse
 * toute ligne (`no partition of relation … found for row`, SQLSTATE 23514) :
 * les trames du 1er décembre 2026 étaient mises en quarantaine.
 *
 * Cette migration crée les partitions manquantes de 3 mois en arrière à
 * 12 mois en avant. La suite est assurée par l'application
 * (`partition_maintenance.ts`) : `sisbm:ingest` les crée d'avance et répare
 * à la volée une partition manquante, `sisbm:partitions:ensure` peut tourner
 * en tâche planifiée.
 *
 * Idempotente (`sisbm_ensure_month_partition`, migration 001).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      DO $$
      DECLARE m date;
      BEGIN
        FOR m IN
          SELECT generate_series(
            date_trunc('month', now()) - interval '3 month',
            date_trunc('month', now()) + interval '12 month',
            interval '1 month'
          )::date
        LOOP
          PERFORM sisbm_ensure_month_partition('ingest_messages', m);
          PERFORM sisbm_ensure_month_partition('positions', m);
          PERFORM sisbm_ensure_month_partition('audit_logs', m);
        END LOOP;
      END $$;
    `)
  }

  /** Les partitions contiennent des données : elles ne sont jamais supprimées. */
  async down() {}
}
