import type {
  AlertListPage,
  AlertListQuery,
  AlertStatusChange,
  AlertView,
  DetectedEvent,
  EventListPage,
  EventListQuery,
  EventOutcome,
  EventPlan,
  EventRecovery,
  GeofenceHit,
  LatLng,
  TrackerContext,
  TrackerEventState,
} from '#domain/event/code_legacy/event/event_types'

/**
 * =========================================================================
 *  ÉVÉNEMENTS — ports applicatifs
 * =========================================================================
 */

/** Écriture de la chaîne événement → alerte → incident. */
/*
pattern pour resolution d'un évenement, alerte et incident
*/
export interface EventStore {
  /**
   * Enregistre l'événement, son alerte et son incident en UNE transaction.
   * Idempotent : un événement déjà enregistré (même `dedupKey`) ne refait rien.
   * La ligne de suivi de l'incident vient du domaine (`incidentTimelineNote`).
   */
  persist(plan: EventPlan): Promise<EventOutcome>
  /** Résout les alertes OUVERTES de ces retours à la normale. Renvoie le nombre résolu. */
  resolveAlerts(recoveries: readonly EventRecovery[], note: string, at: Date): Promise<number>
}

/** Mémoire des détecteurs par boîtier (`device_event_states`). */
/*
Pattern pour lecture et ecriture de l'état d'un évenement par un boitier
*/
export interface TrackerEventStateStore {
  load(deviceId: string): Promise<TrackerEventState | null>
  save(ctx: TrackerContext, state: TrackerEventState): Promise<void>
}

/** Zones et sites ACTIFS contenant des positions. */
export interface GeofenceLocator {
  /** Une liste par point, dans l'ordre des points. */
  locate(organizationId: string, points: readonly LatLng[]): Promise<GeofenceHit[][]>
}

/** Surveillances périodiques : trackers silencieux, abonnements échus. */
export interface WatchdogReader {
  /** Boîtiers affectés dont la dernière trame est plus ancienne que `before`. */
  silentTrackers(before: Date): Promise<Array<TrackerContext & { lastSeenAt: Date }>>
  /** Abonnements ACTIFS dont la date de fin est passée (`today` exclu). */
  expiredSubscriptions(
    today: string
  ): Promise<Array<{ id: string; reference: string; organizationId: string; endDate: string }>>
}

/** Contexte d'une commande boîtier (organisation, véhicule, type). */
export interface CommandContextReader {
  find(commandId: string): Promise<{
    organizationId: string
    deviceId: string | null
    vehicleId: string | null
    commandType: string | null
  } | null>
}

/** Lecture et suivi des événements et des alertes. */
export interface EventReader {
  listEvents(query: EventListQuery): Promise<EventListPage>
  listAlerts(query: AlertListQuery): Promise<AlertListPage>
  findAlert(alertId: string): Promise<AlertView | null>
  changeAlertStatus(alertId: string, change: AlertStatusChange): Promise<AlertView>
}

/**
 * Moteur de règles branché sur la chaîne des événements (migration 042).
 * Implémenté par `EvaluateRules` ; au mieux : ne lève jamais.
 */
export interface RuleEngineSink {
  /**
   * Événements tout juste ENREGISTRÉS (doublons exclus).
   * `tracker` : trames du boîtier — la coupure attend l'enregistrement des
   * positions (`afterPositions`) ; `schedule` : moteur des plages horaires —
   * la coupure est tentée tout de suite.
   */
  onEvents(input: {
    events: readonly { event: DetectedEvent; eventId: string }[]
    source: 'tracker' | 'schedule'
  }): Promise<void>
  /** Arrêt en cours ou qui vient de se terminer (règle « temps de stationnement »). */
  onStop(input: {
    organizationId: string
    vehicleId: string
    stoppedSince: Date
    minutes: number
    ended: boolean
    at: Date
  }): Promise<void>
  /**
   * Vitesses du lot (règle « vitesse de conduite ») : comparées à la limite
   * de la politique du Contrôle de vitesse choisie dans chaque règle.
   */
  onSpeed(input: {
    organizationId: string
    vehicleId: string
    samples: readonly { at: Date; speedKph: number; zoneIds: readonly string[] | null }[]
  }): Promise<void>
  /** Positions du lot enregistrées : les coupures en attente du véhicule sont retentées. */
  afterPositions(input: { vehicleId: string }): Promise<void>
}
