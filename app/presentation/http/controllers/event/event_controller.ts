import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { DomainError } from '#domain/kernel'
import { ALERT_LIST_DEFAULT_PER_PAGE } from '#domain/event/code_legacy/event/event_alert_statuses'
import { eventCatalogueByFamily } from '#domain/event/event_policy'
import {
  ChangeAlertStatus,
  ListAlerts,
  ListEvents,
} from '#application/event/use_cases/alert_use_cases'
import { LucidEventReader } from '#infrastructure/persistence/readers/event_reader'
import {
  changeAlertStatusValidator,
  listAlertsValidator,
  listEventsValidator,
} from '#presentation/http/validators/event/event_validators'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import { authorizePlatform } from '#presentation/http/support/platform_scope'
import { notFoundInScope } from '#presentation/http/support/tenant_resources'

/**
 * =========================================================================
 *  ÉVÉNEMENTS ET ALERTES — exploitant (routes `/admin/events`, `/admin/alerts`)
 * =========================================================================
 *
 * Toutes les organisations, filtre `organizationId` (comme les incidents).
 * Les événements et les alertes sont créés AUTOMATIQUEMENT par la chaîne
 * événement → alerte → incident : ces routes les consultent. Le suivi d'une
 * alerte (prise en compte, clôture…) est facultatif.
 */
@inject()
export default class EventController {
  constructor(
    private readonly listEvents: ListEvents,
    private readonly listAlerts: ListAlerts,
    private readonly changeStatus: ChangeAlertStatus,
    private readonly reader: LucidEventReader
  ) {}

  /** GET /admin/events/catalogue — les 36 événements du fichier Excel, par famille. */
  async catalogue(ctx: HttpContext) {
    await authorizePlatform(ctx)
    return ctx.response.ok({ data: eventCatalogueByFamily() })
  }

  /** GET /admin/events ?organizationId=&family=&type=&severity=&vehicleId=&incidentId=&from=&to=&page=&perPage= */
  async index(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const f = await ctx.request.validateUsing(listEventsValidator)
    const r = await this.listEvents.execute({
      organizationId: f.organizationId ?? null,
      family: f.family,
      type: f.type,
      severity: f.severity,
      vehicleId: f.vehicleId,
      incidentId: f.incidentId,
      from: f.from,
      to: f.to,
      page: f.page ?? 1,
      perPage: f.perPage ?? ALERT_LIST_DEFAULT_PER_PAGE,
    })
    if (!r.ok) return this.echec(ctx, r.error)
    return ctx.response.ok(r.value)
  }

  /** GET /admin/alerts ?organizationId=&status=&severity=&family=&type=&vehicleId=&incidentId=&page=&perPage= */
  async alerts(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const f = await ctx.request.validateUsing(listAlertsValidator)
    const r = await this.listAlerts.execute({
      organizationId: f.organizationId ?? null,
      status: f.status,
      severity: f.severity,
      family: f.family,
      type: f.type,
      vehicleId: f.vehicleId,
      incidentId: f.incidentId,
      page: f.page ?? 1,
      perPage: f.perPage ?? ALERT_LIST_DEFAULT_PER_PAGE,
    })
    if (!r.ok) return this.echec(ctx, r.error)
    return ctx.response.ok(r.value)
  }

  /** GET /admin/alerts/:id */
  async showAlert(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const alerte = await this.reader.findAlert(ctx.params.id)
    if (!alerte) return notFoundInScope(ctx, 'Alerte')
    return ctx.response.ok({ data: alerte })
  }

  /** PATCH /admin/alerts/:id/status — { status, note? } */
  async alertStatus(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const p = await ctx.request.validateUsing(changeAlertStatusValidator)
    const r = await this.changeStatus.execute({
      context: toExecutionContext(ctx),
      scopeOrganizationId: null,
      alertId: ctx.params.id,
      status: p.status,
      note: p.note,
    })
    if (!r.ok) return this.echec(ctx, r.error)
    return ctx.response.ok({ data: r.value })
  }

  private echec(ctx: HttpContext, error: DomainError) {
    return ctx.response.status(error.httpStatus).send({ error: error.toJSON() })
  }
}
