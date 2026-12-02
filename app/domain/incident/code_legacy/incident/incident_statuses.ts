/**
 * INCIDENTS — statuts du dossier (CHECK `ck_incidents_status`, migration 007).
 *
 *  open         ouvert, pas encore pris en charge
 *  in_progress  pris en charge (date de prise en charge renseignée)
 *  resolved     résolu : la résolution est obligatoire
 *  closed       clos : dossier archivé, plus aucun changement
 */
/*
Status de traitement d'un incident
ouvert : ouvert, pas encore pris en charge
en cours : pris en charge (date de prise en charge renseignée)
résolu : résolu : la résolution est obligatoire
clos : clos : dossier archivé, plus aucun changement
*/
export const INCIDENT_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number]

/** Dossiers encore à traiter (compteur « incidents ouverts »). */
/*
dossier de traitement d'un incident
*/
export const ACTIVE_INCIDENT_STATUSES = [
  'open',
  'in_progress',
] as const satisfies readonly IncidentStatus[]

/**
 * Machine à états. `resolved → in_progress` rouvre un dossier dont la
 * résolution s'avère insuffisante ; `closed` est définitif.
 */
/*
transition de résolution d'un incident
*/
export const INCIDENT_TRANSITIONS: Readonly<Record<IncidentStatus, readonly IncidentStatus[]>> = {
  open: ['in_progress', 'resolved', 'closed'],
  in_progress: ['resolved', 'closed'],
  resolved: ['in_progress', 'closed'],
  closed: [],
}

/** Statuts qui exigent un texte de résolution (ce qui a été fait, ou pourquoi on classe). */
/*
status de transition sur resolution d'un incident
*/
export const INCIDENT_STATUSES_REQUIRING_RESOLUTION = [
  'resolved',
  'closed',
] as const satisfies readonly IncidentStatus[]
