/*
statuts d'une alerte
*/
import {
  ALERT_TRANSITIONS,
  type AlertStatus,
} from '#domain/event/code_legacy/event/event_alert_statuses'
/*
catalogue des évènements (fichier Excel)
*/
import {
  EVENT_CATALOGUE,
  type EventDefinition,
} from '#domain/event/code_legacy/event/event_catalogue'
/*
codes des évènements
*/
import { EVENT_CODES, type EventCode } from '#domain/event/code_legacy/event/event_codes'
/*
familles d'évènements
*/
import {
  EVENT_FAMILIES,
  EVENT_FAMILY_LABELS,
  type EventFamily,
} from '#domain/event/code_legacy/event/event_families'
/*
correspondance audit → évènement système
*/
import { SYSTEM_EVENT_ACTIONS } from '#domain/event/code_legacy/event/system_event_actions'
/*
interfaces des évènements
*/
import type {
  AlertDraft,
  DetectedEvent,
  EventPlan,
  EventSubject,
  IncidentPlan,
  LatLng,
} from '#domain/event/code_legacy/event/event_types'

/**
 * =========================================================================
 *  ÉVÉNEMENTS → ALERTES → INCIDENTS — fonctions pures, sans I/O
 * =========================================================================
 *
 * Référentiels et interfaces : `domain/event/code_legacy/event/`. Ce fichier
 * ne contient que les règles de gestion qui les utilisent :
 *
 *   ① chaque événement coché « Alerte » crée AUTOMATIQUEMENT une alerte ;
 *   ② seuls les événements cochés « Gestion incident » ouvrent un incident,
 *     lui aussi automatiquement (aucune validation d'opérateur) ;
 *   ③ une alerte (un incident) OUVERTE absorbe les répétitions du même
 *     événement sur le même sujet : 100 trames en excès de vitesse = 1 alerte.
 *
 * Détection sur les trames du boîtier : `tracker_event_policy.ts`.
 */

// ---------------------------------------------------------------- catalogue

/** Le code est-il un code d'événement connu ? */
export function isEventCode(value: string): value is EventCode {
  /*
  fonction de lecture pour vérifier si un évènement est connu 
  */
  return (EVENT_CODES as readonly string[]).includes(value)
}

/** foonction de définition d'un code d'événement connu. */
export function eventDefinition(code: EventCode): EventDefinition {
  return EVENT_CATALOGUE[code]
}

/** Catalogue par famille, dans l'ordre du fichier Excel. */
/*
catalague de définition d'évènements par famille, dans l'ordre du fichier Excel
*/
export function eventCatalogueByFamily(): Array<{
  family: EventFamily
  label: string
  events: Array<EventDefinition & { code: EventCode }>
}> {
  return EVENT_FAMILIES.map((family) => ({
    family,
    label: EVENT_FAMILY_LABELS[family],
    events: EVENT_CODES.filter((code) => EVENT_CATALOGUE[code].family === family).map((code) => ({
      code,
      ...EVENT_CATALOGUE[code],
    })),
  }))
}

/** Codes d'une famille. */
/*
fonction de filtrage des évènements par famille
*/
export function eventCodesOf(family: EventFamily): EventCode[] {
  return EVENT_CODES.filter((code) => EVENT_CATALOGUE[code].family === family)
}

// ------------------------------------------------------------------- sujets

/** `vehicle:<id>`, `user:<id>`… */
export function subjectKey(subject: EventSubject): string {
  return `${subject.type}:${subject.id}`
}

/**
 * Clé de regroupement des alertes et incidents d'un événement : son sujet,
 * précisé de la zone ou du site concerné (entrer dans deux zones différentes
 * fait deux alertes).
 */
export function groupingKeyOf(event: DetectedEvent): string {
  const base = subjectKey(event.subject)
  return event.geofenceId ? `${base}/geofence:${event.geofenceId}` : base
}

// -------------------------------------------------------------------- plan

