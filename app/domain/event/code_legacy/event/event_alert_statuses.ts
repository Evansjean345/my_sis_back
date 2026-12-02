/**
 * ALERTES — statuts (CHECK `ck_alerts_status`, migration 007).
 *
 *  new             créée automatiquement, pas encore vue
 *  acknowledged    vue (prise en compte)
 *  resolved        situation revenue à la normale (automatiquement ou à la main)
 *  closed          archivée
 *  false_positive  écartée : ce n'était pas un vrai problème
 *
 * Une alerte OUVERTE (`new` ou `acknowledged`) absorbe les répétitions du même
 * événement sur le même sujet : `occurrences` augmente, pas de nouvelle alerte.
 */
/*
statuts d'une alerte
nouvelle alerte, reconnue, résolue, fermée, fausse alerte
*/
export const ALERT_STATUSES = [
  'new',
  'acknowledged',
  'resolved',
  'closed',
  'false_positive',
] as const
export type AlertStatus = (typeof ALERT_STATUSES)[number]

/** Alertes encore ouvertes. */
/*
statuts d'alerte ouverte
*/
export const OPEN_ALERT_STATUSES = ['new', 'acknowledged'] as const satisfies readonly AlertStatus[]

/** Changements de statut permis (les statuts finaux ne bougent plus). */
/*
changements de status d'une alerte
*/
export const ALERT_TRANSITIONS: Readonly<Record<AlertStatus, readonly AlertStatus[]>> = {
  new: ['acknowledged', 'resolved', 'closed', 'false_positive'],
  acknowledged: ['resolved', 'closed', 'false_positive'],
  resolved: ['closed'],
  closed: [],
  false_positive: [],
}

/** Note de résolution des alertes résolues automatiquement. */
/*
notes de resolution d'une alerte resolue automatiquement
*/
export const AUTO_RESOLUTION_NOTE = 'Résolue automatiquement : situation revenue à la normale.'

export const ALERT_LIST_DEFAULT_PER_PAGE = 25
export const ALERT_LIST_MAX_PER_PAGE = 100
