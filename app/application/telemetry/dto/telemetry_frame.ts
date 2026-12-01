/**
 * =========================================================================
 *  TRAME NORMALISÉE — la frontière avec Flespi
 * =========================================================================
 *
 * Format NEUTRE, indépendant du fournisseur. C'est ici que s'arrête la
 * connaissance de Flespi : au-delà, plus aucun fichier ne sait que
 * `position.latitude` ou `engine.ignition.status` existent.
 *
 * Le jour où SISBM ajoute un second fournisseur — ou passe en connexion
 * directe des boîtiers — on écrit un second analyseur et rien d'autre ne bouge.
 */
export interface TelemetryFrame {
  /** Identifiant du boîtier tel que transmis (IMEI). */
  ident: string
  /** Clé d'idempotence de la trame côté source. */
  externalId: string
  /** Horodatage du BOÎTIER — le fait métier. */
  recordedAt: Date
  /** Horodatage de RÉCEPTION plateforme — révèle le Store & Forward. */
  receivedAt: Date

  latitude: number
  longitude: number
  altitudeM: number | null
  speedKph: number
  headingDeg: number | null

  satellites: number | null
  hdop: number | null
  isValidFix: boolean

  ignition: boolean | null
  movement: boolean | null
  engineBlocked: boolean | null

  gsmSignal: number | null
  batteryPct: number | null
  externalVoltageV: number | null

  /**
   * Alarmes et événements signalés par le boîtier (gestion des événements).
   * Facultatif : un analyseur qui ne les connaît pas laisse le champ absent.
   */
  alarms?: TrackerAlarms
  /** Réseau GSM (opérateur, cellule). */
  gsm?: { mcc: number | null; mnc: number | null; cellId: number | null; lac: number | null }

  /** Trame brute conservée pour le rejeu et le diagnostic. */
  raw: Record<string, unknown>
}

/** Alarmes du boîtier : `true` levée, `false` retombée, `null` non transmise. */
export interface TrackerAlarms {
  /** Coupure de l'alimentation principale. */
  powerCut: boolean | null
  /** Arrêt / déconnexion du boîtier. */
  shutdown: boolean | null
  /** Excès de vitesse détecté par le boîtier. */
  overspeed: boolean | null
  /** Antenne GPS coupée. */
  gpsAntennaCut: boolean | null
  /** Vibration (non utilisée par les événements du fichier Excel, conservée). */
  vibration: boolean | null
  /** Mouvement détecté par le boîtier. */
  movement: boolean | null
}
