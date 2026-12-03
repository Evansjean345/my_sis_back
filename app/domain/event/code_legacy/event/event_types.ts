import type { IncidentCategory } from '#domain/incident/code_legacy/incident/incident_categories'
import type { AlertStatus } from '#domain/event/code_legacy/event/event_alert_statuses'
import type { EventCode } from '#domain/event/code_legacy/event/event_codes'
import type { EventFamily } from '#domain/event/code_legacy/event/event_families'
import type { EventSeverity } from '#domain/event/code_legacy/event/event_severities'

/**
 * =========================================================================
 *  ÉVÉNEMENTS — interfaces (référentiel en dur)
 * =========================================================================
 */

export interface LatLng {
  readonly lat: number
  readonly lng: number
}

/**
 * Sujet d'un événement : ce qui regroupe ses répétitions. Une alerte ouverte
 * (et un incident ouvert) par événement ET par sujet.
 */
/*
type sujet d'un évèneent : vehicule, boîtier, utilisateur, organisation, abonnement
*/
export type EventSubject =
  | { readonly type: 'vehicle'; readonly id: string }
  | { readonly type: 'device'; readonly id: string }
  | { readonly type: 'user'; readonly id: string }
  | { readonly type: 'organization'; readonly id: string }
  | { readonly type: 'subscription'; readonly id: string }

/** Événement constaté, prêt à être enregistré. */
/*
interface de détection d'un évènement
*/
export interface DetectedEvent {
  readonly code: EventCode
  readonly organizationId: string
  readonly vehicleId: string | null
  readonly deviceId: string | null
  readonly geofenceId: string | null
  readonly occurredAt: Date
  readonly location: LatLng | null
  readonly speedKph: number | null
  /** Seuil franchi (vitesse limite, tension minimale…). */
  readonly thresholdValue: number | null
  /** Valeur mesurée. */
  readonly actualValue: number | null
  readonly subject: EventSubject
  /** Précision lisible : nom de la zone, motif de l'échec, acteur… */
  readonly detail: string | null
  readonly payload: Readonly<Record<string, unknown>>
  /** Clé d'unicité (`uq_events_dedup`) : un même fait n'est enregistré qu'une fois. */
  readonly dedupKey: string
}

/** Retour à la normale : résout l'alerte ouverte de cet événement sur ce sujet. */
/*
interface d'enregistrement d'un évènement
*/
export interface EventRecovery {
  readonly code: EventCode
  readonly organizationId: string
  readonly subject: EventSubject
  readonly at: Date
}

// ------------------------------------------------------------------ tracker

/** Zone ou site qui contient une position. */
/*
déclenchement d'un évènement lié à une zone ou un site
*/
export interface GeofenceHit {
  readonly id: string
  readonly name: string
  readonly kind: 'zone' | 'site'
}

/** Ce qu'une trame du boîtier dit, sans aucun nom de champ du fournisseur. */
/*
trame lisible par un boitier, sans nom de champ du fournisseur
*/
export interface TrackerSignals {
  readonly recordedAt: Date
  readonly receivedAt: Date
  readonly latitude: number
  readonly longitude: number
  readonly speedKph: number
  readonly isValidFix: boolean
  readonly ignition: boolean | null
  readonly movement: boolean | null
  readonly engineBlocked: boolean | null
  readonly batteryPct: number | null
  readonly externalVoltageV: number | null
  readonly gsmSignal: number | null
  /** Alarmes et événements signalés par le boîtier (`null` = non transmis). */
  readonly alarms: {
    readonly powerCut: boolean | null
    readonly shutdown: boolean | null
    readonly gpsAntennaCut: boolean | null
    readonly overspeed: boolean | null
  }
  /**
   * Réseau GSM : `mcc = 0` = aucun opérateur. `cellId` / `lac` à 0 ne suffisent
   * pas (certains protocoles, dont le MV730, ne les transmettent pas).
   */
  readonly gsm: {
    readonly mcc: number | null
    readonly cellId: number | null
    readonly lac: number | null
  } | null
  /** Zones et sites contenant la position ; `null` = non évalué (position invalide). */
  readonly geofences: readonly GeofenceHit[] | null
}

/** Boîtier concerné par une trame. */
/*
boitier concerné par une trame
*/
export interface TrackerContext {
  readonly organizationId: string
  readonly deviceId: string
  readonly vehicleId: string | null
}

/**
 * Mémoire des détecteurs pour un boîtier (`device_event_states.state`) :
 * c'est elle qui transforme des états (« antenne coupée ») en événements
 * (« l'antenne VIENT d'être coupée »), une seule fois.
 */
/*
interface liée à la mémoire des détecteurs pour un boîtier
*/
export interface TrackerEventState {
  readonly lastRecordedAt: string | null
  readonly ignition: boolean | null
  readonly engineBlocked: boolean | null
  readonly running: boolean
  readonly powerCut: boolean
  readonly shutdown: boolean
  readonly gpsAntennaCut: boolean
  readonly overspeed: boolean
  readonly gpsLostSince: string | null
  readonly gpsUnavailable: boolean
  readonly gsmLost: boolean
  readonly batteryLow: boolean
  readonly voltageAbnormal: boolean
  readonly stoppedSince: string | null
  readonly stopReported: boolean
  readonly offline: boolean
  readonly inside: readonly GeofenceHit[]
}

