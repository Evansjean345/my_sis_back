import db from '@adonisjs/lucid/services/db'
import type { EventReportReader } from '#application/report/ports'
import { EVENT_CATALOGUE } from '#domain/event/code_legacy/event/event_catalogue'
import type { EventFamily } from '#domain/event/code_legacy/event/event_families'
import type { EventSeverity } from '#domain/event/code_legacy/event/event_severities'
import {
  emptyEventReportTotals,
  type EventReportCriteria,
  type EventReportRow,
  type EventReportTotals,
} from '#domain/report/event_report_policy'

/**
 * =========================================================================
 *  RAPPORTS D'ÉVÉNEMENTS — lecture (table `events`, lecture seule)
 * =========================================================================
 *
 * Index utilisés : (organization_id, family, occurred_at), (organization_id,
 * event_type, occurred_at), (vehicle_id, occurred_at).
 */

const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))

/** Famille stockée, ou celle du catalogue pour les événements d'avant la migration 037. */
function familleDe(type: string, stockee: unknown): EventFamily | null {
  if (stockee) return stockee as EventFamily
  return (
    (EVENT_CATALOGUE as Record<string, { family: EventFamily } | undefined>)[type]?.family ?? null
  )
}

/** Types du catalogue d'une famille (événements anciens sans colonne `family`). */
function typesDesFamilles(families: readonly EventFamily[]): string[] {
  return Object.entries(EVENT_CATALOGUE)
    .filter(([, d]) => families.includes(d.family))
    .map(([code]) => code)
}

function filtres(c: EventReportCriteria): { where: string; liaisons: unknown[] } {
  const conditions: string[] = ['e.occurred_at >= ?', 'e.occurred_at <= ?']
  const liaisons: unknown[] = [c.from.toISOString(), c.to.toISOString()]
  if (c.organizationId) {
    conditions.push('e.organization_id = ?')
    liaisons.push(c.organizationId)
  }
  // Événements : un type coché OU une famille entière (vide : tous).
  const parType: string[] = []
  if (c.types.length) {
    parType.push('e.event_type = ANY(?::text[])')
    liaisons.push(c.types)
  }
  if (c.families.length) {
    parType.push(
      '(e.family = ANY(?::text[]) OR (e.family IS NULL AND e.event_type = ANY(?::text[])))'
    )
    liaisons.push(c.families, typesDesFamilles(c.families))
  }
  if (parType.length) conditions.push(`(${parType.join(' OR ')})`)
  if (c.severities.length) {
    conditions.push('e.severity = ANY(?::text[])')
    liaisons.push(c.severities)
  }
  if (c.vehicleIds.length) {
    conditions.push('e.vehicle_id = ANY(?::uuid[])')
    liaisons.push(c.vehicleIds)
  }
  return { where: `WHERE ${conditions.join(' AND ')}`, liaisons }
}

export class LucidEventReportReader implements EventReportReader {
  async totals(criteria: EventReportCriteria): Promise<EventReportTotals> {
    const { where, liaisons } = filtres(criteria)
    const r = await db.rawQuery(
      `SELECT e.event_type, e.family, e.severity, count(*)::int AS n
         FROM events e ${where}
        GROUP BY e.event_type, e.family, e.severity`,
      liaisons as any[]
    )
    const totals = emptyEventReportTotals()
    for (const l of r.rows) {
      const n = Number(l.n)
      totals.total += n
      const famille = familleDe(l.event_type, l.family)
      if (famille) totals.byFamily[famille] += n
      if (l.severity in totals.bySeverity) totals.bySeverity[l.severity as EventSeverity] += n
    }
    return totals
  }

  async rows(criteria: EventReportCriteria, limit: number): Promise<EventReportRow[]> {
    const { where, liaisons } = filtres(criteria)
    const r = await db.rawQuery(
      `SELECT e.event_type, e.family, e.severity, e.occurred_at, e.received_at,
              e.speed_kph, e.threshold_value, e.actual_value,
              e.payload ->> 'detail' AS detail, NULLIF(e.address, '') AS address,
              o.name AS organization_name, v.registration,
              ST_Y(e.location::geometry) AS lat, ST_X(e.location::geometry) AS lng
         FROM events e
         LEFT JOIN organizations o ON o.id = e.organization_id
         LEFT JOIN vehicles v      ON v.id = e.vehicle_id
         ${where}
        ORDER BY e.occurred_at DESC, e.created_at DESC
        LIMIT ?`,
      [...liaisons, limit] as any[]
    )
    return r.rows.map((l: any): EventReportRow => ({
      occurredAt: new Date(l.occurred_at).toISOString(),
      receivedAt: new Date(l.received_at).toISOString(),
      organizationName: l.organization_name ?? null,
      registration: l.registration ?? null,
      family: familleDe(l.event_type, l.family),
      type: l.event_type,
      severity: l.severity,
      detail: typeof l.detail === 'string' && l.detail.trim() ? l.detail : null,
      address: typeof l.address === 'string' && l.address.trim() ? l.address : null,
      latitude: numOrNull(l.lat),
      longitude: numOrNull(l.lng),
      speedKph: numOrNull(l.speed_kph),
      thresholdValue: numOrNull(l.threshold_value),
      actualValue: numOrNull(l.actual_value),
    }))
  }

  async vehiclesInScope(
    organizationId: string | null,
    vehicleIds: readonly string[]
  ): Promise<Array<{ id: string; registration: string }>> {
    if (vehicleIds.length === 0) return []
    const q = db
      .from('vehicles')
      .select('id', 'registration')
      .whereIn('id', [...vehicleIds])
      .whereNull('deleted_at')
    if (organizationId) q.where('organization_id', organizationId)
    const lignes = await q
    return lignes.map((l: any) => ({ id: l.id, registration: l.registration }))
  }

  async organizationName(organizationId: string): Promise<string | null> {
    const l = await db.from('organizations').select('name').where('id', organizationId).first()
    return l?.name ?? null
  }
}
