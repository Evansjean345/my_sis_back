import db from '@adonisjs/lucid/services/db'
import type {
  AlertNotificationContact,
  IncidentNotificationContact,
  NotificationContactReader,
  OrganizationAudience,
} from '#application/notification/ports'
import { SYSTEM_ROLE_CODES } from '#domain/identity/code_legacy/roles'
import { eventDefinition } from '#domain/event/event_policy'
import type { EventCode } from '#domain/event/code_legacy/event/event_codes'

/**
 * Relit dossiers et alertes AU MOMENT de l'envoi (le statut a pu changer
 * entre l'écriture de l'outbox et son traitement).
 */
export class LucidNotificationContactReader implements NotificationContactReader {
  constructor(private readonly platformOrganizationCode: string) {}

  async incident(incidentId: string): Promise<IncidentNotificationContact | null> {
    const r = await db
      .from('incidents as i')
      .join('organizations as o', 'o.id', 'i.organization_id')
      .leftJoin('vehicles as v', 'v.id', 'i.vehicle_id')
      .where('i.id', incidentId)
      .select(
        'i.id',
        'i.reference',
        'i.title',
        'i.status',
        'i.resolution',
        'i.occurred_at',
        'i.organization_id',
        'i.reporter_name',
        'i.reporter_contact',
        'o.name as organization_name',
        'o.code as organization_code',
        'o.contact_email',
        'v.registration'
      )
      .first()
    if (!r) return null
    return {
      id: String(r.id),
      reference: String(r.reference),
      title: String(r.title),
      status: String(r.status),
      resolution: r.resolution ?? null,
      occurredAt: new Date(r.occurred_at),
      vehicleRegistration: r.registration ?? null,
      organizationId: String(r.organization_id),
      organizationName: String(r.organization_name),
      organizationContactEmail: r.contact_email ?? null,
      isPlatformOrganization: r.organization_code === this.platformOrganizationCode,
      reporterName: r.reporter_name ?? null,
      reporterContact: r.reporter_contact ?? null,
    }
  }

  async alert(alertId: string): Promise<AlertNotificationContact | null> {
    const r = await db
      .from('alerts as a')
      .join('organizations as o', 'o.id', 'a.organization_id')
      .leftJoin('vehicles as v', 'v.id', 'a.vehicle_id')
      .leftJoin('incidents as i', 'i.id', 'a.incident_id')
      .where('a.id', alertId)
      .select(
        'a.id',
        'a.alert_type',
        'a.title',
        'a.message',
        'a.severity',
        'a.triggered_at',
        'a.organization_id',
        db.raw('ST_Y(a.location::geometry) AS lat'),
        db.raw('ST_X(a.location::geometry) AS lng'),
        'o.name as organization_name',
        'v.registration',
        'i.reference as incident_reference'
      )
      .first()
    if (!r) return null
    // Type hors catalogue : on garde le titre de l'alerte.
    const label =
      (eventDefinition(r.alert_type as EventCode) as { label?: string } | undefined)?.label ??
      String(r.title)
    return {
      id: String(r.id),
      label,
      message: r.message ?? null,
      severity: String(r.severity),
      triggeredAt: new Date(r.triggered_at),
      location:
        r.lat === null || r.lat === undefined ? null : { lat: Number(r.lat), lng: Number(r.lng) },
      vehicleRegistration: r.registration ?? null,
      organizationId: String(r.organization_id),
      organizationName: String(r.organization_name),
      incidentReference: r.incident_reference ?? null,
    }
  }

  async platform(): Promise<{ id: string; contactEmail: string | null } | null> {
    const r = await db
      .from('organizations')
      .where('code', this.platformOrganizationCode)
      .whereNull('deleted_at')
      .select('id', 'contact_email')
      .first()
    return r ? { id: String(r.id), contactEmail: r.contact_email ?? null } : null
  }

  async audience(organizationId: string): Promise<OrganizationAudience> {
    const [org, comptes] = await Promise.all([
      db
        .from('organizations')
        .where('id', organizationId)
        .whereNull('deleted_at')
        .select('contact_email', 'contact_phone')
        .first(),
      db
        .from('users as u')
        .join('roles as r', 'r.id', 'u.role_id')
        .where('u.organization_id', organizationId)
        .whereNull('u.deleted_at')
        .where('u.status', 'active')
        .whereNull('r.organization_id')
        .whereIn('r.code', [SYSTEM_ROLE_CODES.endClient, SYSTEM_ROLE_CODES.distributor])
        .orderBy('u.created_at')
        .select('u.id', 'u.full_name', 'u.email', 'u.phone'),
    ])
    return {
      contactEmail: org?.contact_email ?? null,
      contactPhone: org?.contact_phone ?? null,
      owners: comptes.map(
        (c: { id: string; full_name: string; email: string; phone: string | null }) => ({
          userId: c.id,
          fullName: c.full_name,
          email: c.email,
          phone: c.phone ?? null,
        })
      ),
    }
  }
}
