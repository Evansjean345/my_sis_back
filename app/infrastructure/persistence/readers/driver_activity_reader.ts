import db from '@adonisjs/lucid/services/db'
import {
  EMPTY_DRIVER_ACTIVITY,
  type DriverActivityMetrics,
} from '#domain/fleet/driver_score_policy'

/**
 * =========================================================================
 *  ACTIVITÉ DES CONDUCTEURS — trajets et événements attribués
 * =========================================================================
 *
 * Attribution : un trajet (ou un événement) d'un véhicule appartient au
 * conducteur affecté à ce véhicule à la date de son DÉBUT (ou de l'événement).
 * Les affectations ne se chevauchent pas sur un véhicule (migration 052) :
 * au plus un conducteur par instant. Fenêtre d'une affectation :
 * [début 00:00, lendemain de la fin 00:00[ — dates en heure de la base (UTC,
 * celle d'Abidjan).
 *
 * Mesures :
 *   - arrêts / stationnement : écart entre la fin d'un trajet et le début du
 *     suivant, même conducteur, même véhicule, MÊME JOUR (la nuit au dépôt
 *     n'est pas un arrêt) ;
 *   - temps en zone : d'une entrée au prochain événement de la même zone
 *     (sortie normalement), à défaut jusqu'à la fin de la fenêtre ou
 *     maintenant. Un véhicule déjà dans une zone au début de la période
 *     n'est compté qu'à partir de sa prochaine entrée.
 */

export interface DriverActivityScope {
  /** Organisation du VÉHICULE ; `null` = toutes (exploitant). */
  organizationId: string | null
  driverId?: string
  from: Date
  to: Date
}

export interface DriverTripRow {
  id: string
  vehicleId: string
  registration: string
  startedAt: string
  endedAt: string | null
  startAddress: string | null
  endAddress: string | null
  distanceKm: number
  durationSeconds: number
  maxSpeedKph: number | null
}

export interface DriverEventRow {
  id: string
  eventType: string
  severity: string
  occurredAt: string
  vehicleId: string
  registration: string
  geofenceName: string | null
  /** Adresse lisible du lieu (géocodage inverse), `null` tant qu'elle n'est pas connue. */
  address: string | null
  speedKph: number | null
  thresholdValue: number | null
  actualValue: number | null
}

/** Événements comptés par le score (3-a à 3-f). */
export const DRIVER_EVENT_TYPES = [
  'overspeed',
  'parking_duration',
  'schedule_violation',
  'geofence_entry',
  'geofence_exit',
  'site_entry',
  'site_exit',
] as const

const num = (v: unknown) => Number(v ?? 0)
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const iso = (v: unknown) => new Date(v as string).toISOString()

/** Fenêtres d'affectation dans la période : CTE `a` commune aux requêtes. */
function fenetres(s: DriverActivityScope) {
  const b: Record<string, unknown> = { from: s.from.toISOString(), to: s.to.toISOString() }
  const where = [
    'da.starts_on <= CAST(:to AS timestamptz)::date',
    '(da.ends_on IS NULL OR da.ends_on >= CAST(:from AS timestamptz)::date)',
  ]
  if (s.organizationId) {
    where.push('v.organization_id = :org')
    b.org = s.organizationId
  }
  if (s.driverId) {
    where.push('da.driver_id = :driver')
    b.driver = s.driverId
  }
  const cte = `
    a AS (
      SELECT da.driver_id, da.vehicle_id, v.registration,
             GREATEST(da.starts_on::timestamptz, CAST(:from AS timestamptz)) AS w_from,
             LEAST(COALESCE((da.ends_on + 1)::timestamptz, 'infinity'::timestamptz),
                   CAST(:to AS timestamptz)) AS w_to
        FROM driver_assignments da
        JOIN vehicles v ON v.id = da.vehicle_id
       WHERE ${where.join(' AND ')}
    )`
  return { cte, b }
}

