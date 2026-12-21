/*
=========================================================================
 SCORE DE CONDUITE — critères et barème par défaut (référentiel en dur)
=========================================================================

Score d'un conducteur sur une période = 100 + Σ (points du critère × quantité),
borné entre 0 et 100. Les points sont SIGNÉS : négatif = malus, positif =
bonus, 0 = critère ignoré. Le barème est GLOBAL (table `driver_score_rules`,
migration 052) et modifiable par l'administration de la plateforme.

Quantités mesurées sur les trajets et événements attribués au conducteur
(véhicule affecté à la date du trajet / de l'événement) :

  3-a  trajets et excès de vitesse
         trip                 par trajet
         overspeed            par excès de vitesse (événement `overspeed`)
  3-b  temps de stationnement et nombre d'arrêts
         stop                 par arrêt (entre deux trajets du même jour)
         parking_hour         par heure de stationnement (durée de ces arrêts)
         parking_prolonged    par stationnement prolongé (événement `parking_duration`)
  3-c  dépassements d'horaires de travail / autorisés
         schedule_violation   par conduite hors horaires (événement `schedule_violation`)
  3-d  kilométrage
         distance_100km       par tranche de 100 km parcourus
  3-e  zones géographiques
         geofence_entry       par entrée de zone
         geofence_exit        par sortie de zone
         geofence_hour        par heure passée dans une zone
  3-f  points d'intérêt (sites)
         site_entry           par point d'intérêt atteint
         site_exit            par sortie d'un point d'intérêt
*/
export const DRIVER_SCORE_CRITERIA = [
  'trip',
  'overspeed',
  'stop',
  'parking_hour',
  'parking_prolonged',
  'schedule_violation',
  'distance_100km',
  'geofence_entry',
  'geofence_exit',
  'geofence_hour',
  'site_entry',
  'site_exit',
] as const
export type DriverScoreCriterion = (typeof DRIVER_SCORE_CRITERIA)[number]

/** Groupes affichés dans le barème (numérotation du cahier des charges). */
export const DRIVER_SCORE_GROUPS = [
  { key: 'trips', label: 'Trajets et excès de vitesse', criteria: ['trip', 'overspeed'] },
  {
    key: 'parking',
    label: "Stationnement et nombre d'arrêts",
    criteria: ['stop', 'parking_hour', 'parking_prolonged'],
  },
  { key: 'schedules', label: 'Horaires de travail', criteria: ['schedule_violation'] },
  { key: 'distance', label: 'Kilométrage', criteria: ['distance_100km'] },
  {
    key: 'zones',
    label: 'Zones géographiques',
    criteria: ['geofence_entry', 'geofence_exit', 'geofence_hour'],
  },
  { key: 'sites', label: "Points d'intérêt", criteria: ['site_entry', 'site_exit'] },
] as const satisfies ReadonlyArray<{
  key: string
  label: string
  criteria: readonly DriverScoreCriterion[]
}>

export const DRIVER_SCORE_CRITERION_LABELS: Record<
  DriverScoreCriterion,
  { label: string; unit: string }
> = {
  trip: { label: 'Trajet', unit: 'par trajet' },
  overspeed: { label: 'Excès de vitesse', unit: 'par excès' },
  stop: { label: 'Arrêt', unit: 'par arrêt' },
  parking_hour: { label: 'Temps de stationnement', unit: 'par heure' },
  parking_prolonged: { label: 'Stationnement prolongé', unit: 'par événement' },
  schedule_violation: { label: 'Conduite hors horaires', unit: 'par dépassement' },
  distance_100km: { label: 'Distance parcourue', unit: 'par tranche de 100 km' },
  geofence_entry: { label: 'Entrée de zone', unit: 'par entrée' },
  geofence_exit: { label: 'Sortie de zone', unit: 'par sortie' },
  geofence_hour: { label: 'Temps passé dans une zone', unit: 'par heure' },
  site_entry: { label: "Point d'intérêt atteint", unit: 'par arrivée' },
  site_exit: { label: "Sortie d'un point d'intérêt", unit: 'par départ' },
}

/** Barème par défaut — mêmes valeurs que la migration 052. */
export const DEFAULT_DRIVER_SCORE_POINTS: Record<DriverScoreCriterion, number> = {
  trip: 0,
  overspeed: -5,
  stop: 0,
  parking_hour: 0,
  parking_prolonged: -2,
  schedule_violation: -5,
  distance_100km: 1,
  geofence_entry: 0,
  geofence_exit: 0,
  geofence_hour: 0,
  site_entry: 1,
  site_exit: 0,
}

/** Points d'un critère : de −100 à +100 (contrainte `ck_driver_score_rules_points`). */
export const DRIVER_SCORE_POINTS_RANGE = { min: -100, max: 100 } as const

/** Types d'affectation d'un conducteur à un véhicule (migration 052). */
export const DRIVER_ASSIGNMENT_KINDS = ['principal', 'temporary'] as const
export type DriverAssignmentKind = (typeof DRIVER_ASSIGNMENT_KINDS)[number]