/** Ce que la chaîne fait d'un événement : alerte, incident (colonnes du fichier Excel). */
/*
ce que fait la chaine d'un évènement 
*/
export function planEvent(event: DetectedEvent): EventPlan {
  /*
  définition d'un évènement
  */
  const def = EVENT_CATALOGUE[event.code]
  const key = groupingKeyOf(event)
  /*
  titre d'un évènement : label + détail si présent
  */
  const titre = event.detail ? `${def.label} — ${event.detail}` : def.label
  /*
   de traitement d'une alerte
  */
  const alert: AlertDraft | null = def.alert
    ? {
        organizationId: event.organizationId,
        type: event.code,
        family: def.family,
        severity: def.severity,
        title: titre,
        message: def.description,
        vehicleId: event.vehicleId,
        subjectKey: key,
        triggeredAt: event.occurredAt,
        location: event.location,
        context: {
          family: def.family,
          subject: event.subject,
          detail: event.detail,
          ...(event.thresholdValue !== null ? { thresholdValue: event.thresholdValue } : {}),
          ...(event.actualValue !== null ? { actualValue: event.actualValue } : {}),
        },
      }
    : null
  /*
    traitement d'un incident
    */
  const incident: IncidentPlan | null =
    def.incident && def.incidentCategory
      ? {
          organizationId: event.organizationId,
          eventType: event.code,
          subjectKey: key,
          vehicleId: event.vehicleId,
          category: def.incidentCategory,
          severity: def.severity,
          title: titre.slice(0, 160),
          description: `Incident ouvert automatiquement par l'événement « ${def.label} ». ${def.description}`,
          occurredAt: event.occurredAt,
        }
      : null
  return { event, family: def.family, severity: def.severity, alert, incident }
}

/** Ligne de suivi d'un incident qui reçoit une nouvelle occurrence. */
/*
fonction de traitement d'un incident qui reçoit une nouvelle occurrence
*/
export function incidentTimelineNote(event: DetectedEvent, created: boolean): string {
  const def = EVENT_CATALOGUE[event.code]
  const quand = event.occurredAt.toISOString()
  return created
    ? `Ouvert automatiquement : ${def.label}${event.detail ? ` (${event.detail})` : ''} — ${quand}.`
    : `Nouvelle occurrence : ${def.label}${event.detail ? ` (${event.detail})` : ''} — ${quand}.`
}

// ------------------------------------------------------------------ alertes

/**
 * Changement de statut d'une alerte : premier problème, ou `null`. Messages
 * destinés à l'utilisateur.
 */
/*
fonction de traitement d'une alerte
*/
export function alertStatusProblem(current: AlertStatus, next: AlertStatus): string | null {
  if (current === next) return 'L’alerte a déjà ce statut.'
  if (!ALERT_TRANSITIONS[current].includes(next)) {
    return `Une alerte « ${current} » ne peut pas passer à « ${next} ».`
  }
  return null
}

// --------------------------------------------------------- événements système

/** `rules.*.updated` correspond-il à `rules.rule.updated` ? (même nombre de segments) */
function actionMatches(pattern: string, action: string): boolean {
  const p = pattern.split('.')
  const a = action.split('.')
  return p.length === a.length && p.every((seg, i) => seg === '*' || seg === a[i])
}

/** Événement système d'une action d'audit, ou `null`. */
export function systemEventOfAuditAction(action: string): EventCode | null {
  for (const [pattern, code] of SYSTEM_EVENT_ACTIONS) {
    if (actionMatches(pattern, action)) return code
  }
  return null
}

/**
 * Événement système (connexion, création de compte…). Sujet : l'utilisateur
 * à l'origine de l'action, à défaut l'organisation.
 */
export function systemEvent(input: {
  code: EventCode
  organizationId: string
  actorId: string | null
  at: Date
  detail?: string | null
  resourceType?: string | null
  resourceId?: string | null
  vehicleId?: string | null
  payload?: Record<string, unknown>
}): DetectedEvent {
  const subject: EventSubject = input.actorId
    ? { type: 'user', id: input.actorId }
    : { type: 'organization', id: input.organizationId }
  return {
    code: input.code,
    organizationId: input.organizationId,
    vehicleId: input.vehicleId ?? null,
    deviceId: null,
    geofenceId: null,
    occurredAt: input.at,
    location: null,
    speedKph: null,
    thresholdValue: null,
    actualValue: null,
    subject,
    detail: input.detail ?? null,
    payload: {
      ...input.payload,
      ...(input.resourceType ? { resourceType: input.resourceType } : {}),
      ...(input.resourceId ? { resourceId: input.resourceId } : {}),
    },
    dedupKey: [input.code, subjectKey(subject), input.resourceId ?? '-', input.at.getTime()].join(
      ':'
    ),
  }
}

