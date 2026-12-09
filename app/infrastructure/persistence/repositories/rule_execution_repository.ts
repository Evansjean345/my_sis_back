import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { writeOutbox } from '#infrastructure/persistence/outbox_writer'
import type {
  PendingRuleCut,
  RuleCutStore,
  RuleEvaluationReader,
  RuleExecutionDraft,
  RuleExecutionStore,
} from '#application/policy/ports'
import type { RuleTrigger } from '#domain/policy/code_legacy/rule/rule_event_types'
import {
  RULE_TRIGGERED_TOPIC,
  type RuleActionResult,
  type RuleForEvaluation,
  type SpeedPolicyForRule,
} from '#domain/policy/code_legacy/rule/rule_execution'
import { executionStatus } from '#domain/policy/rule_evaluation_policy'

/**
 * =========================================================================
 *  MOTEUR DE RÈGLES — exécution (migration 042)
 * =========================================================================
 *   LucidRuleEvaluationReader  règles actives, flottes, délai de répit
 *   LucidRuleExecutionStore    exécution + outbox + coupure, en une transaction
 *   LucidRuleCutStore          coupures en attente de l'arrêt
 */

const toDate = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)))

/** Liaisons d'une requête brute : le pilote PostgreSQL accepte `null` (absent du typage Lucid). */
const liaisons = (values: readonly (string | number | null)[]) => values as unknown as string[]

export class LucidRuleEvaluationReader implements RuleEvaluationReader {
  async activeRules(organizationId: string, trigger: RuleTrigger): Promise<RuleForEvaluation[]> {
    const rows = await db
      .from('policies')
      .where('organization_id', organizationId)
      .where('trigger_type', trigger)
      .where('is_active', true)
      .whereNull('deleted_at')
      .orderBy([
        { column: 'priority', order: 'asc' },
        { column: 'name', order: 'asc' },
      ])
      .select(
        'id',
        'organization_id',
        'version',
        'name',
        'trigger_type',
        'severity',
        'cooldown_seconds',
        'conditions'
      )
    if (rows.length === 0) return []
    const actions = await db
      .from('policy_actions')
      .whereIn(
        'policy_id',
        rows.map((r: any) => r.id)
      )
      .where('is_active', true)
      .orderBy('order_index')
      .select('policy_id', 'action_type', 'config')
    return rows.map((r: any) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      version: Number(r.version),
      name: String(r.name),
      trigger: r.trigger_type as RuleTrigger,
      severity: r.severity,
      cooldownSeconds: Number(r.cooldown_seconds ?? 0),
      conditions: Array.isArray(r.conditions) ? r.conditions : [],
      actions: actions
        .filter((a: any) => a.policy_id === r.id)
        .map((a: any) => ({
          type: a.action_type,
          value: String(a.config?.value ?? ''),
          ...(Array.isArray(a.config?.channels) ? { channels: a.config.channels } : {}),
        })),
    }))
  }

  async fleetsOfVehicle(vehicleId: string): Promise<string[]> {
    const rows = await db
      .from('vehicle_group_members as m')
      .join('vehicle_groups as g', 'g.id', 'm.vehicle_group_id')
      .where('m.vehicle_id', vehicleId)
      .whereNull('g.deleted_at')
      .select('m.vehicle_group_id')
    return rows.map((r: any) => String(r.vehicle_group_id))
  }

  async lastExecutionAt(policyId: string, vehicleId: string): Promise<Date | null> {
    const r = await db
      .from('policy_executions')
      .where('policy_id', policyId)
      .where('vehicle_id', vehicleId)
      .whereNot('status', 'skipped')
      .max('started_at as last')
      .first()
    return r?.last ? toDate(r.last) : null
  }

  async speedPolicies(organizationId: string): Promise<SpeedPolicyForRule[]> {
    const rows = await db
      .from('speed_policies as p')
      .where('p.organization_id', organizationId)
      .where('p.is_active', true)
      .whereNull('p.deleted_at')
      .select(
        'p.id',
        'p.name',
        'p.limit_kph',
        'p.scope',
        'p.geofence_id',
        db.raw(`COALESCE((SELECT array_agg(v.vehicle_id) FROM speed_policy_vehicles v
                  WHERE v.speed_policy_id = p.id), '{}') AS vehicle_ids`)
      )
    return rows.map((r: any) => ({
      id: String(r.id),
      name: String(r.name),
      limitKph: Number(r.limit_kph),
      scope: r.scope,
      zoneId: r.geofence_id ?? null,
      vehicleIds: (r.vehicle_ids ?? []).map(String),
    }))
  }

  async speedEpisode(policyId: string, vehicleId: string) {
    const r = await db
      .from('policy_executions')
      .where('policy_id', policyId)
      .where('vehicle_id', vehicleId)
      .where('trigger_type', 'overspeed')
      .whereNot('status', 'skipped')
      .orderBy('started_at', 'desc')
      .orderBy('id', 'desc')
      .select('id', db.raw(`COALESCE((context ->> 'episodeOpen')::boolean, false) AS open`))
      .first()
    return r ? { executionId: String(r.id), open: Boolean(r.open) } : null
  }
}

