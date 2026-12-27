import { RULE_EXECUTION_REFERENCE_SQL } from '#domain/policy/rule_execution_reference'
import db from '@adonisjs/lucid/services/db'
import type {
  RuleAudience,
  RuleNotificationContext,
  RuleNotificationReader,
} from '#application/policy/ports'
import type {
  RuleActionResult,
  RuleExecutionContext,
} from '#domain/policy/code_legacy/rule/rule_execution'
import {
  scheduleSummary,
  zoneParameter,
  type SelectedProfile,
} from '#domain/notification/rule_alert_message'
import { updateExecutionAction } from '#infrastructure/persistence/repositories/rule_execution_repository'

/**
 * Notifications des règles : exécution et destinataires RELUS au moment de
 * l'envoi (traitement de l'outbox `rule.triggered`).
 *
 * L'exécution est enrichie pour l'alerte de conduite :
 *   - référence `AL-AAAA-NNNN` (migration 054 ; repli calculé pour les
 *     exécutions antérieures) ;
 *   - profils concernés — politique de vitesse (nom + limite), zone ou site
 *     (nom + rayon d'un cercle), calendrier (nom + créneaux) ;
 *   - conducteur affecté au véhicule le jour de l'événement ;
 *   - lieu : adresse géocodée de l'événement, sinon dernière position connue.
 */

/** Distance (m) au-delà de laquelle l'adresse de la dernière position n'est plus celle du lieu. */
const ADRESSE_PROCHE_M = 300

type Point = { lat: number; lng: number }
export class LucidRuleNotificationReader implements RuleNotificationReader {
  async execution(executionId: string): Promise<RuleNotificationContext | null> {
    const r = await db
      .from('policy_executions as e')
      .join('policies as p', 'p.id', 'e.policy_id')
      .join('organizations as o', 'o.id', 'p.organization_id')
      .leftJoin('vehicles as v', 'v.id', 'e.vehicle_id')
      .leftJoin('events as ev', 'ev.id', 'e.event_id')
      .where('e.id', executionId)
      .select(
        'e.id',
        'e.actions_result',
        'e.context',
        'e.vehicle_id',
        'e.trigger_type',
        'e.started_at',
        db.raw(`${RULE_EXECUTION_REFERENCE_SQL} AS reference`),
        'p.usage_schedule_id',
        'ev.geofence_id as event_geofence_id',
        db.raw(`ev.payload ->> 'scheduleId' AS event_schedule_id`),
        db.raw(`NULLIF(ev.address, '') AS event_address`),
        db.raw('ST_Y(ev.location::geometry) AS event_lat'),
        db.raw('ST_X(ev.location::geometry) AS event_lng'),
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
    const context = (r.context ?? {}) as RuleExecutionContext
    const trigger = String(r.trigger_type ?? r.policy_trigger)
    const occurredAt = context.occurredAt ?? new Date(r.started_at).toISOString()

    const pointEvenement: Point | null =
      r.event_lat !== null && r.event_lat !== undefined
        ? { lat: Number(r.event_lat), lng: Number(r.event_lng) }
        : (context.location ?? null)
    const [profiles, driverName, lieu] = await Promise.all([
      this.profils(trigger, context, {
        geofenceId: r.event_geofence_id ?? null,
        scheduleId: r.event_schedule_id ?? r.usage_schedule_id ?? null,
      }),
      r.vehicle_id ? this.conducteur(String(r.vehicle_id), occurredAt) : Promise.resolve(null),
      this.lieu(r.vehicle_id ?? null, occurredAt, r.event_address ?? null, pointEvenement),
    ])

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
      reference: String(r.reference),
      profiles,
      driverName,
      address: lieu.address,
      location: lieu.location,
    }
  }

