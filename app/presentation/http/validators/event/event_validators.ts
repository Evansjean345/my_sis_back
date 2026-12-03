import vine from '@vinejs/vine'
import {
  ALERT_LIST_MAX_PER_PAGE,
  ALERT_STATUSES,
} from '#domain/event/code_legacy/event/event_alert_statuses'
import { EVENT_CODES } from '#domain/event/code_legacy/event/event_codes'
import { EVENT_FAMILIES } from '#domain/event/code_legacy/event/event_families'
import { EVENT_SEVERITIES } from '#domain/event/code_legacy/event/event_severities'

/**
 * Événements et alertes — FORME des requêtes. Les transitions d'une alerte
 * sont une règle du domaine (`alertStatusProblem`).
 */

/** GET /admin/events */
export const listEventsValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    family: vine.enum(EVENT_FAMILIES).optional(),
    type: vine.enum(EVENT_CODES).optional(),
    severity: vine.enum(EVENT_SEVERITIES).optional(),
    vehicleId: vine.string().uuid().optional(),
    incidentId: vine.string().uuid().optional(),
    from: vine.date({ formats: ['iso8601'] }).optional(),
    to: vine.date({ formats: ['iso8601'] }).optional(),
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).max(ALERT_LIST_MAX_PER_PAGE).optional(),
  })
)

/** GET /admin/alerts */
export const listAlertsValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    status: vine.enum(ALERT_STATUSES).optional(),
    severity: vine.enum(EVENT_SEVERITIES).optional(),
    family: vine.enum(EVENT_FAMILIES).optional(),
    type: vine.enum(EVENT_CODES).optional(),
    vehicleId: vine.string().uuid().optional(),
    incidentId: vine.string().uuid().optional(),
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).max(ALERT_LIST_MAX_PER_PAGE).optional(),
  })
)

/** PATCH /admin/alerts/:id/status */
export const changeAlertStatusValidator = vine.compile(
  vine.object({
    status: vine.enum(ALERT_STATUSES),
    note: vine.string().trim().maxLength(2000).nullable().optional(),
  })
)
