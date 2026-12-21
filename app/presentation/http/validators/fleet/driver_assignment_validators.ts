import vine from '@vinejs/vine'
import {
  DRIVER_ASSIGNMENT_KINDS,
  DRIVER_SCORE_CRITERIA,
  DRIVER_SCORE_POINTS_RANGE,
} from '#domain/fleet/code_legacy/driver_scoring'

/**
 * Affectations datées, activité et score des conducteurs (migration 052).
 * Les règles de période (fin ≥ début, temporaire avec fin) sont dans le
 * domaine ; le chevauchement sur un véhicule est refusé par la base.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/

export const ASSIGNMENT_STATES = ['current', 'upcoming', 'ended'] as const

/** GET [/admin]/driver-assignments */
export const listDriverAssignmentsValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    driverId: vine.string().uuid().optional(),
    vehicleId: vine.string().uuid().optional(),
    state: vine.enum(ASSIGNMENT_STATES).optional(),
    page: vine.number().min(1).optional(),
    perPage: vine.number().min(1).max(100).optional(),
  })
)

/** POST [/admin]/driver-assignments */
export const createDriverAssignmentValidator = vine.compile(
  vine.object({
    driverId: vine.string().uuid(),
    vehicleId: vine.string().uuid(),
    kind: vine.enum(DRIVER_ASSIGNMENT_KINDS),
    /** AAAA-MM-JJ, inclus */
    startsOn: vine.string().trim().regex(DATE),
    /** AAAA-MM-JJ, inclus ; absent ou null = sans fin (principale seulement) */
    endsOn: vine.string().trim().regex(DATE).nullable().optional(),
  })
)

/** PATCH [/admin]/driver-assignments/:id — conducteur et véhicule ne changent pas. */
export const updateDriverAssignmentValidator = vine.compile(
  vine.object({
    kind: vine.enum(DRIVER_ASSIGNMENT_KINDS).optional(),
    startsOn: vine.string().trim().regex(DATE).optional(),
    endsOn: vine.string().trim().regex(DATE).nullable().optional(),
  })
)

/** Période d'activité / de score : AAAA-MM-JJ, bornes incluses (défaut : 30 derniers jours). */
export const driverPeriodValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    from: vine.string().trim().regex(DATE).optional(),
    to: vine.string().trim().regex(DATE).optional(),
  })
)

/** GET [/admin]/drivers/:id/performance ?months=1..12 */
export const driverMonthlyValidator = vine.compile(
  vine.object({
    months: vine.number().min(1).max(12).optional(),
  })
)

/** PUT /admin/driver-score-rules — points signés par critère. */
export const updateDriverScoreRulesValidator = vine.compile(
  vine.object({
    points: vine.object(
      Object.fromEntries(
        DRIVER_SCORE_CRITERIA.map((c) => [
          c,
          vine
            .number()
            .min(DRIVER_SCORE_POINTS_RANGE.min)
            .max(DRIVER_SCORE_POINTS_RANGE.max)
            .optional(),
        ])
      )
    ),
  })
)