export class LucidRuleExecutionStore implements RuleExecutionStore {
  async record(draft: RuleExecutionDraft) {
    return db.transaction(async (trx) => {
      const results: RuleActionResult[] = []
      for (const p of draft.plans) {
        if (p.type === 'notify')
          results.push({ type: 'notify', status: 'queued', channels: p.channels })
        else results.push({ type: 'cut', status: 'waiting' })
      }
      for (const action of draft.ignored)
        results.push({ type: 'ignored', status: 'skipped', action })

      const inserted = await trx.rawQuery(
        `INSERT INTO policy_executions
           (policy_id, policy_version, event_id, vehicle_id, organization_id, trigger_type,
            dedup_key, status, started_at, actions_result, context)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, '[]'::jsonb, ?::jsonb)
         ON CONFLICT (policy_id, dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
         RETURNING id`,
        liaisons([
          draft.rule.id,
          draft.rule.version,
          draft.eventId,
          draft.vehicleId,
          draft.rule.organizationId,
          draft.rule.trigger,
          draft.dedupKey,
          draft.startedAt.toISOString(),
          JSON.stringify(draft.context),
        ])
      )
      const executionId = inserted.rows[0]?.id ? String(inserted.rows[0].id) : null
      if (!executionId) return null

      // Coupure : une seule en attente par véhicule (index uq_policy_engine_cuts_waiting).
      let cutId: string | null = null
      const cut = draft.plans.find((p) => p.type === 'cut')
      if (cut && cut.type === 'cut') {
        const r = await trx.rawQuery(
          `INSERT INTO policy_engine_cuts
             (policy_id, execution_id, organization_id, vehicle_id, reason, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (vehicle_id) WHERE status = 'waiting' DO NOTHING
           RETURNING id`,
          [
            draft.rule.id,
            executionId,
            draft.rule.organizationId,
            draft.vehicleId,
            cut.reason,
            draft.cutExpiresAt.toISOString(),
          ]
        )
        cutId = r.rows[0]?.id ? String(r.rows[0].id) : null
        const i = results.findIndex((x) => x.type === 'cut')
        results[i] = cutId
          ? { type: 'cut', status: 'waiting', cutId }
          : {
              type: 'cut',
              status: 'cancelled',
              note: 'Une coupure est déjà en attente pour ce véhicule : pas de doublon.',
            }
      }

      const status = executionStatus(results)
      await trx
        .from('policy_executions')
        .where('id', executionId)
        .update({
          status,
          actions_result: JSON.stringify(results),
          finished_at: status === 'running' ? null : draft.startedAt.toISOString(),
        })

      // Notifications envoyées APRÈS le COMMIT par l'outbox (RuleNotifications).
      if (draft.plans.some((p) => p.type === 'notify')) {
        // Agrégat : la règle (uuid) ; l'exécution (bigint) est dans la charge utile.
        await writeOutbox(trx, RULE_TRIGGERED_TOPIC, draft.rule.id, {
          executionId,
          policyId: draft.rule.id,
          organizationId: draft.rule.organizationId,
          vehicleId: draft.vehicleId,
        })
      }
      return { executionId, cutId }
    })
  }

  async closeSpeedEpisode(executionId: string, at: Date): Promise<void> {
    await db.rawQuery(
      `UPDATE policy_executions
          SET context = context || jsonb_build_object('episodeOpen', false, 'episodeEndedAt', ?::text)
        WHERE id = ?`,
      [at.toISOString(), executionId]
    )
  }
}

