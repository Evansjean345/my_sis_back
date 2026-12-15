import vine from '@vinejs/vine'
import { GEOFENCE_SHAPES } from '#domain/policy/code_legacy/rule/geofence_types'
import { RULE_ENGINE_ACTION_TYPES } from '#domain/policy/code_legacy/rule/rule_actions'
import { SEVERITIES } from '#domain/policy/code_legacy/rule/rule_event_severity'
import { RULE_TRIGGERS } from '#domain/policy/code_legacy/rule/rule_event_types'
import {
  RULE_EXECUTION_FILTER_STATUSES,
  RULE_EXECUTIONS_MAX_PER_PAGE,
} from '#domain/policy/code_legacy/rule/rule_execution_history'
import { RULE_FIELDS } from '#domain/policy/code_legacy/rule/rule_fields'
import { NOTIFICATION_CHANNELS } from '#domain/policy/code_legacy/rule/rule_notification_channels'
import { RULE_OPERATORS } from '#domain/policy/code_legacy/rule/rule_operators'
import { SITE_RADIUS_MAX_M, SITE_RADIUS_MIN_M } from '#domain/policy/code_legacy/rule/site_types'
import {
  SPEED_LIMIT_MAX_KPH,
  SPEED_LIMIT_MIN_KPH,
  SPEED_SCOPES,
} from '#domain/policy/code_legacy/rule/speed_policy_types'

/**
 * Schémas du moteur de règles (migration 032) — mêmes charges utiles que le
 * tableau de bord. Côté client, `organizationId` est ignoré : l'organisation
 * est celle du compte connecté. Cohérence et appartenance : contrôleurs.
 */

const latLng = () =>
  vine.object({
    lat: vine.number().min(-90).max(90),
    lng: vine.number().min(-180).max(180),
  })
const uuids = () => vine.array(vine.string().uuid()).maxLength(500)
const name = () => vine.string().trim().minLength(1).maxLength(120)
const description = () => vine.string().trim().maxLength(1000).nullable().optional()

/** POST / PATCH [/admin]/geofences */
export const geofenceValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    name: name(),
    description: description(),
    shape: vine.enum(GEOFENCE_SHAPES),
    center: latLng().nullable().optional(),
    radiusM: vine.number().min(0).max(100_000).nullable().optional(),
    points: vine.array(latLng()).maxLength(500).optional(),
    /**
     * Ignorés : une seule sorte de zone, surveillée à l'entrée et à la sortie
     * (migration 050). `kind` (ancien type autorisée / interdite) est toléré.
     */
    kind: vine.string().trim().maxLength(20).optional(),
    alertOnEntry: vine.boolean().optional(),
    alertOnExit: vine.boolean().optional(),
    /** Ignoré : une zone vaut pour tous les véhicules du client. */
    vehicleIds: uuids().optional(),
    color: vine
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
    active: vine.boolean().optional(),
  })
)

/** POST / PATCH [/admin]/sites — point d'intérêt placé sur la carte. */
export const siteValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    name: name(),
    description: description(),
    /** Absent : refusé par le domaine (« Cliquez sur la carte… »). */
    position: latLng().nullable().optional(),
    /** Rayon de détection (mètres), 100 m par défaut. */
    radiusM: vine.number().min(SITE_RADIUS_MIN_M).max(SITE_RADIUS_MAX_M).optional(),
    active: vine.boolean().optional(),
  })
)

/** POST / PATCH [/admin]/speed-policies */
export const speedPolicyValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    name: name(),
    scope: vine.enum(SPEED_SCOPES),
    zoneId: vine.string().uuid().nullable().optional(),
    vehicleIds: uuids().optional(),
    limitKph: vine.number().withoutDecimals().min(SPEED_LIMIT_MIN_KPH).max(SPEED_LIMIT_MAX_KPH),
    toleranceKph: vine.number().withoutDecimals().min(0).max(50).optional(),
    minDurationSeconds: vine.number().withoutDecimals().min(0).max(3600).optional(),
    severity: vine.enum(SEVERITIES),
    limiterEnabled: vine.boolean().optional(),
    active: vine.boolean().optional(),
  })
)

const target = vine.object({
  type: vine.enum(['all', 'vehicle', 'fleet'] as const),
  id: vine.string().uuid().optional(),
  label: vine.string().optional(),
})

/** POST / PATCH [/admin]/rules */
export const ruleValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    name: name(),
    description: description(),
    /** Une des 7 règles (`RULE_TRIGGERS`). */
    trigger: vine.enum(RULE_TRIGGERS),
    conditions: vine
      .array(
        vine.object({
          id: vine.string().maxLength(64).optional(),
          field: vine.enum(RULE_FIELDS),
          operator: vine.enum(RULE_OPERATORS),
          value: vine.string().trim().maxLength(200).optional(),
          values: vine.array(vine.string().uuid()).maxLength(50).optional(),
          valueLabel: vine.string().optional(),
          valueLabels: vine.array(vine.string()).optional(),
          target: target.optional(),
        })
      )
      .maxLength(20),
    actions: vine
      .array(
        vine.object({
          id: vine.string().maxLength(64).optional(),
          /** Notification ou coupure moteur (`RULE_ENGINE_ACTION_TYPES`). */
          type: vine.enum(RULE_ENGINE_ACTION_TYPES),
          value: vine.string().trim().maxLength(200).optional(),
          channels: vine.array(vine.enum(NOTIFICATION_CHANNELS)).optional(),
        })
      )
      .maxLength(10),
    severity: vine.enum(SEVERITIES),
    active: vine.boolean().optional(),
  })
)

/** POST [/admin]/{geofences|speed-policies|rules}/:id/toggle */
// (sert aussi à POST [/admin]/sites/:id/toggle)
export const toggleValidator = vine.compile(vine.object({ active: vine.boolean() }))

/** GET /admin/{geofences|speed-policies|rules}?organizationId= */
// (sert aussi à GET /admin/sites?organizationId=)
export const ruleEngineListValidator = vine.compile(
  vine.object({ organizationId: vine.string().uuid().optional() })
)

/** Historique des exécutions des règles (migration 042). */
export const listRuleExecutionsValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    ruleId: vine.string().uuid().optional(),
    vehicleId: vine.string().uuid().optional(),
    status: vine.enum(RULE_EXECUTION_FILTER_STATUSES).optional(),
    from: vine
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    to: vine
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).max(RULE_EXECUTIONS_MAX_PER_PAGE).optional(),
  })
)
