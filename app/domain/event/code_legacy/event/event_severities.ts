/**
 * ÉVÉNEMENTS — gravité (CHECK `ck_events_severity`, `ck_alerts_severity`,
 * `ck_incidents_severity`, migration 007).
 */
/*
gravité d'un évènement, d'une alerte et d'un incident
*/
export const EVENT_SEVERITIES = ['info', 'warning', 'critical'] as const
export type EventSeverity = (typeof EVENT_SEVERITIES)[number]
