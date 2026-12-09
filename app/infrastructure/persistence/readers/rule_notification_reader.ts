import db from '@adonisjs/lucid/services/db'
import type {
  RuleAudience,
  RuleNotificationContext,
  RuleNotificationReader,
} from '#application/policy/ports'
import type { RuleActionResult } from '#domain/policy/code_legacy/rule/rule_execution'
import { updateExecutionAction } from '#infrastructure/persistence/repositories/rule_execution_repository'

/**
 * Notifications des règles : exécution et destinataires RELUS au moment de
 * l'envoi (traitement de l'outbox `rule.triggered`).
 */
export class LucidRuleNotificationReader implements RuleNotificationReader {
  async execution(executionId: string): Promise<RuleNotificationContext | null> {
    const r = await db
      .from('policy_executions as e')
      .join('policies as p', 'p.id', 'e.policy_id')
      .join('organizations as o', 'o.id', 'p.organization_id')
      .leftJoin('vehicles as v', 'v.id', 'e.vehicle_id')
      .where('e.id', executionId)
      .select(
        'e.id',
        'e.actions_result',
        'e.context',
        'e.vehicle_id',
        'e.trigger_type',
        'p.id as policy_id',
        'p.name as policy_name',
        'p.severity',
        'p.trigger_type as policy_trigger',
        'p.organization_id',
        'o.name as organization_name',
        'v.registration'
      )
      .first()
    if (!r) return null
    const results: RuleActionResult[] = Array.isArray(r.actions_result) ? r.actions_result : []
    const notify = results.find((x) => x.type === 'notify')
    return {
      executionId: String(r.id),
      ruleId: String(r.policy_id),
      ruleName: String(r.policy_name),
      severity: String(r.severity),
      trigger: String(r.trigger_type ?? r.policy_trigger),
      organizationId: String(r.organization_id),
      organizationName: String(r.organization_name),
      vehicleId: r.vehicle_id ?? null,
      vehicleRegistration: r.registration ?? null,
      context: r.context,
      notify: notify && notify.type === 'notify' ? notify : null,
      engineCut: results.some((x) => x.type === 'cut'),
    }
  }

  async audience(organizationId: string): Promise<RuleAudience> {
    const [org, comptes] = await Promise.all([
      db
        .from('organizations')
        .where('id', organizationId)
        .whereNull('deleted_at')
        .select('contact_email', 'contact_phone')
        .first(),
      db
        .from('users')
        .where('organization_id', organizationId)
        .whereNull('deleted_at')
        .where('status', 'active')
        .orderBy('created_at')
        .select('id', 'full_name', 'email', 'phone'),
    ])
    return {
      contactEmail: org?.contact_email ?? null,
      contactPhone: org?.contact_phone ?? null,
      users: comptes.map((c: any) => ({
        userId: String(c.id),
        fullName: String(c.full_name),
        email: c.email ?? null,
        phone: c.phone ?? null,
      })),
    }
  }

  async recordDelivery(
    executionId: string,
    delivery: Parameters<RuleNotificationReader['recordDelivery']>[1]
  ): Promise<void> {
    await db.transaction(async (trx) => {
      await updateExecutionAction(
        trx,
        executionId,
        (x) => x.type === 'notify',
        (x) =>
          x.type === 'notify'
            ? {
                ...x,
                status: delivery.status,
                sent: delivery.sent,
                failed: delivery.failed,
                ...(delivery.note ? { note: delivery.note } : {}),
              }
            : x,
        new Date()
      )
    })
  }
}