  /** Profil(s) de la fonctionnalité concernée par l'événement. */
  private async profils(
    trigger: string,
    context: RuleExecutionContext,
    ids: { geofenceId: string | null; scheduleId: string | null }
  ): Promise<SelectedProfile[]> {
    if (trigger === 'overspeed' && context.speedPolicyId) {
      const p = await db
        .from('speed_policies')
        .where('id', context.speedPolicyId)
        .select('name', 'limit_kph')
        .first()
      const limite = context.limitKph ?? (p ? Number(p.limit_kph) : null)
      if (p || limite !== null) {
        return [
          {
            kind: 'vitesse',
            name: p ? String(p.name) : 'Limite de vitesse',
            parameter: limite !== null ? `${limite} km/h` : null,
          },
        ]
      }
      return []
    }

    if (['geofence_exit', 'geofence_entry', 'site_exit', 'site_entry'].includes(trigger)) {
      if (!ids.geofenceId) return []
      const z = await db
        .from('geofences')
        .where('id', ids.geofenceId)
        .select('name', 'shape_type', 'radius_m')
        .first()
      if (!z) return []
      return [
        {
          kind: 'zone',
          name: String(z.name),
          parameter: zoneParameter({
            shapeType: String(z.shape_type),
            radiusM: z.radius_m === null ? null : Number(z.radius_m),
          }),
        },
      ]
    }

    if (trigger === 'schedule_violation' && ids.scheduleId) {
      const [calendrier, creneaux] = await Promise.all([
        db.from('usage_schedules').where('id', ids.scheduleId).select('name').first(),
        db
          .from('schedule_windows')
          .where('usage_schedule_id', ids.scheduleId)
          .select('day_of_week', 'start_time', 'end_time'),
      ])
      if (!calendrier) return []
      return [
        {
          kind: 'horaire',
          name: String(calendrier.name),
          parameter: scheduleSummary(
            creneaux.map((w: any) => ({
              dayOfWeek: Number(w.day_of_week),
              start: String(w.start_time),
              end: String(w.end_time),
            }))
          ),
        },
      ]
    }
    return []
  }

  /**
   * Conducteur du véhicule le jour de l'événement (heure d'Abidjan) : une
   * affectation temporaire prime sur l'affectation principale ; repli sur le
   * rattachement direct `drivers.vehicle_id`.
   */
  private async conducteur(vehicleId: string, occurredAt: string): Promise<string | null> {
    const jour = db.raw(`(?::timestamptz AT TIME ZONE 'Africa/Abidjan')::date`, [occurredAt])
    const affecte = await db
      .from('driver_assignments as a')
      .join('drivers as d', 'd.id', 'a.driver_id')
      .where('a.vehicle_id', vehicleId)
      .whereNull('d.deleted_at')
      .where('a.starts_on', '<=', jour)
      .where((q) => q.whereNull('a.ends_on').orWhere('a.ends_on', '>=', jour))
      .orderByRaw(`CASE a.kind WHEN 'temporary' THEN 0 ELSE 1 END`)
      .orderBy('a.starts_on', 'desc')
      .select('d.full_name')
      .first()
    if (affecte?.full_name) return String(affecte.full_name)

    const direct = await db
      .from('drivers')
      .where('vehicle_id', vehicleId)
      .whereNull('deleted_at')
      .orderBy('updated_at', 'desc')
      .select('full_name')
      .first()
    return direct?.full_name ? String(direct.full_name) : null
  }

  /**
   * Lieu de l'alerte. Le point vient de l'événement ; à défaut (vitesse,
   * stationnement), de la position enregistrée au moment des faits. L'adresse
   * est géocodée en arrière-plan et peut manquer à l'envoi : on reprend alors
   * celle de la dernière position du véhicule, si elle a été géocodée près du
   * point.
   */
  private async lieu(
    vehicleId: string | null,
    occurredAt: string,
    address: string | null,
    location: Point | null
  ): Promise<{ address: string | null; location: Point | null }> {
    if ((address && location) || !vehicleId) return { address, location }

    let point = location
    if (!point) {
      const position = await db
        .from('positions')
        .where('vehicle_id', vehicleId)
        .where('recorded_at', '<=', occurredAt)
        .where('recorded_at', '>=', db.raw(`?::timestamptz - interval '10 minutes'`, [occurredAt]))
        .orderBy('recorded_at', 'desc')
        .select(
          db.raw('ST_Y(location::geometry) AS lat'),
          db.raw('ST_X(location::geometry) AS lng')
        )
        .first()
      if (position) point = { lat: Number(position.lat), lng: Number(position.lng) }
    }
    if (!point || address) return { address, location: point }

    const derniere = await db
      .from('vehicle_last_positions')
      .where('vehicle_id', vehicleId)
      .whereNotNull('address_location')
      .select(
        db.raw(`NULLIF(address, '') AS address`),
        db.raw(
          'ST_Distance(address_location, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography) AS ecart_m',
          [point.lng, point.lat]
        )
      )
      .first()
    const proche =
      derniere?.address && derniere.ecart_m !== null && Number(derniere.ecart_m) <= ADRESSE_PROCHE_M
    return { address: proche ? String(derniere.address) : null, location: point }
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
