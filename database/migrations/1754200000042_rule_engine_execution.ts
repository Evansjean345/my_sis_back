import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  MOTEUR DE RÈGLES — exécution des règles (notifications, coupure moteur)
 * =========================================================================
 *
 * Jusqu'ici les règles étaient enregistrées mais jamais appliquées. Elles le
 * sont désormais, après l'enregistrement de chaque événement :
 *
 * ① policy_executions (migration 006) complétée : une ligne par
 *   déclenchement d'une règle.
 *     organization_id  client de la règle (filtre de l'historique)
 *     trigger_type     déclencheur au moment de l'exécution
 *     dedup_key        une seule exécution par fait (événement, arrêt…)
 *     context          ce qui s'est passé : événement, véhicule, vitesse,
 *                      position (relu par les notifications)
 *   `actions_result` (déjà présente) porte le résultat de chaque action.
 *
 * ② policy_engine_cuts : coupures moteur demandées par une règle. Une coupure
 *   n'est JAMAIS envoyée à un véhicule qui roule (garde-fou CM-07) : elle
 *   attend (`waiting`) et est retentée à chaque trame jusqu'à l'arrêt, ou
 *   jusqu'à `expires_at`. Une seule coupure en attente par véhicule.
 *     waiting    en attente de l'arrêt du véhicule
 *     issued     commande créée et émise (`command_id`)
 *     failed     refusée (relais absent, immobilisation désactivée…)
 *     expired    le véhicule ne s'est pas arrêté à temps
 *     cancelled  annulée par un opérateur
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      ALTER TABLE policy_executions
        ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES organizations (id) ON DELETE CASCADE,
        ADD COLUMN IF NOT EXISTS trigger_type    text,
        ADD COLUMN IF NOT EXISTS dedup_key       text,
        ADD COLUMN IF NOT EXISTS context         jsonb NOT NULL DEFAULT '{}'::jsonb;

      UPDATE policy_executions e
         SET organization_id = p.organization_id, trigger_type = p.trigger_type
        FROM policies p
       WHERE p.id = e.policy_id AND e.organization_id IS NULL;

      CREATE UNIQUE INDEX IF NOT EXISTS uq_policy_executions_dedup
        ON policy_executions (policy_id, dedup_key) WHERE dedup_key IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_policy_executions_org
        ON policy_executions (organization_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_policy_executions_vehicle
        ON policy_executions (policy_id, vehicle_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS policy_engine_cuts (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        policy_id           uuid NOT NULL REFERENCES policies (id) ON DELETE CASCADE,
        execution_id        bigint NOT NULL REFERENCES policy_executions (id) ON DELETE CASCADE,
        organization_id     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
        vehicle_id          uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
        status              text NOT NULL DEFAULT 'waiting',
        reason              text NOT NULL,
        attempts            integer NOT NULL DEFAULT 0,
        last_attempt_at     timestamptz,
        last_error_code     text,
        last_error_message  text,
        command_id          uuid REFERENCES device_commands (id) ON DELETE SET NULL,
        note                text,
        expires_at          timestamptz NOT NULL,
        resolved_at         timestamptz,
        created_at          timestamptz NOT NULL DEFAULT now(),
        updated_at          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_policy_engine_cuts_status
          CHECK (status IN ('waiting', 'issued', 'failed', 'expired', 'cancelled'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_policy_engine_cuts_waiting
        ON policy_engine_cuts (vehicle_id) WHERE status = 'waiting';
      CREATE INDEX IF NOT EXISTS idx_policy_engine_cuts_execution ON policy_engine_cuts (execution_id);
      CREATE INDEX IF NOT EXISTS idx_policy_engine_cuts_waiting_expiry
        ON policy_engine_cuts (expires_at) WHERE status = 'waiting';
      DROP TRIGGER IF EXISTS trg_policy_engine_cuts_updated_at ON policy_engine_cuts;
      CREATE TRIGGER trg_policy_engine_cuts_updated_at BEFORE UPDATE ON policy_engine_cuts
        FOR EACH ROW EXECUTE FUNCTION sisbm_set_updated_at();

      -- Notifications d'une exécution (historique des règles).
      CREATE INDEX IF NOT EXISTS idx_notifications_rule_execution
        ON notifications ((payload ->> 'executionId'))
        WHERE template_code LIKE 'rule.%';
    `)
  }

  async down() {
    this.schema.raw(`
      DROP INDEX IF EXISTS idx_notifications_rule_execution;
      DROP TABLE IF EXISTS policy_engine_cuts;
      DROP INDEX IF EXISTS idx_policy_executions_vehicle;
      DROP INDEX IF EXISTS idx_policy_executions_org;
      DROP INDEX IF EXISTS uq_policy_executions_dedup;
      ALTER TABLE policy_executions
        DROP COLUMN IF EXISTS context,
        DROP COLUMN IF EXISTS dedup_key,
        DROP COLUMN IF EXISTS trigger_type,
        DROP COLUMN IF EXISTS organization_id;
    `)
  }
}
