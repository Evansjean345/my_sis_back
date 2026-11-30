import type { EventType, RuleTrigger } from '#domain/policy/code_legacy/rule/rule_event_types'
import type { RuleOperator } from '#domain/policy/code_legacy/rule/rule_operators'

/**
 * =========================================================================
 *  RÈGLES — champs de condition (référentiel en dur)
 * =========================================================================
 *
 * Ce qu'une condition compare :
 *   speed         vitesse (km/h)
 *   speed_policy  politique de vitesse du client
 *   zone          zone géographique du client
 *   time          plage horaire « HH:MM-HH:MM »
 *   duration      durée (secondes)
 *   schedule      calendrier d'utilisation du client
 *   ignition      contact moteur
 *   vehicle       véhicule du client
 *   site          point d'intérêt du client (migration 036)
 *   parking_duration  temps de stationnement (minutes, migration 036)
 */
/*
moteur de règles pour le dashboard
vitesse de conduite - politique de vitesse - 
zone - temps - durée - horaire - 
vehicule - ignition(moteur) - vehicule - site - parking_duration
*/
export const RULE_FIELDS = [
  'speed',
  'speed_policy',
  'zone',
  'time',
  'duration',
  'schedule',
  'ignition',
  'vehicle',
  'site',
  'parking_duration',
] as const
export type RuleField = (typeof RULE_FIELDS)[number]

/*
moteur de règles et condition d'une règle via règle operator
*/
export const RULE_OPERATORS_BY_FIELD: Record<RuleField, readonly RuleOperator[]> = {
  //vitesse
  speed: ['gt', 'lt', 'eq', 'neq'],
  //politique de vitesse
  speed_policy: ['eq', 'neq'],
  // zone : égale ou différente de la zone sélectionnée (était ['eq'])
  zone: ['eq', 'neq'],
  time: ['in', 'outside'],
  duration: ['gt', 'lt', 'eq', 'neq'],
  // calendrier : égal ou différent du planning (était ['eq'])
  schedule: ['eq', 'neq'],
  ignition: ['eq', 'neq'],
  vehicle: ['eq', 'neq'],
  // site : un seul opérateur implicite (entrée / sortie du site choisi)
  site: ['eq'],
  parking_duration: ['eq', 'neq', 'lt', 'gt'],
}

/**
 * Condition de chacune des 7 règles : le champ comparé et les opérateurs
 * autorisés POUR CETTE RÈGLE (sous-ensemble de `RULE_OPERATORS_BY_FIELD`).
 *   1. vitesse de conduite       vitesse = / ≠ limitation générale (90 km/h)
 *   2. sortie de zone            zone = / ≠ zone sélectionnée
 *   3. entrée de zone            zone = / ≠ zone sélectionnée
 *   4. entrée de site            site sélectionné (opérateur implicite)
 *   5. sortie de site            site sélectionné (opérateur implicite)
 *   6. circulation hors horaire  planning = / ≠ planning de la gestion horaire
 *   7. temps de stationnement    durée = / ≠ / < / > durée saisie (minutes)
 */
export const RULE_CONDITIONS: Record<
  RuleTrigger,
  { field: RuleField; operators: readonly RuleOperator[] }
> = {
  overspeed: { field: 'speed', operators: ['eq', 'neq'] },
  geofence_exit: { field: 'zone', operators: ['eq', 'neq'] },
  geofence_entry: { field: 'zone', operators: ['eq', 'neq'] },
  site_entry: { field: 'site', operators: ['eq'] },
  site_exit: { field: 'site', operators: ['eq'] },
  schedule_violation: { field: 'schedule', operators: ['eq', 'neq'] },
  parking_duration: { field: 'parking_duration', operators: ['eq', 'neq', 'lt', 'gt'] },
}

/**
 * Champs acceptés par événement : ceux qui peuvent réellement le produire.
 * Un événement absent n'accepte aucune condition (la règle se déclenche à
 * chaque occurrence).
 */
export const EVENT_RULE_FIELDS: Partial<Record<EventType, readonly RuleField[]>> = {
  // overspeed: ['speed_policy'], — remplacé : comparaison à la limitation générale
  overspeed: ['speed'],
  geofence_exit: ['zone'],
  geofence_entry: ['zone'],
  site_entry: ['site'],
  site_exit: ['site'],
  schedule_violation: ['schedule'],
  parking_duration: ['parking_duration'],
}

/** Limitation générale de vitesse (km/h) : valeur de la règle « vitesse de conduite ». */
//limite générale d'une règle
export const GENERAL_SPEED_LIMIT_KPH = 90

/** Bornes d'un temps de stationnement (minutes) : 1 minute à 7 jours. */
//temps de stationnment soit 1 minutes à 7 jours
export const PARKING_DURATION_MIN_MINUTES = 1
export const PARKING_DURATION_MAX_MINUTES = 10_080

/** Format d'une valeur `time` : « HH:MM-HH:MM » (24 h). */
export const TIME_RANGE_PATTERN = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/
