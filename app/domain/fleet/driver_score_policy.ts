import { BusinessRuleViolation, Err, Ok, type Result } from '#domain/kernel'
import {
  DRIVER_SCORE_CRITERIA,
  DRIVER_SCORE_POINTS_RANGE,
  type DriverAssignmentKind,
  type DriverScoreCriterion,
} from '#domain/fleet/code_legacy/driver_scoring'

/**
 * =========================================================================
 *  CONDUCTEURS — affectations et score de conduite (règles pures)
 * =========================================================================
 */

/** Activité attribuée à un conducteur sur une période (lue en base). */
export interface DriverActivityMetrics {
  trips: number
  distanceMeters: number
  drivingSeconds: number
  stops: number
  parkingSeconds: number
  overspeed: number
  parkingProlonged: number
  scheduleViolations: number
  geofenceEntries: number
  geofenceExits: number
  geofenceSeconds: number
  siteEntries: number
  siteExits: number
}

export const EMPTY_DRIVER_ACTIVITY: DriverActivityMetrics = {
  trips: 0,
  distanceMeters: 0,
  drivingSeconds: 0,
  stops: 0,
  parkingSeconds: 0,
  overspeed: 0,
  parkingProlonged: 0,
  scheduleViolations: 0,
  geofenceEntries: 0,
  geofenceExits: 0,
  geofenceSeconds: 0,
  siteEntries: 0,
  siteExits: 0,
}

export type DriverScorePoints = Record<DriverScoreCriterion, number>

export interface DriverScoreLine {
  criterion: DriverScoreCriterion
  quantity: number
  points: number
  total: number
}

export interface DriverScore {
  /** 0 à 100 ; `null` sans aucune activité sur la période (rien à noter). */
  score: number | null
  /** Somme brute des points, avant la borne 0–100. */
  pointsTotal: number
  lines: DriverScoreLine[]
}

const arrondi = (n: number, decimales = 2) => Math.round(n * 10 ** decimales) / 10 ** decimales

/** Quantité mesurée pour chaque critère. */
export function scoreQuantities(m: DriverActivityMetrics): Record<DriverScoreCriterion, number> {
  return {
    trip: m.trips,
    overspeed: m.overspeed,
    stop: m.stops,
    parking_hour: arrondi(m.parkingSeconds / 3600),
    parking_prolonged: m.parkingProlonged,
    schedule_violation: m.scheduleViolations,
    distance_100km: arrondi(m.distanceMeters / 100_000),
    geofence_entry: m.geofenceEntries,
    geofence_exit: m.geofenceExits,
    geofence_hour: arrondi(m.geofenceSeconds / 3600),
    site_entry: m.siteEntries,
    site_exit: m.siteExits,
  }
}

/** Le conducteur a-t-il conduit ou déclenché un événement sur la période ? */
export function hasActivity(m: DriverActivityMetrics): boolean {
  return (
    m.trips > 0 ||
    m.overspeed > 0 ||
    m.parkingProlonged > 0 ||
    m.scheduleViolations > 0 ||
    m.geofenceEntries > 0 ||
    m.geofenceExits > 0 ||
    m.siteEntries > 0 ||
    m.siteExits > 0
  )
}

/**
 * Score = 100 + Σ points × quantité, borné entre 0 et 100, arrondi à l'entier.
 * Sans activité, pas de note (`null`) : un conducteur qui n'a pas roulé ne
 * doit pas passer en tête du classement avec 100.
 */
export function computeDriverScore(
  m: DriverActivityMetrics,
  points: DriverScorePoints
): DriverScore {
  const quantites = scoreQuantities(m)
  const lines = DRIVER_SCORE_CRITERIA.map((criterion) => {
    const quantity = quantites[criterion]
    const p = points[criterion] ?? 0
    return { criterion, quantity, points: p, total: arrondi(quantity * p) }
  })
  const pointsTotal = arrondi(lines.reduce((s, l) => s + l.total, 0))
  const score = hasActivity(m) ? Math.max(0, Math.min(100, Math.round(100 + pointsTotal))) : null
  return { score, pointsTotal, lines }
}

