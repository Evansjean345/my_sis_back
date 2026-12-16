import type {
  EventReportCriteria,
  EventReportRow,
  EventReportTotals,
  ResolvedEventReport,
} from '#domain/report/event_report_policy'
import type { EventReportFormat } from '#domain/report/code_legacy/report/event_report'

/**
 * =========================================================================
 *  RAPPORTS D'ÉVÉNEMENTS — ports
 * =========================================================================
 */

/** Lecture des événements d'un rapport (table `events`, lecture seule). */
export interface EventReportReader {
  /** Volumes sur toute la période (par famille, par gravité). */
  totals(criteria: EventReportCriteria): Promise<EventReportTotals>
  /** Lignes, de la plus récente à la plus ancienne, `limit` au plus. */
  rows(criteria: EventReportCriteria, limit: number): Promise<EventReportRow[]>
  /**
   * Véhicules demandés qui existent DANS le périmètre (`organizationId`,
   * `null` : tous) : un client ne cible jamais le véhicule d'un autre.
   */
  vehiclesInScope(
    organizationId: string | null,
    vehicleIds: readonly string[]
  ): Promise<Array<{ id: string; registration: string }>>
  /** Nom de l'organisation (en-tête du rapport). */
  organizationName(organizationId: string): Promise<string | null>
}

/** Document à mettre en forme (Excel ou PDF). */
export interface EventReportDocument {
  report: ResolvedEventReport
  /** Lignes descriptives des filtres. */
  filterLines: string[]
  rows: EventReportRow[]
  totals: EventReportTotals
  /** Plus d'événements que le format n'en accepte : seules les plus récentes sont exportées. */
  truncated: boolean
  generatedAt: Date
}

/** Mise en forme d'un rapport dans un format de fichier. */
export interface EventReportRenderer {
  readonly format: EventReportFormat
  render(document: EventReportDocument): Promise<Buffer>
}
