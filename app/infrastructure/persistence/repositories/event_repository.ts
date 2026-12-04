import db from '@adonisjs/lucid/services/db'
import { writeOutbox } from '#infrastructure/persistence/outbox_writer'
import { NOTIFICATION_TOPICS } from '#domain/notification/code_legacy/email/email_rules'
import type {
  CommandContextReader,
  EventStore,
  GeofenceLocator,
  TrackerEventStateStore,
  WatchdogReader,
} from '#application/event/ports'
import type {
  EventOutcome,
  EventPlan,
  EventRecovery,
  GeofenceHit,
  LatLng,
  TrackerContext,
  TrackerEventState,
} from '#domain/event/code_legacy/event/event_types'
import { incidentTimelineNote, subjectKey } from '#domain/event/event_policy'
import { initialTrackerState } from '#domain/event/tracker_event_policy'
import { incidentReference } from '#domain/incident/incident_policy'

/**
 * =========================================================================
 *  ÉVÉNEMENTS — persistance de la chaîne événement → alerte → incident
 * =========================================================================
 *
 * Tables de la migration 007, complétées par la migration 037.
 */

const point = (p: LatLng | null) =>
  p ? db.raw('ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography', [p.lng, p.lat]) : null

const idOf = (ligne: unknown): string =>
  String(typeof ligne === 'object' && ligne !== null ? (ligne as { id: string }).id : ligne)

