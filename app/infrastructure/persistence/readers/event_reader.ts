import db from '@adonisjs/lucid/services/db'
import type { EventReader } from '#application/event/ports'
import {
  ALERT_STATUSES,
  type AlertStatus,
} from '#domain/event/code_legacy/event/event_alert_statuses'
import { EVENT_CATALOGUE } from '#domain/event/code_legacy/event/event_catalogue'
import type { EventCode } from '#domain/event/code_legacy/event/event_codes'
import { EVENT_FAMILIES, type EventFamily } from '#domain/event/code_legacy/event/event_families'
import type {
  AlertListPage,
  AlertListQuery,
  AlertStatusChange,
  AlertView,
  EventListPage,
  EventListQuery,
  EventView,
} from '#domain/event/code_legacy/event/event_types'
import { isEventCode } from '#domain/event/event_policy'

/**
 * =========================================================================
 *  ÉVÉNEMENTS — lecture (journal des événements, alertes)
 * =========================================================================
 *
 * `organizationId = null` : toutes les organisations (exploitant).
 */

const iso = (v: unknown): string => new Date(v as string).toISOString()
const isoOrNull = (v: unknown): string | null => (v ? iso(v) : null)
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))
const json = (v: unknown): Record<string, unknown> =>
  (typeof v === 'string' ? JSON.parse(v) : (v ?? {})) as Record<string, unknown>
const labelOf = (type: string): string => (isEventCode(type) ? EVENT_CATALOGUE[type].label : type)
const familyOf = (type: string, stored: unknown): EventFamily | null =>
  (stored as EventFamily | null) ?? (isEventCode(type) ? EVENT_CATALOGUE[type].family : null)

const EVENT_COLUMNS = `
  e.id, e.organization_id, e.event_type, e.family, e.severity, e.vehicle_id, v.registration,
  e.device_id, e.geofence_id, e.occurred_at, e.received_at, e.speed_kph, e.threshold_value,
  e.actual_value, e.subject_key, e.payload, NULLIF(e.address, '') AS address,
  ST_Y(e.location::geometry) AS lat, ST_X(e.location::geometry) AS lng`

const ALERT_COLUMNS = `
  a.id, a.organization_id, o.name AS organization_name, a.alert_type, a.family, a.severity,
  a.status, a.title, a.message, a.vehicle_id, v.registration, a.event_id, a.incident_id,
  i.reference AS incident_reference, a.subject_key, a.occurrences, a.triggered_at,
  a.last_occurred_at, a.acknowledged_at, a.resolved_at, a.resolution_note, a.context,
  ST_Y(a.location::geometry) AS lat, ST_X(a.location::geometry) AS lng`

const ALERT_JOINS = `
  FROM alerts a
  LEFT JOIN organizations o ON o.id = a.organization_id
  LEFT JOIN vehicles v      ON v.id = a.vehicle_id
  LEFT JOIN incidents i     ON i.id = a.incident_id`

/** Adresse du lieu (géocodage Nominatim, migration 053) : `null` tant qu'elle n'est pas calculée. */
function eventView(r: any): EventView & { address: string | null } {
  return {
    address: r.address ?? null,
    id: r.id,
    organizationId: r.organization_id,
    type: r.event_type as EventCode,
    family: familyOf(r.event_type, r.family) ?? 'system',
    label: labelOf(r.event_type),
    severity: r.severity,
    vehicle: r.vehicle_id ? { id: r.vehicle_id, registration: r.registration ?? '' } : null,
    deviceId: r.device_id ?? null,
    geofenceId: r.geofence_id ?? null,
    occurredAt: iso(r.occurred_at),
    receivedAt: iso(r.received_at),
    location:
      r.lat === null || r.lat === undefined ? null : { lat: Number(r.lat), lng: Number(r.lng) },
    speedKph: numOrNull(r.speed_kph),
    thresholdValue: numOrNull(r.threshold_value),
    actualValue: numOrNull(r.actual_value),
    subjectKey: r.subject_key ?? null,
    payload: json(r.payload),
  }
}

function alertView(r: any): AlertView {
  return {
    id: r.id,
    organizationId: r.organization_id,
    organization: r.organization_name ? { id: r.organization_id, name: r.organization_name } : null,
    type: r.alert_type as EventCode,
    family: familyOf(r.alert_type, r.family),
    label: labelOf(r.alert_type),
    severity: r.severity,
    status: r.status,
    title: r.title,
    message: r.message ?? null,
    vehicle: r.vehicle_id ? { id: r.vehicle_id, registration: r.registration ?? '' } : null,
    eventId: r.event_id ?? null,
    incident: r.incident_id ? { id: r.incident_id, reference: r.incident_reference ?? '' } : null,
    subjectKey: r.subject_key ?? null,
    occurrences: Number(r.occurrences),
    triggeredAt: iso(r.triggered_at),
    lastOccurredAt: isoOrNull(r.last_occurred_at),
    acknowledgedAt: isoOrNull(r.acknowledged_at),
    resolvedAt: isoOrNull(r.resolved_at),
    resolutionNote: r.resolution_note ?? null,
    location:
      r.lat === null || r.lat === undefined ? null : { lat: Number(r.lat), lng: Number(r.lng) },
    context: json(r.context),
  }
}

