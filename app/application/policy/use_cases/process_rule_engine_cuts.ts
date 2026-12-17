import type { Clock } from '#application/ports'
import type {
  PendingRuleCut,
  RuleCutStore,
  RuleEngineCommandIssuer,
} from '#application/policy/ports'
import { cutShouldWait } from '#domain/policy/rule_evaluation_policy'

export interface ProcessRuleEngineCutsInput {
  /** Un véhicule (après ses trames) ; absent : toutes les coupures en attente (balayage). */
  vehicleId?: string
}

export interface ProcessRuleEngineCutsOutput {
  issued: number
  waiting: number
  failed: number
  expired: number
}

/**
 * =========================================================================
 *  CAS D'USAGE — Coupures moteur demandées par les règles
 * =========================================================================
 *
 * Une coupure n'est JAMAIS forcée : elle passe par les cas d'usage de
 * commande moteur (motif, relais, garde-fou de vitesse CM-07 validé une seule
 * fois à la demande, une commande à la fois CM-09, interrupteur général
 * `IMMOBILIZATION_ENABLED`) et part aussitôt, sans double validation. Tant que le
 * véhicule roule, elle reste en attente et est retentée :
 *   - après chaque lot de trames du véhicule (positions enregistrées) ;
 *   - par le balayage périodique (`node ace sisbm:events:scan`).
 *
 * Issues :
 *   issued   commande créée et émise (ou moteur déjà coupé)
 *   waiting  véhicule en mouvement, commande déjà en cours, pas de position
 *   failed   refus définitif (relais absent, immobilisation désactivée…)
 *   expired  le véhicule ne s'est pas arrêté avant l'échéance
 */
export class ProcessRuleEngineCuts {
  constructor(
    private readonly store: RuleCutStore,
    private readonly issuer: RuleEngineCommandIssuer,
    private readonly clock: Clock
  ) {}

  async execute(input: ProcessRuleEngineCutsInput = {}): Promise<ProcessRuleEngineCutsOutput> {
    const out: ProcessRuleEngineCutsOutput = { issued: 0, waiting: 0, failed: 0, expired: 0 }
    const enAttente = await this.store.waiting(input.vehicleId)
    for (const cut of enAttente) {
      const issue = await this.traiter(cut)
      out[issue] += 1
    }
    return out
  }

  private async traiter(cut: PendingRuleCut): Promise<keyof ProcessRuleEngineCutsOutput> {
    const now = this.clock.now()
    if (cut.expiresAt.getTime() <= now.getTime()) {
      await this.store.resolve(cut.id, {
        status: 'expired',
        at: now,
        note: "Le véhicule ne s'est pas arrêté avant l'échéance : coupure abandonnée.",
      })
      return 'expired'
    }

    // Moteur déjà coupé (manuellement, par un calendrier ou une autre règle) : rien à envoyer.
    if (await this.store.engineAlreadyCut(cut.vehicleId)) {
      await this.store.resolve(cut.id, {
        status: 'issued',
        at: now,
        note: 'Moteur déjà coupé : aucune nouvelle commande.',
      })
      return 'issued'
    }

    const r = await this.issuer.cut({
      organizationId: cut.organizationId,
      vehicleId: cut.vehicleId,
      policyId: cut.policyId,
      reason: cut.reason,
    })

    if (r.commandId && r.errorCode === null) {
      await this.store.resolve(cut.id, { status: 'issued', at: now, commandId: r.commandId })
      return 'issued'
    }
    if (cutShouldWait(r.errorCode)) {
      await this.store.recordAttempt(cut.id, now, r.errorCode, r.errorMessage)
      return 'waiting'
    }
    await this.store.resolve(cut.id, {
      status: 'failed',
      at: now,
      commandId: r.commandId,
      errorCode: r.errorCode,
      errorMessage: r.errorMessage,
    })
    return 'failed'
  }
}