export class LucidEventStore implements EventStore {
  async persist(plan: EventPlan): Promise<EventOutcome> {
    const e = plan.event
    return db.transaction(async (trx) => {
      // ① Événement, une seule fois par clé (rejeu, worker relancé…).
      const inseres = await trx.rawQuery(
        `INSERT INTO events (organization_id, vehicle_id, device_id, geofence_id, event_type, family,
           severity, occurred_at, location, speed_kph, threshold_value, actual_value, subject_key,
           dedup_key, payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?,
           CASE WHEN ?::float8 IS NULL THEN NULL
                ELSE ST_SetSRID(ST_MakePoint(?::float8, ?::float8), 4326)::geography END,
           ?, ?, ?, ?, ?, ?::jsonb)
         ON CONFLICT (dedup_key) DO NOTHING
         RETURNING id`,
        [
          e.organizationId,
          e.vehicleId,
          e.deviceId,
          e.geofenceId,
          e.code,
          plan.family,
          plan.severity,
          e.occurredAt.toISOString(),
          e.location?.lng ?? null,
          e.location?.lng ?? null,
          e.location?.lat ?? null,
          e.speedKph,
          e.thresholdValue,
          e.actualValue,
          plan.alert?.subjectKey ?? subjectKey(e.subject),
          e.dedupKey,
          JSON.stringify({ ...e.payload, detail: e.detail, subject: e.subject }),
        ] as any[]
      )
      const eventId: string | null = inseres.rows[0]?.id ?? null
      const vide: EventOutcome = {
        eventId,
        alertId: null,
        alertCreated: false,
        incidentId: null,
        incidentCreated: false,
      }
      if (!eventId || !plan.alert) return vide

      // Un seul traitement à la fois par (organisation, type, sujet) : deux
      // workers ne créent pas deux alertes ouvertes pour le même problème.
      const cle = `${plan.alert.organizationId}|${plan.alert.type}|${plan.alert.subjectKey}`
      await trx.rawQuery('SELECT pg_advisory_xact_lock(hashtext(?))', [cle])

      // ② Alerte : l'alerte ouverte absorbe la répétition, sinon une nouvelle.
      const a = plan.alert
      const ouverte = await trx
        .from('alerts')
        .where('organization_id', a.organizationId)
        .where('alert_type', a.type)
        .where('subject_key', a.subjectKey)
        .whereIn('status', ['new', 'acknowledged'])
        .orderBy('triggered_at', 'desc')
        .select('id', 'incident_id')
        .first()

      let alertId: string
      let alertCreated = false
      let alerteIncident: string | null = null
      if (ouverte) {
        alertId = ouverte.id
        alerteIncident = ouverte.incident_id
        await trx
          .from('alerts')
          .where('id', alertId)
          .update({
            occurrences: db.raw('occurrences + 1'),
            last_occurred_at: e.occurredAt.toISOString(),
            event_id: eventId,
          })
      } else {
        const [ligne] = await trx
          .table('alerts')
          .insert({
            organization_id: a.organizationId,
            event_id: eventId,
            vehicle_id: a.vehicleId,
            alert_type: a.type,
            family: a.family,
            subject_key: a.subjectKey,
            severity: a.severity,
            status: 'new',
            title: a.title.slice(0, 200),
            message: a.message,
            location: point(a.location),
            triggered_at: a.triggeredAt.toISOString(),
            last_occurred_at: a.triggeredAt.toISOString(),
            context: JSON.stringify(a.context),
          })
          .returning('id')
        alertId = idOf(ligne)
        alertCreated = true
        // Notification (alerte critique → équipe SISBM), après le COMMIT.
        await writeOutbox(trx, NOTIFICATION_TOPICS.alertRaised, alertId, {
          alertId,
          organizationId: a.organizationId,
          severity: a.severity,
          type: a.type,
        })
      }
      if (!plan.incident) return { ...vide, alertId, alertCreated }

      // ③ Incident : l'incident ouvert du même problème, sinon un nouveau.
      const p = plan.incident
      const dossier = await trx
        .from('incidents')
        .where('organization_id', p.organizationId)
        .where('event_type', p.eventType)
        .where('subject_key', p.subjectKey)
        .whereIn('status', ['open', 'in_progress'])
        .orderBy('opened_at', 'desc')
        .select('id')
        .first()

      let incidentId: string
      let incidentCreated = false
      if (dossier) {
        incidentId = dossier.id
      } else {
        const seq = await trx.rawQuery(`SELECT nextval('incidents_reference_seq') AS n`)
        const [ligne] = await trx
          .table('incidents')
          .insert({
            organization_id: p.organizationId,
            reference: incidentReference(p.occurredAt.getUTCFullYear(), Number(seq.rows[0].n)),
            vehicle_id: p.vehicleId,
            category: p.category,
            severity: p.severity,
            status: 'open',
            title: p.title,
            description: p.description,
            location: point(e.location),
            occurred_at: p.occurredAt.toISOString(),
            opened_by: null,
            event_type: p.eventType,
            subject_key: p.subjectKey,
          })
          .returning('id')
        incidentId = idOf(ligne)
        incidentCreated = true
        // Notification (dossier ouvert → client), après le COMMIT.
        await writeOutbox(trx, NOTIFICATION_TOPICS.incidentOpened, incidentId, {
          incidentId,
          organizationId: p.organizationId,
          source: 'alert_center',
        })
      }

      if (alerteIncident !== incidentId) {
        await trx.rawQuery(
          `INSERT INTO incident_alerts (incident_id, alert_id) VALUES (?, ?)
           ON CONFLICT DO NOTHING`,
          [incidentId, alertId]
        )
        await trx.from('alerts').where('id', alertId).update({ incident_id: incidentId })
      }
      await trx.table('incident_timeline').insert({
        incident_id: incidentId,
        author_id: null,
        kind: 'system',
        content: incidentTimelineNote(e, incidentCreated),
        metadata: JSON.stringify({ eventId, alertId, eventType: e.code }),
      })

      return { eventId, alertId, alertCreated, incidentId, incidentCreated }
    })
  }

  async resolveAlerts(recoveries: readonly EventRecovery[], note: string, at: Date) {
    let total = 0
    for (const r of recoveries) {
      const n = await db
        .from('alerts')
        .where('organization_id', r.organizationId)
        .where('alert_type', r.code)
        .where('subject_key', subjectKey(r.subject))
        .whereIn('status', ['new', 'acknowledged'])
        .update({
          status: 'resolved',
          acknowledged_at: db.raw('COALESCE(acknowledged_at, ?)', [at.toISOString()]),
          resolved_at: at.toISOString(),
          resolution_note: note,
        })
      total += Array.isArray(n) ? n.length : Number(n)
    }
    return total
  }
}

/** Mémoire des détecteurs (`device_event_states`). */
export class LucidTrackerEventStateStore implements TrackerEventStateStore {
  async load(deviceId: string): Promise<TrackerEventState | null> {
    const l = await db.from('device_event_states').where('device_id', deviceId).first()
    if (!l) return null
    const brut = typeof l.state === 'string' ? JSON.parse(l.state) : l.state
    // Champs ajoutés plus tard : valeurs initiales pour une mémoire ancienne.
    return { ...initialTrackerState(), ...brut }
  }

