import type { SelectedProfile } from '#domain/notification/rule_alert_message'
import type { RuleTrigger } from '#domain/policy/code_legacy/rule/rule_event_types'
import type {
  RuleActionPlan,
  RuleActionResult,
  RuleCutStatus,
  RuleExecutionContext,
  RuleForEvaluation,
  SpeedPolicyForRule,
} from '#domain/policy/code_legacy/rule/rule_execution'

/**
 * =========================================================================
 *  PORTS — exécution du moteur de règles (migration 042)
 * =========================================================================
 */

/** Lecture des règles et du véhicule au moment de l'évaluation. */
export interface RuleEvaluationReader {
  /** Règles ACTIVES (non supprimées) d'une organisation pour un déclencheur. */
  activeRules(organizationId: string, trigger: RuleTrigger): Promise<RuleForEvaluation[]>
  /** Flottes (groupes de véhicules non supprimés) d'un véhicule. */
  fleetsOfVehicle(vehicleId: string): Promise<string[]>
  /** Dernière exécution de la règle sur ce véhicule (délai de répit). */
  lastExecutionAt(policyId: string, vehicleId: string): Promise<Date | null>
  /** Politiques ACTIVES du Contrôle de vitesse d'une organisation. */
  speedPolicies(organizationId: string): Promise<SpeedPolicyForRule[]>
  /** Dernier dépassement de la règle « vitesse de conduite » sur ce véhicule. */
  speedEpisode(
    policyId: string,
    vehicleId: string
  ): Promise<{ executionId: string; open: boolean } | null>
}

/** Exécution à enregistrer. */
export interface RuleExecutionDraft {
  rule: RuleForEvaluation
  vehicleId: string
  eventId: string | null
  /** Une seule exécution par fait : `event:<id>`, `parking:<véhicule>:<début>:<condition>`. */
  dedupKey: string
  context: RuleExecutionContext
  plans: readonly RuleActionPlan[]
  ignored: readonly string[]
  startedAt: Date
  /** Échéance d'attente d'une coupure moteur. */
  cutExpiresAt: Date
}

/**
 * Enregistrement d'une exécution, en UNE transaction :
 *   - la ligne `policy_executions` (unique par `dedupKey`) ;
 *   - le message outbox `rule.triggered` si la règle notifie ;
 *   - la coupure en attente (`policy_engine_cuts`) si elle coupe le moteur.
 */
export interface RuleExecutionStore {
  /** `null` : exécution déjà enregistrée pour ce fait (rien n'est refait). */
  record(draft: RuleExecutionDraft): Promise<{ executionId: string; cutId: string | null } | null>
  /** Fin d'un dépassement de vitesse : la règle pourra agir au prochain. */
  closeSpeedEpisode(executionId: string, at: Date): Promise<void>
}

/** Coupure moteur en attente de l'arrêt du véhicule. */
export interface PendingRuleCut {
  id: string
  policyId: string
  executionId: string
  organizationId: string
  vehicleId: string
  reason: string
  attempts: number
  expiresAt: Date
}

/** Coupures moteur des règles (`policy_engine_cuts`). */
export interface RuleCutStore {
  /** Coupures `waiting`, d'un véhicule ou de tous. */
  waiting(vehicleId?: string): Promise<PendingRuleCut[]>
  /** Le dernier ordre moteur CONFIRMÉ du véhicule est-il une coupure ? */
  engineAlreadyCut(vehicleId: string): Promise<boolean>
  /** Nouvel essai sans succès : la coupure reste en attente. */
  recordAttempt(
    id: string,
    at: Date,
    errorCode: string | null,
    errorMessage: string | null
  ): Promise<void>
  /**
   * Issue définitive (`issued`, `failed`, `expired`, `cancelled`) ; met aussi
   * à jour le résultat et le statut de l'exécution. `false` si la coupure
   * n'était plus en attente.
   */
  resolve(
    id: string,
    outcome: {
      status: Exclude<RuleCutStatus, 'waiting'>
      at: Date
      commandId?: string | null
      errorCode?: string | null
      errorMessage?: string | null
      note?: string | null
    }
  ): Promise<boolean>
}

/** Émission d'une coupure au nom du moteur de règles (une seule validation, puis envoi). */
export interface RuleEngineCommandIssuer {
  cut(input: {
    organizationId: string
    vehicleId: string
    policyId: string
    reason: string
  }): Promise<{
    commandId: string | null
    status: string | null
    errorCode: string | null
    errorMessage: string | null
  }>
}

// ---------------------------------------------------------------------------
// Notifications d'une exécution
// ---------------------------------------------------------------------------

/** Exécution relue au moment de l'envoi des notifications. */
export interface RuleNotificationContext {
  executionId: string
  ruleId: string
  ruleName: string
  severity: string
  trigger: string
  organizationId: string
  organizationName: string
  vehicleId: string | null
  vehicleRegistration: string | null
  context: RuleExecutionContext
  /** Résultat de l'action `notify` (canaux choisis). */
  notify: Extract<RuleActionResult, { type: 'notify' }> | null
  /** La règle coupe aussi le moteur (mention dans l'e-mail). */
  engineCut: boolean
  /** Référence de l'alerte de conduite (`AL-2026-0412`, migration 054). */
  reference: string
  /** Profils concernés : politique de vitesse, zone, calendrier (nom + paramètre). */
  profiles: SelectedProfile[]
  /** Conducteur affecté au véhicule le jour de l'événement. */
  driverName: string | null
  /** Lieu : adresse géocodée et point (événement, sinon dernière position connue). */
  address: string | null
  location: { lat: number; lng: number } | null
}

/** Destinataires : utilisateurs ACTIFS de l'organisation (tous rôles) et contact du client. */
export interface RuleAudience {
  contactEmail: string | null
  contactPhone: string | null
  users: { userId: string; fullName: string; email: string | null; phone: string | null }[]
}

export interface RuleNotificationReader {
  execution(executionId: string): Promise<RuleNotificationContext | null>
  audience(organizationId: string): Promise<RuleAudience>
  /** Bilan des envois dans `actions_result` (action `notify`). */
  recordDelivery(
    executionId: string,
    delivery: {
      status: 'sent' | 'failed' | 'skipped'
      sent: Partial<Record<'sms' | 'email' | 'push', number>>
      failed: number
      note?: string
    }
  ): Promise<void>
}