/** Classement : meilleur score d'abord ; sans note à la fin, ex æquo par nom. */
export function rankByScore<T extends { score: number | null; name: string }>(
  rows: T[]
): Array<T & { rank: number | null }> {
  const tries = [...rows].sort(
    (a, b) =>
      (b.score ?? -1) - (a.score ?? -1) ||
      a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })
  )
  let rang = 0
  let precedent: number | null = null
  return tries.map((r, i) => {
    if (r.score === null) return { ...r, rank: null }
    if (r.score !== precedent) {
      rang = i + 1
      precedent = r.score
    }
    return { ...r, rank: rang }
  })
}

/** Points d'un barème : chaque critère, de −100 à +100. */
export function validateScorePoints(
  input: Partial<Record<string, number>>
): Result<Partial<DriverScorePoints>, BusinessRuleViolation> {
  const out: Partial<DriverScorePoints> = {}
  for (const [cle, valeur] of Object.entries(input)) {
    if (!(DRIVER_SCORE_CRITERIA as readonly string[]).includes(cle)) {
      return Err(
        new BusinessRuleViolation('E_DRIVER_SCORE_UNKNOWN_CRITERION', 'Critère de score inconnu', {
          criterion: cle,
        })
      )
    }
    if (
      typeof valeur !== 'number' ||
      !Number.isFinite(valeur) ||
      valeur < DRIVER_SCORE_POINTS_RANGE.min ||
      valeur > DRIVER_SCORE_POINTS_RANGE.max
    ) {
      return Err(
        new BusinessRuleViolation(
          'E_DRIVER_SCORE_POINTS_RANGE',
          `Les points d'un critère vont de ${DRIVER_SCORE_POINTS_RANGE.min} à ${DRIVER_SCORE_POINTS_RANGE.max}`,
          { criterion: cle, points: valeur }
        )
      )
    }
    out[cle as DriverScoreCriterion] = arrondi(valeur)
  }
  return Ok(out)
}

// ---------------------------------------------------------------------------
//  Affectations
// ---------------------------------------------------------------------------

export interface AssignmentPeriod {
  kind: DriverAssignmentKind
  startsOn: string // AAAA-MM-JJ
  endsOn: string | null // AAAA-MM-JJ, borne incluse
}

/**
 * Période d'une affectation : la fin ne précède pas le début ; une affectation
 * temporaire a toujours une date de fin. (Le chevauchement sur un véhicule
 * est refusé par la base : `ex_driver_assignments_vehicle_overlap`.)
 */
export function validateAssignmentPeriod(
  p: AssignmentPeriod
): Result<AssignmentPeriod, BusinessRuleViolation> {
  if (p.endsOn !== null && p.endsOn < p.startsOn) {
    return Err(
      new BusinessRuleViolation(
        'E_DRIVER_ASSIGNMENT_DATES',
        'La date de fin ne peut pas précéder la date de début',
        { startsOn: p.startsOn, endsOn: p.endsOn }
      )
    )
  }
  if (p.kind === 'temporary' && p.endsOn === null) {
    return Err(
      new BusinessRuleViolation(
        'E_DRIVER_ASSIGNMENT_END_REQUIRED',
        'Une affectation temporaire doit avoir une date de fin',
        {}
      )
    )
  }
  return Ok(p)
}

export type AssignmentState = 'upcoming' | 'current' | 'ended'

/** État d'une affectation à une date donnée (AAAA-MM-JJ). */
export function assignmentState(
  p: Pick<AssignmentPeriod, 'startsOn' | 'endsOn'>,
  today: string
): AssignmentState {
  if (p.startsOn > today) return 'upcoming'
  if (p.endsOn !== null && p.endsOn < today) return 'ended'
  return 'current'
}
