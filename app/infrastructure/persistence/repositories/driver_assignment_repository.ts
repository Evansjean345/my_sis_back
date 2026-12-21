import db from '@adonisjs/lucid/services/db'
import {
  DEFAULT_DRIVER_SCORE_POINTS,
  DRIVER_SCORE_CRITERIA,
  type DriverAssignmentKind,
} from '#domain/fleet/code_legacy/driver_scoring'
import {
  assignmentState,
  type AssignmentState,
  type DriverScorePoints,
} from '#domain/fleet/driver_score_policy'

/**
 * =========================================================================
 *  AFFECTATIONS DES CONDUCTEURS ET BARÈME DU SCORE — accès base
 * =========================================================================
 *
 * Le cloisonnement suit le VÉHICULE : une affectation est visible d'une
 * organisation quand le véhicule lui appartient (un conducteur du vivier de
 * l'exploitant peut conduire le véhicule d'un client). Les invariants sont
 * tenus par la base (migration 052) : dates, temporaire avec fin, aucun
 * chevauchement sur un véhicule, même organisation conducteur ↔ véhicule.
 */

export interface DriverAssignmentRow {
  id: string
  kind: DriverAssignmentKind
  startsOn: string
  endsOn: string | null
  state: AssignmentState
  driver: {
    id: string
    fullName: string
    employeeCode: string | null
    photoUrl: string | null
    organizationId: string | null
  }
  vehicle: { id: string; registration: string; label: string | null; organizationId: string }
  createdAt: string
}

export interface AssignmentListQuery {
  organizationId: string | null
  driverId?: string
  vehicleId?: string
  state?: AssignmentState
  page: number
  perPage: number
}

export interface AssignmentSummary {
  current: number
  upcoming: number
  ended: number
  /** Conducteurs actifs sans affectation en cours aujourd'hui. */
  driversWithoutVehicle: number
}

