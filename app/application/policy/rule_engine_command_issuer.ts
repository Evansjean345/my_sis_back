import type { ExecutionContext } from '#application/ports'
import type { RuleEngineCommandIssuer } from '#application/policy/ports'
import type { RequestImmobilization } from '#application/security/use_cases/request_immobilization'
import type { DispatchEngineCommand } from '#application/security/use_cases/dispatch_engine_command'
import type { CancelEngineCommand } from '#application/security/use_cases/cancel_engine_command'
import { DISPATCH_FAILED_CODE } from '#domain/scheduling/code_legacy/schedule/schedule_enforcement'

/**
 * =========================================================================
 *  ÉMETTEUR DE COUPURES — au nom du moteur de règles
 * =========================================================================
 *
 * Même chemin que le moteur de planification — une seule validation, puis
 * l'envoi aussitôt, aucune double validation :
 *
 *   RequestImmobilization   (motif, relais, CM-07, CM-09)
 *     → DispatchEngineCommand (interrupteur général, envoi flespi)
 *
 * Acteur `policy`, origine `policy`, `policy_id` renseigné : l'audit et
 * l'historique des commandes disent quelle règle a coupé le moteur. Le moteur
 * de planification ne rétablit jamais une coupure d'origine `policy`.
 *
 * Si l'émission échoue AVANT l'envoi, la commande créée est annulée : une
 * commande `approved` orpheline bloquerait le boîtier (CM-09).
 */
export class UseCaseRuleEngineCommandIssuer implements RuleEngineCommandIssuer {
  constructor(
    private readonly immobilize: RequestImmobilization,
    private readonly dispatch: DispatchEngineCommand,
    private readonly cancel: CancelEngineCommand
  ) {}

  async cut(input: Parameters<RuleEngineCommandIssuer['cut']>[0]) {
    const context: ExecutionContext = {
      actorId: null,
      actorType: 'policy',
      organizationId: input.organizationId,
      requestId: `rule-engine:${input.policyId}:${input.vehicleId}`,
    }

    const demande = await this.immobilize.execute({
      context,
      vehicleId: input.vehicleId,
      reason: input.reason,
      origin: 'policy',
      policyId: input.policyId,
    })
    if (!demande.ok) {
      return {
        commandId: null,
        status: null,
        errorCode: demande.error.code,
        errorMessage: demande.error.message,
      }
    }

    const commandId = demande.value.commandId
    const envoi = await this.dispatch.execute({ context, commandId })
    if (envoi.ok) {
      return {
        commandId,
        status: envoi.value.status,
        // `failed` : la passerelle a refusé ou n'a pas répondu (motif sur la commande).
        errorCode: envoi.value.status === 'failed' ? DISPATCH_FAILED_CODE : null,
        errorMessage:
          envoi.value.status === 'failed' ? 'La passerelle a refusé la commande.' : null,
      }
    }

    // Échec avant l'envoi (interrupteur général, boîtier non rattaché…) : on libère le boîtier.
    await this.cancel.execute({
      context,
      commandId,
      note: `Émission impossible (${envoi.error.code}) : commande retirée par le moteur de règles`,
    })
    return {
      commandId: null,
      status: 'cancelled',
      errorCode: envoi.error.code,
      errorMessage: envoi.error.message,
    }
  }
}
