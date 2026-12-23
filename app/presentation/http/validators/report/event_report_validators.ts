import vine from '@vinejs/vine'
import { EVENT_CODES } from '#domain/event/code_legacy/event/event_codes'
import { EVENT_FAMILIES } from '#domain/event/code_legacy/event/event_families'
import { EVENT_SEVERITIES } from '#domain/event/code_legacy/event/event_severities'
import {
  EVENT_REPORT_FORMATS,
  EVENT_REPORT_MAX_VEHICLES,
  STANDARD_EVENT_REPORT_KEYS,
} from '#domain/report/code_legacy/report/event_report'
import { EVENT_REPORT_COLUMNS } from '#domain/report/event_report_columns'

/**
 * Rapports d'événements — FORME des requêtes. La période (≤ 93 jours), les
 * véhicules du périmètre et les colonnes sont des règles du domaine
 * (`resolveEventReport`).
 */
const JOUR = /^\d{4}-\d{2}-\d{2}$/

const champs = {
  kind: vine.enum(['standard', 'custom'] as const),
  template: vine.enum(STANDARD_EVENT_REPORT_KEYS).optional(),
  /** AAAA-MM-JJ, bornes incluses (heure d'Abidjan = UTC). */
  from: vine.string().regex(JOUR),
  to: vine.string().regex(JOUR),
  format: vine.enum(EVENT_REPORT_FORMATS).optional(),
  types: vine.array(vine.enum(EVENT_CODES)).maxLength(EVENT_CODES.length).optional(),
  families: vine.array(vine.enum(EVENT_FAMILIES)).maxLength(EVENT_FAMILIES.length).optional(),
  severities: vine.array(vine.enum(EVENT_SEVERITIES)).maxLength(EVENT_SEVERITIES.length).optional(),
  vehicleIds: vine.array(vine.string().uuid()).maxLength(EVENT_REPORT_MAX_VEHICLES).optional(),
  columns: vine
    .array(vine.enum(EVENT_REPORT_COLUMNS))
    .maxLength(EVENT_REPORT_COLUMNS.length)
    .optional(),
}

/** POST /reports/events/preview|export — périmètre : l'organisation de l'appelant. */
export const eventReportValidator = vine.compile(vine.object(champs))

/** POST /admin/reports/events/preview|export — `organizationId` absent : toutes les organisations. */
export const adminEventReportValidator = vine.compile(
  vine.object({ ...champs, organizationId: vine.string().uuid().optional() })
)