export class LucidDriverActivityReader {
  /** Mesures par conducteur sur la période (conducteurs ayant une affectation dans la période). */
  async metrics(s: DriverActivityScope): Promise<Map<string, DriverActivityMetrics>> {
    const { cte, b } = fenetres(s)
    const r = await db.rawQuery(
      `WITH ${cte},
       t AS (
         SELECT a.driver_id, tr.vehicle_id, tr.started_at,
                COALESCE(tr.ended_at, tr.last_point_at) AS ended_at,
                tr.distance_m,
                COALESCE(tr.duration_s,
                         EXTRACT(EPOCH FROM (tr.last_point_at - tr.started_at))) AS duration_s
           FROM a
           JOIN trips tr ON tr.vehicle_id = a.vehicle_id AND tr.status <> 'orphan'
                        AND tr.started_at >= a.w_from AND tr.started_at < a.w_to
       ),
       ta AS (
         SELECT driver_id, count(*) AS trips, sum(distance_m) AS distance_m, sum(duration_s) AS driving_s
           FROM t GROUP BY driver_id
       ),
       s AS (
         SELECT driver_id, ended_at,
                LEAD(started_at) OVER (PARTITION BY driver_id, vehicle_id ORDER BY started_at) AS suivant
           FROM t
       ),
       st AS (
         SELECT driver_id, count(*) AS stops,
                sum(EXTRACT(EPOCH FROM (suivant - ended_at))) AS parking_s
           FROM s
          WHERE suivant IS NOT NULL AND suivant > ended_at AND suivant::date = ended_at::date
          GROUP BY driver_id
       ),
       e AS (
         SELECT a.driver_id, e.vehicle_id, e.geofence_id, e.event_type, e.occurred_at, a.w_to
           FROM a
           JOIN events e ON e.vehicle_id = a.vehicle_id
                        AND e.occurred_at >= a.w_from AND e.occurred_at < a.w_to
          WHERE e.event_type IN (${DRIVER_EVENT_TYPES.map((t) => `'${t}'`).join(',')})
       ),
       ec AS (
         SELECT driver_id,
                count(*) FILTER (WHERE event_type = 'overspeed')          AS overspeed,
                count(*) FILTER (WHERE event_type = 'parking_duration')   AS parking_prolonged,
                count(*) FILTER (WHERE event_type = 'schedule_violation') AS schedule_violations,
                count(*) FILTER (WHERE event_type = 'geofence_entry')     AS geofence_entries,
                count(*) FILTER (WHERE event_type = 'geofence_exit')      AS geofence_exits,
                count(*) FILTER (WHERE event_type = 'site_entry')         AS site_entries,
                count(*) FILTER (WHERE event_type = 'site_exit')          AS site_exits
           FROM e GROUP BY driver_id
       ),
       z AS (
         SELECT driver_id, event_type, occurred_at, w_to,
                LEAD(occurred_at) OVER (PARTITION BY driver_id, vehicle_id, geofence_id
                                        ORDER BY occurred_at) AS suivant
           FROM e WHERE event_type IN ('geofence_entry', 'geofence_exit') AND geofence_id IS NOT NULL
       ),
       zd AS (
         SELECT driver_id,
                sum(EXTRACT(EPOCH FROM (COALESCE(suivant, LEAST(w_to, now())) - occurred_at))) AS zone_s
           FROM z WHERE event_type = 'geofence_entry'
          GROUP BY driver_id
       ),
       conducteurs AS (SELECT DISTINCT driver_id FROM a)
       SELECT c.driver_id,
              COALESCE(ta.trips, 0) AS trips, COALESCE(ta.distance_m, 0) AS distance_m,
              COALESCE(ta.driving_s, 0) AS driving_s,
              COALESCE(st.stops, 0) AS stops, COALESCE(st.parking_s, 0) AS parking_s,
              COALESCE(ec.overspeed, 0) AS overspeed, COALESCE(ec.parking_prolonged, 0) AS parking_prolonged,
              COALESCE(ec.schedule_violations, 0) AS schedule_violations,
              COALESCE(ec.geofence_entries, 0) AS geofence_entries,
              COALESCE(ec.geofence_exits, 0) AS geofence_exits,
              GREATEST(COALESCE(zd.zone_s, 0), 0) AS zone_s,
              COALESCE(ec.site_entries, 0) AS site_entries, COALESCE(ec.site_exits, 0) AS site_exits
         FROM conducteurs c
         LEFT JOIN ta ON ta.driver_id = c.driver_id
         LEFT JOIN st ON st.driver_id = c.driver_id
         LEFT JOIN ec ON ec.driver_id = c.driver_id
         LEFT JOIN zd ON zd.driver_id = c.driver_id`,
      b
    )
    const out = new Map<string, DriverActivityMetrics>()
    for (const l of (r.rows ?? []) as Record<string, unknown>[]) {
      out.set(String(l.driver_id), {
        ...EMPTY_DRIVER_ACTIVITY,
        trips: num(l.trips),
        distanceMeters: Math.round(num(l.distance_m)),
        drivingSeconds: Math.round(num(l.driving_s)),
        stops: num(l.stops),
        parkingSeconds: Math.round(num(l.parking_s)),
        overspeed: num(l.overspeed),
        parkingProlonged: num(l.parking_prolonged),
        scheduleViolations: num(l.schedule_violations),
        geofenceEntries: num(l.geofence_entries),
        geofenceExits: num(l.geofence_exits),
        geofenceSeconds: Math.round(num(l.zone_s)),
        siteEntries: num(l.site_entries),
        siteExits: num(l.site_exits),
      })
    }
    return out
  }

