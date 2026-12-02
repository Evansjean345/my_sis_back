/**
 * ÉVÉNEMENTS — seuils de détection (référentiel en dur).
 *
 * Valeurs par défaut des détecteurs de `tracker_event_policy`. Elles sont
 * passées en paramètre aux fonctions de détection : un test ou un futur
 * réglage par client peut les remplacer sans toucher aux règles.
 */
/*
seuil de valeur par defaut des détecteurs d'évènements passées lié à un tracker
*/
export interface EventThresholds {
  /** Vitesse au-delà de laquelle le véhicule est en excès (km/h) : limitation générale. */
  readonly overspeedKph: number
  /** Vitesse sous laquelle le véhicule est considéré à l'arrêt (km/h). */
  readonly idleSpeedKph: number
  /** Arrêt prolongé : durée d'arrêt avant l'événement (minutes). */
  readonly prolongedStopMinutes: number
  /** Batterie véhicule faible : tension externe minimale (volts, véhicule 12 V). */
  readonly vehicleBatteryLowVolts: number
  /** Batterie faible, à défaut de tension : niveau de batterie du boîtier (%). */
  readonly trackerBatteryLowPct: number
  /** Tension d'alimentation anormale : plage normale (volts, véhicules 12 V et 24 V). */
  readonly minSupplyVolts: number
  readonly maxSupplyVolts: number
  /** GPS indisponible : durée sans position valide avant l'événement (minutes). */
  readonly gpsUnavailableMinutes: number
  /** Perte GSM : trame reçue avec ce retard (secondes) = trame stockée pendant une coupure réseau. */
  readonly gsmBacklogSeconds: number
  /** Tracker hors ligne : durée sans aucune trame (minutes). */
  readonly trackerOfflineMinutes: number
  /** Erreur de transmission : horodatage du boîtier en avance sur la réception (secondes). */
  readonly maxClockAheadSeconds: number
}

/*
seuils par défaut des détecteurs d'évènements
*/
export const DEFAULT_EVENT_THRESHOLDS: EventThresholds = {
  overspeedKph: 90, // limitation générale (même valeur que le moteur de règles)
  idleSpeedKph: 3,
  prolongedStopMinutes: 60,
  vehicleBatteryLowVolts: 11.5,
  trackerBatteryLowPct: 20,
  minSupplyVolts: 9,
  maxSupplyVolts: 32,
  gpsUnavailableMinutes: 30,
  gsmBacklogSeconds: 600,
  trackerOfflineMinutes: 30,
  maxClockAheadSeconds: 300,
}
