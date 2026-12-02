/**
 * INCIDENTS — catégories (CHECK `ck_incidents_category`, migration 007).
 */
/*
catégorie d'un incdient 
vol ,
accident 
panne
exècs de vitesse
utilisation non autorisée
violation de géorepérage
problème de dispositif
autre
*/
export const INCIDENT_CATEGORIES = [
  'theft',
  'accident',
  'breakdown',
  'speeding',
  'unauthorized_use',
  'geofence_breach',
  'device_issue',
  'other',
] as const
export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number]
