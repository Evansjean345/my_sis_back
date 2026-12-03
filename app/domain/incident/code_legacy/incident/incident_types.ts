import type { IncidentCategory } from '#domain/incident/code_legacy/incident/incident_categories'
import type { IncidentSeverity } from '#domain/incident/code_legacy/incident/incident_severities'
import type { IncidentStatus } from '#domain/incident/code_legacy/incident/incident_statuses'
import type { IncidentDeclaration } from '#domain/incident/code_legacy/incident/incident_declarations'
import type {
  IncidentPanel,
  IncidentSource,
} from '#domain/incident/code_legacy/incident/incident_sources'

/**
 * =========================================================================
 *  INCIDENTS — interfaces (référentiel en dur)
 * =========================================================================
 */

/** Un dossier d'incident, tel que listé et affiché. */
export interface IncidentView {
  readonly id: string
  readonly organizationId: string
  readonly reference: string
  readonly vehicle: { readonly id: string; readonly registration: string } | null
  readonly category: IncidentCategory
  readonly severity: IncidentSeverity
  readonly status: IncidentStatus
  readonly title: string
  readonly description: string | null
  readonly occurredAt: string
  readonly openedAt: string
  readonly openedBy: { readonly id: string; readonly fullName: string } | null
  readonly acknowledgedAt: string | null
  readonly resolvedAt: string | null
  readonly closedAt: string | null
  readonly resolution: string | null
  /** Dossier déclaré pour le compte du client : nature du constat et déclarant. */
  readonly declaration: IncidentDeclaration | null
  /** Origine déduite : déclaration client, super administrateur ou alerte automatique. */
  readonly source: IncidentSource
}

/** Recherche de dossiers. `organizationId: null` : toutes les organisations (exploitant). */
export interface IncidentListQuery {
  readonly organizationId: string | null
  readonly status?: IncidentStatus
  readonly severity?: IncidentSeverity
  readonly category?: IncidentCategory
  readonly search?: string
  /** `true` : seulement les déclarations faites pour le client ; `false` : les autres. */
  readonly declared?: boolean
  readonly source?: IncidentSource
  /** Vue de suivi : à traiter, en traitement, terminés. */
  readonly panel?: IncidentPanel
  readonly vehicleId?: string
  /** Ouverture du dossier, jours inclus (AAAA-MM-JJ). */
  readonly from?: string
  readonly to?: string
  readonly page: number
  readonly perPage: number
}

export interface IncidentListPage {
  readonly data: IncidentView[]
  readonly meta: {
    readonly total: number
    readonly page: number
    readonly perPage: number
    /** Dossiers du périmètre par statut, indépendamment du filtre de statut. */
    readonly counts: Readonly<Record<IncidentStatus, number>>
    /** Dossiers du périmètre par origine, indépendamment des filtres d'origine et de statut. */
    readonly sources: Readonly<Record<IncidentSource, number>>
  }
}

/** Ouverture d'un dossier. */
export interface IncidentDraft {
  readonly organizationId: string
  readonly vehicleId: string | null
  readonly category: IncidentCategory
  readonly severity: IncidentSeverity
  readonly title: string
  readonly description: string | null
  readonly occurredAt: Date
  /** Déclaration pour le compte du client (absent : dossier ouvert par l'exploitant). */
  readonly declaration?: IncidentDeclaration | null
}

/** Changement de statut, avec les dates qu'il renseigne. */
export interface IncidentStatusChange {
  readonly status: IncidentStatus
  readonly resolution: string | null
  readonly actorId: string | null
  readonly at: Date
}