  /** Trajets d'un conducteur sur la période, les plus récents d'abord. */
  async trips(
    s: DriverActivityScope & { driverId: string },
    limit = 200
  ): Promise<DriverTripRow[]> {
    const { cte, b } = fenetres(s)
    const r = await db.rawQuery(
      `WITH ${cte}
       SELECT tr.id, tr.vehicle_id, a.registration, tr.started_at, tr.ended_at,
              NULLIF(tr.start_address, '') AS start_address, NULLIF(tr.end_address, '') AS end_address,
              tr.distance_m, tr.max_speed_kph,
              COALESCE(tr.duration_s, EXTRACT(EPOCH FROM (tr.last_point_at - tr.started_at))) AS duration_s
         FROM a
         JOIN trips tr ON tr.vehicle_id = a.vehicle_id AND tr.status <> 'orphan'
                      AND tr.started_at >= a.w_from AND tr.started_at < a.w_to
        ORDER BY tr.started_at DESC
        LIMIT :limit`,
      { ...b, limit }
    )
    return ((r.rows ?? []) as Record<string, unknown>[]).map((l) => ({
      id: String(l.id),
      vehicleId: String(l.vehicle_id),
      registration: String(l.registration),
      startedAt: iso(l.started_at),
      endedAt: l.ended_at ? iso(l.ended_at) : null,
      startAddress: (l.start_address as string | null) ?? null,
      endAddress: (l.end_address as string | null) ?? null,
      distanceKm: Math.round(num(l.distance_m) / 100) / 10,
      durationSeconds: Math.round(num(l.duration_s)),
      maxSpeedKph: numOrNull(l.max_speed_kph),
    }))
  }

  /** Événements de conduite d'un conducteur (ceux du score), les plus récents d'abord. */
  async events(
    s: DriverActivityScope & { driverId: string },
    limit = 200
  ): Promise<DriverEventRow[]> {
    const { cte, b } = fenetres(s)
    const r = await db.rawQuery(
      `WITH ${cte}
       SELECT e.id, e.event_type, e.severity, e.occurred_at, e.vehicle_id, a.registration,
              g.name AS geofence_name, NULLIF(e.address, '') AS address,
              e.speed_kph, e.threshold_value, e.actual_value
         FROM a
         JOIN events e ON e.vehicle_id = a.vehicle_id
                      AND e.occurred_at >= a.w_from AND e.occurred_at < a.w_to
         LEFT JOIN geofences g ON g.id = e.geofence_id
        WHERE e.event_type IN (${DRIVER_EVENT_TYPES.map((t) => `'${t}'`).join(',')})
        ORDER BY e.occurred_at DESC
        LIMIT :limit`,
      { ...b, limit }
    )
    return ((r.rows ?? []) as Record<string, unknown>[]).map((l) => ({
      id: String(l.id),
      eventType: String(l.event_type),
      severity: String(l.severity),
      occurredAt: iso(l.occurred_at),
      vehicleId: String(l.vehicle_id),
      registration: String(l.registration),
      geofenceName: (l.geofence_name as string | null) ?? null,
      address: (l.address as string | null) ?? null,
      speedKph: numOrNull(l.speed_kph),
      thresholdValue: numOrNull(l.threshold_value),
      actualValue: numOrNull(l.actual_value),
    }))
  }

  /** Conducteurs vivants du périmètre : ceux de l'organisation et ceux affectés à ses véhicules. */
  async drivers(organizationId: string | null) {
    const b: Record<string, unknown> = {}
    let filtre = ''
    if (organizationId) {
      b.org = organizationId
      filtre = `AND (d.organization_id = :org OR EXISTS (
                  SELECT 1 FROM driver_assignments x JOIN vehicles v ON v.id = x.vehicle_id
                   WHERE x.driver_id = d.id AND v.organization_id = :org))`
    }
    const r = await db.rawQuery(
      `SELECT d.id, d.full_name, d.employee_code, d.photo_url, d.status, d.organization_id
         FROM drivers d
        WHERE d.deleted_at IS NULL ${filtre}
        ORDER BY d.full_name`,
      b
    )
    return ((r.rows ?? []) as Record<string, unknown>[]).map((l) => ({
      id: String(l.id),
      fullName: String(l.full_name),
      employeeCode: (l.employee_code as string | null) ?? null,
      photoUrl: (l.photo_url as string | null) ?? null,
      status: String(l.status),
      organizationId: (l.organization_id as string | null) ?? null,
    }))
  }
}
