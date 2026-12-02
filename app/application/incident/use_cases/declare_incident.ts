import type { DomainError, Result } from '#domain/kernel'
import type { Clock, ExecutionContext, UseCase } from '#application/ports'
import type { IncidentDeclarationInput } from '#domain/incident/code_legacy/incident/incident_declarations'
import type { IncidentView } from '#domain/incident/code_legacy/incident/incident_types'
import { declarationDraft } from '#domain/incident/incident_policy'
import type { OpenIncident } from '#application/incident/use_cases/open_incident'

export interface DeclareIncidentInput {
  context: ExecutionContext
  declaration: IncidentDeclarationInput
}

/**
 * CAS D'USAGE — Déclarer un incident pour le compte d'un client.
 *
 * Le super administrateur saisit, depuis l'espace client, ce que le client a
 * constaté : véhicule, date, nature du constat, description et déclarant. Le
 * domaine en déduit le dossier (titre, catégorie, gravité), qui s'ouvre comme
 * les autres : référence, suivi, audit (véhicule du client obligatoire).
 */
export class DeclareIncident implements UseCase<DeclareIncidentInput, IncidentView> {
  constructor(
    private readonly open: OpenIncident,
    private readonly clock: Clock
  ) {}

  async execute(input: DeclareIncidentInput): Promise<Result<IncidentView, DomainError>> {
    const draft = declarationDraft(input.declaration, this.clock.now())
    if (!draft.ok) return draft
    return this.open.execute({ context: input.context, draft: draft.value })
  }
}
