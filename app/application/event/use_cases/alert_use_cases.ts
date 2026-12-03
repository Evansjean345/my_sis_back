import {
  BusinessRuleViolation,
  Err,
  NotFoundError,
  Ok,
  type DomainError,
  type Result,
} from '#domain/kernel'
import type { Clock, ExecutionContext, UseCase } from '#application/ports'
import type { EventReader } from '#application/event/ports'
import type { AlertStatus } from '#domain/event/code_legacy/event/event_alert_statuses'
import type {
  AlertListPage,
  AlertListQuery,
  AlertView,
  EventListPage,
  EventListQuery,
} from '#domain/event/code_legacy/event/event_types'
import { alertStatusProblem } from '#domain/event/event_policy'

/** CAS D'USAGE — Journal des événements (filtres : organisation, famille, type, véhicule, période). */
/*
Cas d'usage pour lecture des évènenements
*/
export class ListEvents implements UseCase<EventListQuery, EventListPage> {
  constructor(private readonly reader: EventReader) {}
  async execute(query: EventListQuery): Promise<Result<EventListPage, DomainError>> {
    return Ok(await this.reader.listEvents(query))
  }
}

/** CAS D'USAGE — Alertes (filtres : organisation, statut, gravité, famille, type, véhicule, incident). */
/*
cas d'usage pour lecture des alertes
*/
export class ListAlerts implements UseCase<AlertListQuery, AlertListPage> {
  constructor(private readonly reader: EventReader) {}
  async execute(query: AlertListQuery): Promise<Result<AlertListPage, DomainError>> {
    return Ok(await this.reader.listAlerts(query))
  }
}

/*
changement de statut d'une alerte
*/
export interface ChangeAlertStatusInput {
  context: ExecutionContext
  /** `null` : toutes les organisations (exploitant). */
  scopeOrganizationId: string | null
  alertId: string
  status: AlertStatus
  note?: string | null
}

/**
 * CAS D'USAGE — Suivi d'une alerte (prise en compte, résolution, clôture,
 * faux positif). Facultatif : les alertes sont créées et résolues
 * automatiquement ; ce suivi sert seulement à les archiver.
 */
/*
changement de statut d'une alerte
*/
export class ChangeAlertStatus implements UseCase<ChangeAlertStatusInput, AlertView> {
  constructor(
    private readonly reader: EventReader,
    private readonly clock: Clock
  ) {}

  async execute(input: ChangeAlertStatusInput): Promise<Result<AlertView, DomainError>> {
    const alerte = await this.reader.findAlert(input.alertId)
    if (
      !alerte ||
      (input.scopeOrganizationId !== null && alerte.organizationId !== input.scopeOrganizationId)
    ) {
      return Err(new NotFoundError('Alerte', input.alertId))
    }
    //fonction de résolution du statut d'une alerte
    const probleme = alertStatusProblem(alerte.status, input.status)
    if (probleme) {
      return Err(
        new BusinessRuleViolation('E_INVALID_ALERT_TRANSITION', probleme, {
          from: alerte.status,
          to: input.status,
        })
      )
    }
    return Ok(
      await this.reader.changeAlertStatus(input.alertId, {
        status: input.status,
        note: input.note?.trim() || null,
        actorId: input.context.actorId,
        at: this.clock.now(),
      })
    )
  }
}
