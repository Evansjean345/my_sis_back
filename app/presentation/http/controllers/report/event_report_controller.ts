import type { HttpContext } from '@adonisjs/core/http'
import type { DomainError } from '#domain/kernel'
import { eventReportOptions, type EventReportRequest } from '#domain/report/event_report_policy'
import {
  ExportEventReport,
  PreviewEventReport,
} from '#application/report/use_cases/event_report_use_cases'
import { LucidAuditLogger } from '#infrastructure/persistence/audit_logger'
import { LucidEventReportReader } from '#infrastructure/persistence/readers/event_report_reader'
import { ExcelEventReportRenderer } from '#infrastructure/reports/excel_event_report_renderer'
import { PdfEventReportRenderer } from '#infrastructure/reports/pdf_event_report_renderer'
import { SystemClock } from '#infrastructure/services/clock'
import {
  adminEventReportValidator,
  eventReportValidator,
} from '#presentation/http/validators/report/event_report_validators'
import { authorize } from '#presentation/http/support/authorize'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import { authorizePlatform, ownScope } from '#presentation/http/support/platform_scope'

/**
 * =========================================================================
 *  RAPPORTS D'ÉVÉNEMENTS — export des événements survenus sur la plateforme
 * =========================================================================
 *
 *   client      /reports/events/*         son organisation (`report:read`)
 *   exploitant  /admin/reports/events/*   toutes les organisations ou une seule
 *
 * Rapport STANDARD (modèle prédéfini) ou PERSONNALISÉ (événements, gravité,
 * véhicules, colonnes), en Excel ou en PDF. Lecture seule ; un export est
 * tracé (`report.created` → événement système « Création d'un rapport »).
 */
export default class EventReportController {
  private readonly reader = new LucidEventReportReader()

  /** GET /reports/events/options */
  async options(ctx: HttpContext) {
    await authorize(ctx, 'viewReports')
    return ctx.response.ok({ data: eventReportOptions() })
  }

  /** GET /admin/reports/events/options */
  async optionsAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    return ctx.response.ok({ data: eventReportOptions() })
  }

  /** POST /reports/events/preview */
  async preview(ctx: HttpContext) {
    await authorize(ctx, 'viewReports')
    const f = await ctx.request.validateUsing(eventReportValidator)
    return this.apercu(ctx, ownScope(ctx).organizationId, f)
  }

  /** POST /admin/reports/events/preview */
  async previewAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const f = await ctx.request.validateUsing(adminEventReportValidator)
    return this.apercu(ctx, f.organizationId ?? null, f)
  }

  /** POST /reports/events/export — fichier Excel ou PDF. */
  async export(ctx: HttpContext) {
    await authorize(ctx, 'exportReports')
    const f = await ctx.request.validateUsing(eventReportValidator)
    return this.exporter(ctx, ownScope(ctx).organizationId, f)
  }

  /** POST /admin/reports/events/export */
  async exportAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const f = await ctx.request.validateUsing(adminEventReportValidator)
    return this.exporter(ctx, f.organizationId ?? null, f)
  }

  // -------------------------------------------------------------------------

  private async apercu(ctx: HttpContext, organizationId: string | null, f: Demande) {
    const r = await new PreviewEventReport(this.reader).execute({
      organizationId,
      request: demande(f),
    })
    if (!r.ok) return this.echec(ctx, r.error)
    return ctx.response.ok({ data: r.value })
  }

  private async exporter(ctx: HttpContext, organizationId: string | null, f: Demande) {
    const r = await new ExportEventReport(
      this.reader,
      [new ExcelEventReportRenderer(), new PdfEventReportRenderer()],
      new LucidAuditLogger(),
      new SystemClock()
    ).execute({ organizationId, request: demande(f), context: toExecutionContext(ctx) })
    if (!r.ok) return this.echec(ctx, r.error)
    const fichier = r.value
    ctx.response.header('Content-Type', fichier.contentType)
    ctx.response.header('Content-Disposition', `attachment; filename="${fichier.fileName}"`)
    ctx.response.header('Cache-Control', 'no-store')
    // Volumes du rapport (lus par l'écran pour prévenir d'un export partiel).
    ctx.response.header('X-Report-Rows', String(fichier.rows))
    ctx.response.header('X-Report-Total', String(fichier.total))
    ctx.response.header(
      'Access-Control-Expose-Headers',
      'Content-Disposition, X-Report-Rows, X-Report-Total'
    )
    return ctx.response.send(fichier.body)
  }

  private echec(ctx: HttpContext, error: DomainError) {
    return ctx.response.status(error.httpStatus).send({ error: error.toJSON() })
  }
}

interface Demande {
  kind: 'standard' | 'custom'
  template?: string
  from: string
  to: string
  format?: string
  types?: string[]
  families?: string[]
  severities?: string[]
  vehicleIds?: string[]
  columns?: string[]
}

/** Jours AAAA-MM-JJ → bornes incluses (00:00:00 → 23:59:59.999, heure d'Abidjan = UTC). */
function demande(f: Demande): EventReportRequest {
  return {
    kind: f.kind,
    template: f.template,
    from: new Date(`${f.from}T00:00:00.000Z`),
    to: new Date(`${f.to}T23:59:59.999Z`),
    format: f.format,
    types: f.types,
    families: f.families,
    severities: f.severities,
    vehicleIds: f.vehicleIds,
    columns: f.columns,
  }
}