  async save(ctx: TrackerContext, state: TrackerEventState): Promise<void> {
    await db.rawQuery(
      `INSERT INTO device_event_states (device_id, organization_id, vehicle_id, state, updated_at)
       VALUES (?, ?, ?, ?::jsonb, now())
       ON CONFLICT (device_id) DO UPDATE
         SET organization_id = EXCLUDED.organization_id, vehicle_id = EXCLUDED.vehicle_id,
             state = EXCLUDED.state, updated_at = now()`,
      [ctx.deviceId, ctx.organizationId, ctx.vehicleId, JSON.stringify(state)]
    )
  }
}

/** Zones (autorisées / interdites) et sites (`poi`) ACTIFS contenant des points. */
export class LucidGeofenceLocator implements GeofenceLocator {
  async locate(organizationId: string, points: readonly LatLng[]): Promise<GeofenceHit[][]> {
    if (points.length === 0) return []
    const valeurs = points.map((_, i) => `(${i}, ?::float8, ?::float8)`).join(', ')
    const liaisons = points.flatMap((p) => [p.lng, p.lat])
    const r = await db.rawQuery(
      `SELECT pts.i, g.id, g.name, g.kind
         FROM (VALUES ${valeurs}) AS pts(i, lng, lat)
         JOIN geofences g
           ON g.organization_id = ?
          AND g.is_active AND g.deleted_at IS NULL
          AND ST_Covers(g.geom, ST_SetSRID(ST_MakePoint(pts.lng, pts.lat), 4326)::geography)
        ORDER BY pts.i, g.name`,
      [...liaisons, organizationId]
    )
    const out: GeofenceHit[][] = points.map(() => [])
    for (const l of r.rows) {
      out[Number(l.i)].push({ id: l.id, name: l.name, kind: l.kind === 'poi' ? 'site' : 'zone' })
    }
    return out
  }
}

/** Trackers silencieux et abonnements échus. */
export class LucidWatchdogReader implements WatchdogReader {
  async silentTrackers(before: Date) {
    const r = await db.rawQuery(
      `SELECT d.id AS device_id, d.organization_id, da.vehicle_id, d.last_seen_at
         FROM devices d
         LEFT JOIN device_assignments da ON da.device_id = d.id AND upper_inf(da.period)
         LEFT JOIN device_event_states s ON s.device_id = d.id
        WHERE d.deleted_at IS NULL
          AND d.status = 'active'
          AND d.last_seen_at IS NOT NULL
          AND d.last_seen_at < ?
          AND COALESCE((s.state ->> 'offline')::boolean, false) = false
        ORDER BY d.last_seen_at`,
      [before.toISOString()]
    )
    return r.rows.map((l: any) => ({
      deviceId: l.device_id,
      organizationId: l.organization_id,
      vehicleId: l.vehicle_id ?? null,
      lastSeenAt: new Date(l.last_seen_at),
    }))
  }

  async expiredSubscriptions(today: string) {
    const r = await db.rawQuery(
      `SELECT id, reference, organization_id, to_char(end_date, 'YYYY-MM-DD') AS end_date
         FROM subscriptions
        WHERE deleted_at IS NULL AND status = 'active'
          AND end_date IS NOT NULL AND end_date < ?::date`,
      [today]
    )
    return r.rows.map((l: any) => ({
      id: l.id,
      reference: l.reference,
      organizationId: l.organization_id,
      endDate: l.end_date,
    }))
  }
}

/** Organisation, boîtier, véhicule et type d'une commande. */
export class LucidCommandContextReader implements CommandContextReader {
  async find(commandId: string) {
    const l = await db
      .from('device_commands')
      .where('id', commandId)
      .select('organization_id', 'device_id', 'vehicle_id', 'command_type')
      .first()
    return l
      ? {
          organizationId: l.organization_id,
          deviceId: l.device_id ?? null,
          vehicleId: l.vehicle_id ?? null,
          commandType: l.command_type ?? null,
        }
      : null
  }
}
