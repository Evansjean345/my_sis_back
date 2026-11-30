/**
 * =========================================================================
 *  RÈGLES — événements déclencheurs (référentiel en dur)
 * =========================================================================
 *
 * Événements GPS normalisés qui déclenchent une règle. Même liste que la
 * contrainte `ck_policies_trigger` (migration 034) et le tableau de bord.
 *
 * Retirés (migration 034) : `towing` (remorquage), `tamper` (sabotage du
 * boîtier), `harsh_driving` (conduite brutale).
 */
/*
Types d'évènements pour définir dans système de SISBM
*/
export const EVENT_TYPES = [
  'overspeed', // excès de vitesse
  'geofence_exit', // sortie de zone
  'geofence_entry', // entrée en zone
  'schedule_violation', // circulation hors horaires
  'power_cut', // coupure d'alimentation
  'disconnection', // perte de connexion
  'sos', // bouton SOS
  'jamming', // brouillage GPS / GSM
  'engine_start', // démarrage moteur
  'engine_stop', // arrêt moteur
  'site_entry', // entrée de site (point d'intérêt) — migration 036
  'site_exit', // sortie de site (point d'intérêt) — migration 036
  'parking_duration', // temps de stationnement — migration 036
] as const
export type EventType = (typeof EVENT_TYPES)[number]

/**
 * Les 7 règles configurables dans le moteur de règles (formulaire et API),
 * dans l'ordre d'affichage :
 *   1. vitesse de conduite        (`overspeed`)
 *   2. sortie de zone             (`geofence_exit`)
 *   3. entrée de zone             (`geofence_entry`)
 *   4. entrée de site             (`site_entry`)
 *   5. sortie de site             (`site_exit`)
 *   6. circulation hors horaire   (`schedule_violation`)
 *   7. temps de stationnement     (`parking_duration`)
 * Les autres événements (SOS, brouillage…) restent gérés dans le code.
 */
export const RULE_TRIGGERS = [
  'overspeed',
  'geofence_exit',
  'geofence_entry',
  'site_entry',
  'site_exit',
  'schedule_violation',
  'parking_duration',
] as const satisfies readonly EventType[]
export type RuleTrigger = (typeof RULE_TRIGGERS)[number]

/**
 * Événements toujours notifiés par push seul (masqués des formulaires de
 * règle) : pas de SMS ni d'e-mail pour eux.
 */
/*
évènements notifier pour une push notification
*/
export const PUSH_ONLY_EVENT_TYPES: readonly EventType[] = [
  'sos',
  'jamming',
  'engine_stop',
  'disconnection',
]
