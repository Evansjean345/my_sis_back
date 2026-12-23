import { BusinessRuleViolation, Err, Ok, type DomainError, type Result } from '#domain/kernel'
import type { AuditLogger, Clock, ExecutionContext, UseCase } from '#application/ports'
import type { EventReportReader, EventReportRenderer } from '#application/report/ports'
import {
  EVENT_REPORT_CONTENT_TYPES,
  EVENT_REPORT_MAX_ROWS,
  EVENT_REPORT_PREVIEW_ROWS,
  type EventReportFormat,
} from '#domain/report/code_legacy/report/event_report'
import { type EventReportColumn } from '#domain/report/event_report_columns'
import {
  eventReportCell,
  eventReportFileName,
  eventReportFilterLines,
  eventReportHeaders,
  resolveEventReport,
  type EventReportRequest,
  type EventReportTotals,
  type ResolvedEventReport,
} from '#domain/report/event_report_policy'

/**
 * =========================================================================
 *  CAS D'USAGE — Rapports d'événements (aperçu et export)
 * =========================================================================
 *
 * Le périmètre vient de l'appelant : organisation du client (routes client) ou
 * choix de l'exploitant (routes admin, `null` : toutes les organisations).
 * Lecture seule de la table `events` ; un export est tracé dans le journal
 * d'audit (`report.created`), ce qui produit l'événement système « Création
 * d'un rapport ».
 */

export interface EventReportInput {
  /** Périmètre décidé par la présentation (jamais par la demande d'un client). */
  organizationId: string | null
  request: EventReportRequest
}

/** Résout la demande et vérifie que les véhicules sont dans le périmètre. */
async function preparer(
  reader: EventReportReader,
  input: EventReportInput
): Promise<Result<{ report: ResolvedEventReport; filterLines: string[] }, DomainError>> {
  const resolu = resolveEventReport(input.request, input.organizationId)
  if (!resolu.ok) return resolu
  const report = resolu.value

  const demandes = report.criteria.vehicleIds
  const trouves = demandes.length
    ? await reader.vehiclesInScope(input.organizationId, demandes)
    : []
  if (trouves.length !== demandes.length) {
    return Err(
      new BusinessRuleViolation(
        'E_INVALID_EVENT_REPORT',
        "Un des véhicules choisis n'existe pas ou n'appartient pas à ce client.",
        { field: 'vehicleIds' }
      )
    )
  }
  const organizationName = input.organizationId
    ? await reader.organizationName(input.organizationId)
    : null
  const filterLines = eventReportFilterLines(report, {
    organizationName,
    vehicleRegistrations: trouves.map((v) => v.registration),
  })
  return Ok({ report, filterLines })
}

export interface EventReportPreview {
  title: string
  filterLines: string[]
  columns: Array<{ key: EventReportColumn; label: string }>
  /** Premières lignes, en texte lisible. */
  rows: string[][]
  totals: EventReportTotals
  /** Lignes exportables selon le format (au-delà : les plus récentes seulement). */
  maxRows: Record<EventReportFormat, number>
}

/** Aperçu : volumes et premières lignes, avant l'export. */
export class PreviewEventReport implements UseCase<EventReportInput, EventReportPreview> {
  constructor(private readonly reader: EventReportReader) {}

  async execute(input: EventReportInput): Promise<Result<EventReportPreview, DomainError>> {
    const prepare = await preparer(this.reader, input)
    if (!prepare.ok) return prepare
    const { report, filterLines } = prepare.value
    const [totals, lignes] = await Promise.all([
      this.reader.totals(report.criteria),
      this.reader.rows(report.criteria, EVENT_REPORT_PREVIEW_ROWS),
    ])
    const headers = eventReportHeaders(report.columns)
    return Ok({
      title: report.title,
      filterLines,
      columns: report.columns.map((key, i) => ({ key, label: headers[i] })),
      rows: lignes.map((l) => report.columns.map((c) => eventReportCell(l, c).texte)),
      totals,
      maxRows: { ...EVENT_REPORT_MAX_ROWS },
    })
  }
}

export interface EventReportExportInput extends EventReportInput {
  context: ExecutionContext
}

export interface EventReportFile {
  fileName: string
  contentType: string
  body: Buffer
  rows: number
  total: number
  truncated: boolean
}

/** Export : fichier Excel ou PDF, tracé dans le journal d'audit. */
export class ExportEventReport implements UseCase<EventReportExportInput, EventReportFile> {
  private readonly renderers: Map<EventReportFormat, EventReportRenderer>

  constructor(
    private readonly reader: EventReportReader,
    renderers: readonly EventReportRenderer[],
    private readonly audit: AuditLogger,
    private readonly clock: Clock
  ) {
    this.renderers = new Map(renderers.map((r) => [r.format, r]))
  }

  async execute(input: EventReportExportInput): Promise<Result<EventReportFile, DomainError>> {
    const prepare = await preparer(this.reader, input)
    if (!prepare.ok) return prepare
    const { report, filterLines } = prepare.value

    const renderer = this.renderers.get(report.format)
    if (!renderer) {
      return Err(
        new BusinessRuleViolation('E_INVALID_EVENT_REPORT', 'Format indisponible.', {
          field: 'format',
        })
      )
    }

    const limite = EVENT_REPORT_MAX_ROWS[report.format]
    const totals = await this.reader.totals(report.criteria)
    const rows = await this.reader.rows(report.criteria, limite)
    const truncated = totals.total > rows.length
    const body = await renderer.render({
      report,
      filterLines,
      rows,
      totals,
      truncated,
      generatedAt: this.clock.now(),
    })
    const fileName = eventReportFileName(report)

    // Traçabilité : « Création d'un rapport » (événement système report_created).
    await this.audit.record({
      context: {
        ...input.context,
        organizationId: input.organizationId ?? input.context.organizationId,
      },
      action: 'report.created',
      resourceType: 'report',
      metadata: {
        kind: report.kind,
        template: report.template,
        format: report.format,
        from: report.criteria.from.toISOString(),
        to: report.criteria.to.toISOString(),
        organizationId: input.organizationId,
        types: report.criteria.types,
        families: report.criteria.families,
        severities: report.criteria.severities,
        vehicleIds: report.criteria.vehicleIds,
        columns: report.columns,
        rows: rows.length,
        total: totals.total,
        fileName,
      },
    })

    return Ok({
      fileName,
      contentType: EVENT_REPORT_CONTENT_TYPES[report.format],
      body,
      rows: rows.length,
      total: totals.total,
      truncated,
    })
  }
}
