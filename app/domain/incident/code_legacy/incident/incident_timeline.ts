import type { IncidentStatus } from '#domain/incident/code_legacy/incident/incident_statuses'

/**
 * INCIDENTS — suivi du dossier (`incident_timeline`, migration 007).
 *
 *  comment        note libre du super administrateur (équipe SISBM)
 *  status_change  changement de statut (ancien → nouveau, résolution)
 *  assignment     affectation (réservé)
 *  attachment     pièce jointe (réservé)
 *  system         ligne écrite par la plateforme (ouverture, événement automatique…)
 */
/*
types de lignes du suivi d'un incident
timline pour les types d'inicdents
comment - note libre du super administrateur (équipe SISBM)
status_change - changement de statut (ancien → nouveau, résolution)
assignment - affectation (réservé)
attachment - pièce jointe (réservé)
system - ligne écrite par la plateforme (ouverture, événement automatique…)
*/
export const INCIDENT_TIMELINE_KINDS = [
  'comment',
  'status_change',
  'assignment',
  'attachment',
  'system',
] as const
export type IncidentTimelineKind = (typeof INCIDENT_TIMELINE_KINDS)[number]

/** Ligne du suivi, telle que l'API la renvoie (la plus ancienne d'abord). */
export interface IncidentTimelineEntry {
  readonly id: string
  readonly kind: IncidentTimelineKind
  readonly content: string | null
  readonly author: { readonly id: string; readonly fullName: string } | null
  readonly metadata: Readonly<Record<string, unknown>>
  readonly createdAt: string
}

/** Ligne à ajouter au suivi. */
export interface IncidentTimelineDraft {
  readonly kind: IncidentTimelineKind
  readonly content: string
  readonly authorId: string | null
  readonly metadata?: Readonly<Record<string, unknown>>
}

/** Métadonnées d'un changement de statut. */
export interface IncidentStatusChangeMetadata {
  readonly from: IncidentStatus
  readonly to: IncidentStatus
}
