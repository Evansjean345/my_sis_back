import {
  BusinessRuleViolation,
  Err,
  NotFoundError,
  Ok,
  type DomainError,
  type Result,
} from '#domain/kernel'
import type { AuditLogger, ExecutionContext, UseCase } from '#application/ports'
import type { IncidentRepository } from '#application/incident/ports'
import type { IncidentTimelineEntry } from '#domain/incident/code_legacy/incident/incident_timeline'
import { noteProblem } from '#domain/incident/incident_policy'

export interface AddIncidentNoteInput {
  context: ExecutionContext
  /** `null` : toutes les organisations (exploitant). */
  scopeOrganizationId: string | null
  incidentId: string
  content: string
}

/**
 * CAS D'USAGE — Ajouter une note au suivi d'un dossier (constat, appel au
 * client, intervention…). Un dossier clos n'en reçoit plus.
 */
export class AddIncidentNote implements UseCase<AddIncidentNoteInput, IncidentTimelineEntry> {
  constructor(
    private readonly incidents: IncidentRepository,
    private readonly audit: AuditLogger
  ) {}

  async execute(input: AddIncidentNoteInput): Promise<Result<IncidentTimelineEntry, DomainError>> {
    const dossier = await this.incidents.find(input.incidentId)
    if (
      !dossier ||
      (input.scopeOrganizationId !== null && dossier.organizationId !== input.scopeOrganizationId)
    ) {
      return Err(new NotFoundError('Incident', input.incidentId))
    }
    const probleme = noteProblem(dossier.status, input.content)
    if (probleme) {
      return Err(
        new BusinessRuleViolation('E_INVALID_INCIDENT_NOTE', probleme, { status: dossier.status })
      )
    }

    const ligne = await this.incidents.addTimelineEntry(dossier.id, {
      kind: 'comment',
      content: input.content.trim(),
      authorId: input.context.actorId,
    })
    await this.audit
      .record({
        context: { ...input.context, organizationId: dossier.organizationId },
        action: 'incident.note_added',
        resourceType: 'incident',
        resourceId: dossier.id,
        metadata: { reference: dossier.reference },
      })
      .catch(() => undefined)
    return Ok(ligne)
  }
}