/** Met à jour l'action d'une exécution, puis son statut global. */
export async function updateExecutionAction(
  trx: TransactionClientContract,
  executionId: string,
  match: (r: RuleActionResult) => boolean,
  patch: (r: RuleActionResult) => RuleActionResult,
  at: Date
): Promise<void> {
  const row = await trx
    .from('policy_executions')
    .where('id', executionId)
    .forUpdate()
    .select('actions_result')
    .first()
  if (!row) return
  const results: RuleActionResult[] = Array.isArray(row.actions_result) ? row.actions_result : []
  const next = results.map((r) => (match(r) ? patch(r) : r))
  const status = executionStatus(next)
  await trx
    .from('policy_executions')
    .where('id', executionId)
    .update({
      actions_result: JSON.stringify(next),
      status,
      finished_at: status === 'running' ? null : at.toISOString(),
    })
}

export class LucidRuleCutStore implements RuleCutStore {
  async waiting(vehicleId?: string): Promise<PendingRuleCut[]> {
    const rows = await db
      .from('policy_engine_cuts')
      .where('status', 'waiting')
      .if(Boolean(vehicleId), (q) => q.where('vehicle_id', vehicleId!))
      .orderBy('created_at')
      .select(
        'id',
        'policy_id',
        'execution_id',
        'organization_id',
        'vehicle_id',
        'reason',
        'attempts',
        'expires_at'
      )
    return rows.map((r: any) => ({
      id: String(r.id),
      policyId: String(r.policy_id),
      executionId: String(r.execution_id),
      organizationId: String(r.organization_id),
      vehicleId: String(r.vehicle_id),
      reason: String(r.reason),
      attempts: Number(r.attempts),
      expiresAt: toDate(r.expires_at),
    }))
  }

  async engineAlreadyCut(vehicleId: string): Promise<boolean> {
    const r = await db
      .from('device_commands')
      .where('vehicle_id', vehicleId)
      .whereIn('command_type', ['engine_cut', 'engine_restore'])
      .where('status', 'acknowledged')
      .orderBy([{ column: 'acknowledged_at', order: 'desc', nulls: 'last' }])
      .select('command_type')
      .first()
    return r?.command_type === 'engine_cut'
  }

  async recordAttempt(
    id: string,
    at: Date,
    errorCode: string | null,
    errorMessage: string | null
  ): Promise<void> {
    await db
      .from('policy_engine_cuts')
      .where('id', id)
      .where('status', 'waiting')
      .update({
        attempts: db.raw('attempts + 1'),
        last_attempt_at: at.toISOString(),
        last_error_code: errorCode,
        last_error_message: errorMessage,
      })
  }

  async resolve(id: string, outcome: Parameters<RuleCutStore['resolve']>[1]): Promise<boolean> {
    return db.transaction(async (trx) => {
      const r = await trx.rawQuery(
        `UPDATE policy_engine_cuts
            SET status = ?, resolved_at = ?, command_id = COALESCE(?, command_id),
                last_error_code = COALESCE(?, last_error_code),
                last_error_message = COALESCE(?, last_error_message),
                note = ?,
                attempts = attempts + CASE WHEN ? IN ('issued', 'failed') THEN 1 ELSE 0 END,
                last_attempt_at = CASE WHEN ? IN ('issued', 'failed') THEN ? ELSE last_attempt_at END
          WHERE id = ? AND status = 'waiting'
          RETURNING execution_id`,
        liaisons([
          outcome.status,
          outcome.at.toISOString(),
          outcome.commandId ?? null,
          outcome.errorCode ?? null,
          outcome.errorMessage ?? null,
          outcome.note ?? null,
          outcome.status,
          outcome.status,
          outcome.at.toISOString(),
          id,
        ])
      )
      const executionId = r.rows[0]?.execution_id
      if (!executionId) return false
      await updateExecutionAction(
        trx,
        String(executionId),
        (x) => x.type === 'cut' && x.cutId === id,
        () => ({
          type: 'cut',
          status: outcome.status,
          cutId: id,
          commandId: outcome.commandId ?? null,
          errorCode: outcome.errorCode ?? null,
          errorMessage: outcome.errorMessage ?? null,
          note: outcome.note ?? null,
        }),
        outcome.at
      )
      return true
    })
  }
}