// --------------------------------------------------------- autres sources

/*
-----------------------------------------------------------------------
évènements lié à une commande distante echouée (TRACKER ET FLESPI)
------------------------------------------------------------------------
*/

/** Échec d'une commande distante (outbox `security.command.failed`). */
export function remoteCommandFailedEvent(input: {
  commandId: string
  organizationId: string
  deviceId: string | null
  vehicleId: string | null
  commandType: string | null
  errorMessage: string | null
  at: Date
}): DetectedEvent {
  const subject: EventSubject = input.vehicleId
    ? { type: 'vehicle', id: input.vehicleId }
    : input.deviceId
      ? { type: 'device', id: input.deviceId }
      : { type: 'organization', id: input.organizationId }
  return {
    code: 'remote_command_failed',
    organizationId: input.organizationId,
    vehicleId: input.vehicleId,
    deviceId: input.deviceId,
    geofenceId: null,
    occurredAt: input.at,
    location: null,
    speedKph: null,
    thresholdValue: null,
    actualValue: null,
    subject,
    detail: [input.commandType, input.errorMessage].filter(Boolean).join(' : ') || null,
    payload: {
      commandId: input.commandId,
      commandType: input.commandType,
      errorMessage: input.errorMessage,
    },
    dedupKey: `remote_command_failed:${input.commandId}`,
  }
}

/*
-------------------------------------------------------------------------
évènements lié à une violation de plage horaire (SCHEDULE VIOLATION) — un événement par minute au plus
-------------------------------------------------------------------------
*/
/**
 * Conduite hors horaires autorisés : le moteur des plages horaires veut couper
 * le moteur, mais le véhicule roule (refus `E_VEHICLE_IN_MOTION` /
 * `E_UNSAFE_SPEED`, contrainte CM-07). Une occurrence par minute au plus.
 */

export function scheduleViolationEvent(input: {
  organizationId: string
  vehicleId: string
  scheduleId: string | null
  scheduleName: string | null
  reason: string
  at: Date
}): DetectedEvent {
  const minute = Math.floor(input.at.getTime() / 60_000)
  return {
    code: 'schedule_violation',
    organizationId: input.organizationId,
    vehicleId: input.vehicleId,
    deviceId: null,
    geofenceId: null,
    occurredAt: input.at,
    location: null,
    speedKph: null,
    thresholdValue: null,
    actualValue: null,
    subject: { type: 'vehicle', id: input.vehicleId },
    detail: input.scheduleName,
    payload: { scheduleId: input.scheduleId, reason: input.reason },
    dedupKey: `schedule_violation:${input.vehicleId}:${minute}`,
  }
}

/*
------------------------------------------------------------------------------------------------
évènements lié à un abonnement expiré (SUBSCRIPTION EXPIRED) — un événement par échéance
------------------------------------------------------------------------------------------------
*/

/** Abonnement actif dont la date de fin est dépassée : un événement par échéance. */
export function subscriptionExpiredEvent(input: {
  subscriptionId: string
  reference: string
  organizationId: string
  endDate: string
  at: Date
}): DetectedEvent {
  return {
    code: 'subscription_expired',
    organizationId: input.organizationId,
    vehicleId: null,
    deviceId: null,
    geofenceId: null,
    occurredAt: input.at,
    location: null,
    speedKph: null,
    thresholdValue: null,
    actualValue: null,
    subject: { type: 'subscription', id: input.subscriptionId },
    detail: `${input.reference} (fin le ${input.endDate})`,
    payload: { reference: input.reference, endDate: input.endDate },
    dedupKey: `subscription_expired:${input.subscriptionId}:${input.endDate}`,
  }
}

/*
Fonction de traitement pour vérifier si un point GPS est exploitable
*/

/** Point GPS d'un événement, si les coordonnées sont exploitables. */
export function locationOf(latitude: number, longitude: number): LatLng | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null
  if (latitude === 0 && longitude === 0) return null
  return { lat: latitude, lng: longitude }
}