export interface TrackerDetection {
  readonly events: DetectedEvent[]
  readonly recoveries: EventRecovery[]
  readonly state: TrackerEventState
}

// ------------------------------------------------------------- alertes / incidents

/** Alerte à créer (ou à compléter si une alerte ouverte existe déjà). */
export interface AlertDraft {
  readonly organizationId: string
  readonly type: EventCode
  readonly family: EventFamily
  readonly severity: EventSeverity
  readonly title: string
  readonly message: string
  readonly vehicleId: string | null
  readonly subjectKey: string
  readonly triggeredAt: Date
  readonly location: LatLng | null
  readonly context: Readonly<Record<string, unknown>>
}

/** Incident à ouvrir (ou à compléter si un incident ouvert existe déjà). */
export interface IncidentPlan {
  readonly organizationId: string
  readonly eventType: EventCode
  readonly subjectKey: string
  readonly vehicleId: string | null
  readonly category: IncidentCategory
  readonly severity: EventSeverity
  readonly title: string
  readonly description: string
  readonly occurredAt: Date
}

/** Ce que la chaîne fait d'un événement : alerte, incident. */
export interface EventPlan {
  readonly event: DetectedEvent
  readonly family: EventFamily
  readonly severity: EventSeverity
  readonly alert: AlertDraft | null
  readonly incident: IncidentPlan | null
}

/** Résultat de l'enregistrement d'un événement. */
export interface EventOutcome {
  /** `null` : événement déjà enregistré (même `dedupKey`), rien n'a été refait. */
  readonly eventId: string | null
  readonly alertId: string | null
  readonly alertCreated: boolean
  readonly incidentId: string | null
  readonly incidentCreated: boolean
}

// ------------------------------------------------------------------ lecture

export interface EventView {
  readonly id: string
  readonly organizationId: string
  readonly type: EventCode
  readonly family: EventFamily
  readonly label: string
  readonly severity: EventSeverity
  readonly vehicle: { readonly id: string; readonly registration: string } | null
  readonly deviceId: string | null
  readonly geofenceId: string | null
  readonly occurredAt: string
  readonly receivedAt: string
  readonly location: LatLng | null
  readonly speedKph: number | null
  readonly thresholdValue: number | null
  readonly actualValue: number | null
  readonly subjectKey: string | null
  readonly payload: Readonly<Record<string, unknown>>
}

export interface EventListQuery {
  readonly organizationId: string | null
  readonly family?: EventFamily
  readonly type?: EventCode
  readonly severity?: EventSeverity
  readonly vehicleId?: string
  /** Événements absorbés par les alertes rattachées à ce dossier d'incident. */
  readonly incidentId?: string
  readonly from?: Date
  readonly to?: Date
  readonly page: number
  readonly perPage: number
}

export interface EventListPage {
  readonly data: EventView[]
  readonly meta: {
    readonly total: number
    readonly page: number
    readonly perPage: number
    /** Événements du périmètre par famille, indépendamment du filtre de famille. */
    readonly counts: Readonly<Record<EventFamily, number>>
  }
}

export interface AlertView {
  readonly id: string
  readonly organizationId: string
  readonly organization: { readonly id: string; readonly name: string } | null
  readonly type: EventCode
  readonly family: EventFamily | null
  readonly label: string
  readonly severity: EventSeverity
  readonly status: AlertStatus
  readonly title: string
  readonly message: string | null
  readonly vehicle: { readonly id: string; readonly registration: string } | null
  readonly eventId: string | null
  readonly incident: { readonly id: string; readonly reference: string } | null
  readonly subjectKey: string | null
  readonly occurrences: number
  readonly triggeredAt: string
  readonly lastOccurredAt: string | null
  readonly acknowledgedAt: string | null
  readonly resolvedAt: string | null
  readonly resolutionNote: string | null
  readonly location: LatLng | null
  readonly context: Readonly<Record<string, unknown>>
}

export interface AlertListQuery {
  readonly organizationId: string | null
  readonly status?: AlertStatus
  readonly severity?: EventSeverity
  readonly family?: EventFamily
  readonly type?: EventCode
  readonly vehicleId?: string
  readonly incidentId?: string
  readonly page: number
  readonly perPage: number
}

export interface AlertListPage {
  readonly data: AlertView[]
  readonly meta: {
    readonly total: number
    readonly page: number
    readonly perPage: number
    /** Alertes du périmètre par statut, indépendamment du filtre de statut. */
    readonly counts: Readonly<Record<AlertStatus, number>>
  }
}

/** Changement de statut d'une alerte. */
export interface AlertStatusChange {
  readonly status: AlertStatus
  readonly note: string | null
  readonly actorId: string | null
  readonly at: Date
}
