import {
  RULE_EXECUTION_REFERENCE_SQL,
  type RuleExecutionEntryWithReference,
} from '#domain/policy/rule_execution_reference'
import db from '@adonisjs/lucid/services/db'
import type {
  RuleExecutionEntry,
  RuleExecutionPage,
  RuleExecutionQuery,
} from '#domain/policy/code_legacy/rule/rule_execution_history'

const iso = (v: unknown): string | null => (v ? new Date(String(v)).toISOString() : null)

/**
 * Historique des exécutions des règles : déclenchements, notifications
 * journalisées (`notifications.payload.executionId`) et état courant de la
 * coupure moteur (`policy_engine_cuts`, commande boîtier).
 */
export class LucidRuleExecutionReader {
  async list(q: RuleExecutionQuery): Promise<RuleExecutionPage> {
    const where: string[] = ["e.status <> 'skipped'"]
    const binds: (string | number)[] = []
    if (q.organizationId) {
      where.push('e.organization_id = ?')
      binds.push(q.organizationId)
    }
    if (q.ruleId) {
      where.push('e.policy_id = ?')
      binds.push(q.ruleId)
    }
    if (q.vehicleId) {
      where.push('e.vehicle_id = ?')
      binds.push(q.vehicleId)
    }
    if (q.from) {
      where.push(`e.started_at >= (?::date)::timestamptz`)
      binds.push(q.from)
    }
    if (q.to) {
      where.push(`e.started_at < (?::date + 1)::timestamptz`)
      binds.push(q.to)
    }
    const base = where.join(' AND ')
    const filtre = q.status ? `${base} AND e.status = ?` : base
    const bindsFiltre = q.status ? [...binds, q.status] : binds

    const [comptes, lignes] = await Promise.all([
      db.rawQuery(
        `SELECT e.status, count(*)::int AS n FROM policy_executions e WHERE ${base} GROUP BY e.status`,
        binds
      ),
      db.rawQuery(
        `SELECT e.id, ${RULE_EXECUTION_REFERENCE_SQL} AS reference,
                e.status, e.started_at, e.finished_at, e.context, e.actions_result,
                p.id AS rule_id, p.name AS rule_name, COALESCE(e.trigger_type, p.trigger_type) AS trigger,
                p.severity,
                o.id AS org_id, o.name AS org_name, o.code AS org_code,
                v.id AS vehicle_id, v.registration,
                c.id AS cut_id, c.status AS cut_status, c.attempts AS cut_attempts,
                c.last_error_code, c.last_error_message, c.note AS cut_note, c.expires_at,
                c.resolved_at, c.command_id, dc.status AS command_status,
                count(*) OVER () AS total
           FROM policy_executions e
           JOIN policies p ON p.id = e.policy_id
           JOIN organizations o ON o.id = e.organization_id
           LEFT JOIN vehicles v ON v.id = e.vehicle_id
           LEFT JOIN LATERAL (
             SELECT * FROM policy_engine_cuts pc WHERE pc.execution_id = e.id
              ORDER BY pc.created_at DESC LIMIT 1
           ) c ON true
           LEFT JOIN device_commands dc ON dc.id = c.command_id
          WHERE ${filtre}
          ORDER BY e.started_at DESC, e.id DESC
          LIMIT ? OFFSET ?`,
        [...bindsFiltre, q.perPage, (q.page - 1) * q.perPage]
      ),
    ])

    const ids = lignes.rows.map((r: any) => String(r.id))
    const notifs = ids.length
      ? await db.rawQuery(
          `SELECT payload ->> 'executionId' AS execution_id, channel, status, count(*)::int AS n
             FROM notifications
            WHERE template_code LIKE 'rule.%' AND payload ->> 'executionId' = ANY(?)
            GROUP BY 1, 2, 3`,
          [ids]
        )
      : { rows: [] }
    const parExecution = new Map<string, RuleExecutionEntry['notifications']>()
    for (const n of notifs.rows as any[]) {
      const list = parExecution.get(n.execution_id) ?? []
      list.push({ channel: n.channel, status: n.status, count: n.n })
      parExecution.set(n.execution_id, list)
    }

    const counts = { running: 0, succeeded: 0, partial: 0, failed: 0 }
    for (const c of comptes.rows as any[]) {
      if (c.status in counts) counts[c.status as keyof typeof counts] = c.n
    }

    return {
      data: lignes.rows.map((r: any): RuleExecutionEntryWithReference => ({
        id: String(r.id),
        reference: String(r.reference),
        rule: { id: r.rule_id, name: r.rule_name, trigger: r.trigger, severity: r.severity },
        organization: { id: r.org_id, name: r.org_name, code: r.org_code },
        vehicle: r.vehicle_id ? { id: r.vehicle_id, registration: r.registration } : null,
        status: r.status,
        startedAt: iso(r.started_at)!,
        finishedAt: iso(r.finished_at),
        context: r.context ?? {},
        actions: Array.isArray(r.actions_result) ? r.actions_result : [],
        cut: r.cut_id
          ? {
              id: r.cut_id,
              status: r.cut_status,
              attempts: Number(r.cut_attempts ?? 0),
              lastErrorCode: r.last_error_code ?? null,
              lastErrorMessage: r.last_error_message ?? null,
              note: r.cut_note ?? null,
              expiresAt: iso(r.expires_at)!,
              resolvedAt: iso(r.resolved_at),
              commandId: r.command_id ?? null,
              commandStatus: r.command_status ?? null,
            }
          : null,
        notifications: parExecution.get(String(r.id)) ?? [],
      })),
      meta: {
        total: Number(lignes.rows[0]?.total ?? 0),
        page: q.page,
        perPage: q.perPage,
        counts,
      },
    }
  }

  /** Organisation d'une coupure (contrôle d'accès avant annulation). */
  async cutOwner(cutId: string): Promise<{ organizationId: string; status: string } | null> {
    const r = await db
      .from('policy_engine_cuts')
      .where('id', cutId)
      .select('organization_id', 'status')
      .first()
    return r ? { organizationId: String(r.organization_id), status: String(r.status) } : null
  }
}