const jour = (v: unknown): string | null => {
  if (v === null || v === undefined) return null
  if (v instanceof Date) {
    // colonne `date` lue en heure locale du serveur : on recompose AAAA-MM-JJ.
    const p = (n: number) => String(n).padStart(2, '0')
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`
  }
  return String(v).slice(0, 10)
}

export const today = (): string => new Date().toISOString().slice(0, 10)
export const yesterday = (): string => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)

const COLONNES = `
  a.id, a.kind, a.starts_on, a.ends_on, a.created_at,
  d.id AS driver_id, d.full_name, d.employee_code, d.photo_url, d.organization_id AS driver_org,
  v.id AS vehicle_id, v.registration, v.label, v.organization_id AS vehicle_org`

function toRow(r: Record<string, unknown>, aujourdhui: string): DriverAssignmentRow {
  const startsOn = jour(r.starts_on) as string
  const endsOn = jour(r.ends_on)
  return {
    id: String(r.id),
    kind: r.kind as DriverAssignmentKind,
    startsOn,
    endsOn,
    state: assignmentState({ startsOn, endsOn }, aujourdhui),
    driver: {
      id: String(r.driver_id),
      fullName: String(r.full_name),
      employeeCode: (r.employee_code as string | null) ?? null,
      photoUrl: (r.photo_url as string | null) ?? null,
      organizationId: (r.driver_org as string | null) ?? null,
    },
    vehicle: {
      id: String(r.vehicle_id),
      registration: String(r.registration),
      label: (r.label as string | null) ?? null,
      organizationId: String(r.vehicle_org),
    },
    createdAt: new Date(r.created_at as string).toISOString(),
  }
}

export class LucidDriverAssignmentRepository {
  /** Remet `drivers.vehicle_id` à jour (changement de jour sans écriture). */
  async refreshCurrentVehicles(): Promise<void> {
    await db.rawQuery('SELECT sisbm_refresh_driver_vehicles()')
  }

  async list(q: AssignmentListQuery): Promise<{ rows: DriverAssignmentRow[]; total: number }> {
    const aujourdhui = today()
    const where: string[] = ['d.deleted_at IS NULL', 'v.deleted_at IS NULL']
    const b: Record<string, unknown> = { today: aujourdhui }
    if (q.organizationId) {
      where.push('v.organization_id = :org')
      b.org = q.organizationId
    }
    if (q.driverId) {
      where.push('a.driver_id = :driver')
      b.driver = q.driverId
    }
    if (q.vehicleId) {
      where.push('a.vehicle_id = :vehicle')
      b.vehicle = q.vehicleId
    }
    if (q.state === 'upcoming') where.push('a.starts_on > CAST(:today AS date)')
    if (q.state === 'ended') where.push('a.ends_on < CAST(:today AS date)')
    if (q.state === 'current') {
      where.push(
        'a.starts_on <= CAST(:today AS date) AND (a.ends_on IS NULL OR a.ends_on >= CAST(:today AS date))'
      )
    }
    b.limit = q.perPage
    b.offset = (q.page - 1) * q.perPage

    const r = await db.rawQuery(
      `SELECT ${COLONNES}, count(*) OVER () AS total
         FROM driver_assignments a
         JOIN drivers d  ON d.id = a.driver_id
         JOIN vehicles v ON v.id = a.vehicle_id
        WHERE ${where.join(' AND ')}
        ORDER BY (a.ends_on IS NULL OR a.ends_on >= CAST(:today AS date)) DESC,
                 a.starts_on DESC, d.full_name
        LIMIT :limit OFFSET :offset`,
      b
    )
    const lignes = (r.rows ?? []) as Record<string, unknown>[]
    return {
      rows: lignes.map((l) => toRow(l, aujourdhui)),
      total: lignes.length ? Number(lignes[0].total) : 0,
    }
  }

  async summary(organizationId: string | null): Promise<AssignmentSummary> {
    const b: Record<string, unknown> = { today: today() }
    const filtreVehicule = organizationId ? 'AND v.organization_id = :org' : ''
    const filtreConducteur = organizationId ? 'AND d.organization_id = :org' : ''
    if (organizationId) b.org = organizationId
    const r = await db.rawQuery(
      `SELECT
         count(*) FILTER (WHERE a.starts_on <= CAST(:today AS date)
                            AND (a.ends_on IS NULL OR a.ends_on >= CAST(:today AS date))) AS current,
         count(*) FILTER (WHERE a.starts_on > CAST(:today AS date))                     AS upcoming,
         count(*) FILTER (WHERE a.ends_on < CAST(:today AS date))                       AS ended,
         (SELECT count(*) FROM drivers d
           WHERE d.deleted_at IS NULL AND d.status = 'active' ${filtreConducteur}
             AND NOT EXISTS (SELECT 1 FROM driver_assignments x
                              WHERE x.driver_id = d.id
                                AND x.starts_on <= CAST(:today AS date)
                                AND (x.ends_on IS NULL OR x.ends_on >= CAST(:today AS date)))
         ) AS without_vehicle
         FROM driver_assignments a
         JOIN drivers d  ON d.id = a.driver_id AND d.deleted_at IS NULL
         JOIN vehicles v ON v.id = a.vehicle_id AND v.deleted_at IS NULL
        WHERE true ${filtreVehicule}`,
      b
    )
    const l = (r.rows?.[0] ?? {}) as Record<string, unknown>
    return {
      current: Number(l.current ?? 0),
      upcoming: Number(l.upcoming ?? 0),
      ended: Number(l.ended ?? 0),
      driversWithoutVehicle: Number(l.without_vehicle ?? 0),
    }
  }

  async find(id: string, organizationId: string | null): Promise<DriverAssignmentRow | null> {
    const b: Record<string, unknown> = { id }
    const filtre = organizationId ? 'AND v.organization_id = :org' : ''
    if (organizationId) b.org = organizationId
    const r = await db.rawQuery(
      `SELECT ${COLONNES}
         FROM driver_assignments a
         JOIN drivers d  ON d.id = a.driver_id AND d.deleted_at IS NULL
         JOIN vehicles v ON v.id = a.vehicle_id AND v.deleted_at IS NULL
        WHERE a.id = :id ${filtre}`,
      b
    )
    const l = r.rows?.[0] as Record<string, unknown> | undefined
    return l ? toRow(l, today()) : null
  }

  async create(input: {
    driverId: string
    vehicleId: string
    kind: DriverAssignmentKind
    startsOn: string
    endsOn: string | null
  }): Promise<string> {
    const [ligne] = await db
      .table('driver_assignments')
      .insert({
        driver_id: input.driverId,
        vehicle_id: input.vehicleId,
        kind: input.kind,
        starts_on: input.startsOn,
        ends_on: input.endsOn,
      })
      .returning('id')
    return String((ligne as { id: string }).id)
  }

  async update(
    id: string,
    input: { kind: DriverAssignmentKind; startsOn: string; endsOn: string | null }
  ): Promise<void> {
    await db
      .from('driver_assignments')
      .where('id', id)
      .update({ kind: input.kind, starts_on: input.startsOn, ends_on: input.endsOn })
  }

  async delete(id: string): Promise<void> {
    await db.from('driver_assignments').where('id', id).delete()
  }
}

/** Barème global du score (table `driver_score_rules`). */
export class LucidDriverScoreRules {
  async points(): Promise<{ points: DriverScorePoints; updatedAt: string | null }> {
    const lignes = (await db
      .from('driver_score_rules')
      .select('criterion', 'points', 'updated_at')) as Array<{
      criterion: string
      points: string | number
      updated_at: Date | string
    }>
    const points = { ...DEFAULT_DRIVER_SCORE_POINTS }
    let updatedAt: string | null = null
    for (const l of lignes) {
      if ((DRIVER_SCORE_CRITERIA as readonly string[]).includes(l.criterion)) {
        points[l.criterion as keyof DriverScorePoints] = Number(l.points)
      }
      const t = new Date(l.updated_at).toISOString()
      if (!updatedAt || t > updatedAt) updatedAt = t
    }
    return { points, updatedAt }
  }

  async save(changes: Partial<DriverScorePoints>): Promise<void> {
    const lignes = Object.entries(changes).map(([criterion, points]) => ({ criterion, points }))
    if (lignes.length === 0) return
    await db.table('driver_score_rules').insert(lignes).onConflict('criterion').merge(['points'])
  }
}
