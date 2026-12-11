/**
 * ÉVÉNEMENTS — familles (fichier « LISTE DES ÉVÉNEMENTS SISBM CORE », MAJ du 29/11).
 */
/*
familles d'évènements de la plateforme SISBM
sécurité - conduite - moteur - technique - système
*/
/*
types d'évènements de la plateforme SISBM
security
driving
engine
technical
system
*/
export const EVENT_FAMILIES = [
  'security', // événements de sécurité
  'driving', // événements de conduite
  'engine', // événements moteur
  'technical', // événements techniques
  'system', // événements système
] as const
export type EventFamily = (typeof EVENT_FAMILIES)[number]

/** Libellés affichés (mêmes intitulés que le fichier Excel). */
/*
label d'évènements affichés dans la plateforme SISBM CORE
*/
export const EVENT_FAMILY_LABELS: Readonly<Record<EventFamily, string>> = {
  security: 'Événements de sécurité',
  driving: 'Événements de conduite',
  engine: 'Événements moteur',
  technical: 'Événements techniques',
  system: 'Événements système',
}
