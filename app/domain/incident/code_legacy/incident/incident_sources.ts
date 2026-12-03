import type { IncidentStatus } from '#domain/incident/code_legacy/incident/incident_statuses'

/**
 * =========================================================================
 *  INCIDENTS — origine d'un dossier et vues de suivi
 * =========================================================================
 *
 * L'origine n'est pas une colonne : elle se déduit du dossier.
 *  client_report  déclaré pour le compte d'un client (nature + déclarant)
 *  sisbm_report   ouvert à la main par le super administrateur
 *  alert_center   ouvert automatiquement par la chaîne événement → alerte →
 *                 incident (aucun auteur, aucune validation)
 */
/*
origine d'un dossier d'incident (déduite, pas stockée)
*/
export const INCIDENT_SOURCES = ['client_report', 'sisbm_report', 'alert_center'] as const
export type IncidentSource = (typeof INCIDENT_SOURCES)[number]

/**
 * Vues de suivi de la liste (onglets « Qualification et suivi » de la
 * maquette), en statuts de l'API.
 */
/*
vues de suivi : à traiter, en traitement, terminés
*/
export const INCIDENT_PANELS = ['to_process', 'processing', 'completed'] as const
export type IncidentPanel = (typeof INCIDENT_PANELS)[number]

/*
statuts couverts par chaque vue de suivi
*/
export const INCIDENT_PANEL_STATUSES: Readonly<Record<IncidentPanel, readonly IncidentStatus[]>> = {
  to_process: ['open'],
  processing: ['in_progress'],
  completed: ['resolved', 'closed'],
}
