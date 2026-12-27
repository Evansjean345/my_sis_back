import db from '@adonisjs/lucid/services/db'
import type {
  SubscriptionDeadline,
  SubscriptionDeadlineRepository,
} from '#application/billing/ports'
import { SUBSCRIPTION_WATCHED_STATUSES } from '#domain/billing/code_legacy/subscription_lifecycle_rules'
import { SYSTEM_ROLE_CODES } from '#domain/identity/code_legacy/roles'
import type { EmailRecipient } from '#domain/notification/code_legacy/email/email_rules'

/**
 * Échéances des souscriptions (migration 040) — lectures et fin conditionnelle.
 * Index `idx_subscriptions_end_date` (souscriptions en cours, par date de fin).
 */
export class LucidSubscriptionDeadlineRepository implements SubscriptionDeadlineRepository {
  async dueWithin(today: string, horizonDays: number): Promise<SubscriptionDeadline[]> {
    const lignes: {
      id: string
      reference: string
      status: string
      end_date: string
      organization_id: string
      organization_name: string
      contact_email: string | null
      distributor_id: string | null
      offer_name: string
      group_name: string | null
    }[] = await db
      .from('subscriptions as s')
      .join('organizations as o', 'o.id', 's.organization_id')
      .join('offers as f', 'f.id', 's.offer_id')
      .leftJoin('vehicle_groups as g', 'g.id', 's.vehicle_group_id')
      .whereNull('s.deleted_at')
      .whereIn('s.status', [...SUBSCRIPTION_WATCHED_STATUSES])
      .whereNotNull('s.end_date')
      .whereRaw('s.end_date <= CAST(? AS date) + CAST(? AS integer)', [today, horizonDays])
      .orderBy('s.end_date')
      .select(
        's.id',
        's.reference',
        's.status',
        db.raw(`to_char(s.end_date, 'YYYY-MM-DD') as end_date`),
        's.organization_id',
        'o.name as organization_name',
        'o.contact_email',
        'o.distributor_id',
        'f.name as offer_name',
        'g.name as group_name'
      )
    return lignes.map((l) => ({
      id: l.id,
      reference: l.reference,
      status: l.status,
      endDate: l.end_date,
      organizationId: l.organization_id,
      organizationName: l.organization_name,
      organizationContactEmail: l.contact_email,
      distributorId: l.distributor_id,
      offerName: l.offer_name,
      vehicleGroupName: l.group_name,
    }))
  }

  async expire(subscriptionId: string, today: string): Promise<boolean> {
    const touchees = await db
      .from('subscriptions')
      .where('id', subscriptionId)
      .whereNull('deleted_at')
      .whereIn('status', [...SUBSCRIPTION_WATCHED_STATUSES])
      .whereRaw('end_date < CAST(? AS date)', [today])
      .update({ status: 'terminated', ended_reason: 'expired', updated_at: db.raw('now()') })
    return Number(Array.isArray(touchees) ? touchees[0] : touchees) > 0
  }

  async owners(organizationId: string): Promise<(EmailRecipient & { userId: string })[]> {
    const lignes: { id: string; email: string; full_name: string }[] = await db
      .from('users as u')
      .join('roles as r', 'r.id', 'u.role_id')
      .where('u.organization_id', organizationId)
      .whereNull('u.deleted_at')
      .where('u.status', 'active')
      .whereNull('r.organization_id')
      .whereIn('r.code', [SYSTEM_ROLE_CODES.endClient, SYSTEM_ROLE_CODES.distributor])
      .orderBy('u.created_at')
      .select('u.id', 'u.email', 'u.full_name')
    return lignes.map((l) => ({ userId: l.id, email: l.email, name: l.full_name }))
  }

  async members(organizationId: string): Promise<(EmailRecipient & { userId: string })[]> {
    const lignes: { id: string; email: string; full_name: string }[] = await db
      .from('users')
      .where('organization_id', organizationId)
      .whereNull('deleted_at')
      .where('status', 'active')
      .orderBy('created_at')
      .select('id', 'email', 'full_name')
    return lignes.map((l) => ({ userId: l.id, email: l.email, name: l.full_name }))
  }

  async contact(organizationId: string): Promise<{ name: string; email: string | null } | null> {
    const l = await db
      .from('organizations')
      .where('id', organizationId)
      .whereNull('deleted_at')
      .select('name', 'contact_email')
      .first()
    return l ? { name: l.name, email: l.contact_email } : null
  }
}