export class LucidEventReader implements EventReader {
  async listEvents(q: EventListQuery): Promise<EventListPage> {
    const conditions: string[] = []
    const liaisons: unknown[] = []
    const ajouter = (sql: string, ...v: unknown[]) => {
      conditions.push(sql)
      liaisons.push(...v)
    }
    if (q.organizationId) ajouter('e.organization_id = ?', q.organizationId)
    if (q.type) ajouter('e.event_type = ?', q.type)
    if (q.severity) ajouter('e.severity = ?', q.severity)
    if (q.vehicleId) ajouter('e.vehicle_id = ?', q.vehicleId)
    if (q.incidentId) {
      // Événement déclencheur d'une alerte du dossier, ou répétition absorbée par
      // elle (même type, même sujet, pendant que l'alerte était ouverte).
      ajouter(
        `EXISTS (
          SELECT 1 FROM alerts a
           WHERE a.incident_id = ?
             AND (a.event_id = e.id
               OR (a.subject_key IS NOT NULL
                   AND a.subject_key = e.subject_key
                   AND a.alert_type = e.event_type
                   AND a.organization_id = e.organization_id
                   AND e.occurred_at BETWEEN a.triggered_at
                       AND COALESCE(a.resolved_at, a.last_occurred_at, a.triggered_at)))
        )`,
        q.incidentId
      )
    }
    if (q.from) ajouter('e.occurred_at >= ?', q.from.toISOString())
    if (q.to) ajouter('e.occurred_at <= ?', q.to.toISOString())
    // Compteurs par famille : sans le filtre de famille.
    const sansFamille = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    const liaisonsSansFamille = [...liaisons]
    if (q.family) ajouter('e.family = ?', q.family)
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''

    const [lignes, total, parFamille] = await Promise.all([
      db.rawQuery(
        `SELECT ${EVENT_COLUMNS}
           FROM events e LEFT JOIN vehicles v ON v.id = e.vehicle_id
           ${where}
          ORDER BY e.occurred_at DESC, e.created_at DESC
          LIMIT ? OFFSET ?`,
        [...liaisons, q.perPage, (q.page - 1) * q.perPage] as any[]
      ),
      db.rawQuery(`SELECT count(*)::int AS n FROM events e ${where}`, liaisons as any[]),
      db.rawQuery(
        `SELECT e.family, count(*)::int AS n FROM events e ${sansFamille} GROUP BY e.family`,
        liaisonsSansFamille as any[]
      ),
    ])
    const counts = Object.fromEntries(EVENT_FAMILIES.map((f) => [f, 0])) as Record<
      EventFamily,
      number
    >
    for (const l of parFamille.rows) if (l.family in counts) counts[l.family as EventFamily] = l.n
    return {
      data: lignes.rows.map(eventView),
      meta: { total: total.rows[0].n, page: q.page, perPage: q.perPage, counts },
    }
  }

  async listAlerts(q: AlertListQuery): Promise<AlertListPage> {
    const conditions: string[] = []
    const liaisons: unknown[] = []
    const ajouter = (sql: string, ...v: unknown[]) => {
      conditions.push(sql)
      liaisons.push(...v)
    }
    if (q.organizationId) ajouter('a.organization_id = ?', q.organizationId)
    if (q.severity) ajouter('a.severity = ?', q.severity)
    if (q.family) ajouter('a.family = ?', q.family)
    if (q.type) ajouter('a.alert_type = ?', q.type)
    if (q.vehicleId) ajouter('a.vehicle_id = ?', q.vehicleId)
    if (q.incidentId) ajouter('a.incident_id = ?', q.incidentId)
    // Compteurs par statut : sans le filtre de statut.
    const sansStatut = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    const liaisonsSansStatut = [...liaisons]
    if (q.status) ajouter('a.status = ?', q.status)
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''

    const [lignes, total, parStatut] = await Promise.all([
      db.rawQuery(
        `SELECT ${ALERT_COLUMNS} ${ALERT_JOINS} ${where}
          ORDER BY COALESCE(a.last_occurred_at, a.triggered_at) DESC
          LIMIT ? OFFSET ?`,
        [...liaisons, q.perPage, (q.page - 1) * q.perPage] as any[]
      ),
      db.rawQuery(`SELECT count(*)::int AS n FROM alerts a ${where}`, liaisons as any[]),
      db.rawQuery(
        `SELECT a.status, count(*)::int AS n FROM alerts a ${sansStatut} GROUP BY a.status`,
        liaisonsSansStatut as any[]
      ),
    ])
    const counts = Object.fromEntries(ALERT_STATUSES.map((s) => [s, 0])) as Record<
      AlertStatus,
      number
    >
    for (const l of parStatut.rows) if (l.status in counts) counts[l.status as AlertStatus] = l.n
    return {
      data: lignes.rows.map(alertView),
      meta: { total: total.rows[0].n, page: q.page, perPage: q.perPage, counts },
    }
  }

  async findAlert(alertId: string): Promise<AlertView | null> {
    const r = await db.rawQuery(`SELECT ${ALERT_COLUMNS} ${ALERT_JOINS} WHERE a.id = ?`, [alertId])
    return r.rows[0] ? alertView(r.rows[0]) : null
  }

  async changeAlertStatus(alertId: string, c: AlertStatusChange): Promise<AlertView> {
    const at = c.at.toISOString()
    const champs: Record<string, unknown> = {
      status: c.status,
      // Toute avancée vaut prise en compte (CHECK `ck_alerts_ack`).
      acknowledged_at: db.raw('COALESCE(acknowledged_at, ?)', [at]),
      acknowledged_by: db.raw('COALESCE(acknowledged_by, ?)', [c.actorId]),
    }
    if (c.status === 'resolved') {
      Object.assign(champs, { resolved_at: at, resolved_by: c.actorId })
    }
    if (c.note) champs.resolution_note = c.note
    await db.from('alerts').where('id', alertId).update(champs)
    return (await this.findAlert(alertId))!
  }
}
