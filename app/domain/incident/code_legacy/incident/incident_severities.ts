/**
 * INCIDENTS — gravité (CHECK `ck_incidents_severity`, migration 007).
 */
/*
sévérité d'un incident : `info`, `warning` ou `critical`
*/
export const INCIDENT_SEVERITIES = ['info', 'warning', 'critical'] as const
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number]
