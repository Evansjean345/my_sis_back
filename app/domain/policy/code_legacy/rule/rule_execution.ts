import type { NotificationChannel } from '#domain/policy/code_legacy/rule/rule_notification_channels'
import type { RuleTrigger } from '#domain/policy/code_legacy/rule/rule_event_types'
import type { Severity } from '#domain/policy/code_legacy/rule/rule_event_severity'
import type { ResolvedCondition } from '#domain/policy/code_legacy/rule/rule_types'
import type { RuleActionType } from '#domain/policy/code_legacy/rule/rule_actions'

/**
 * =========================================================================
 *  RÈGLES — exécution (référentiel en dur, migration 042)
 * =========================================================================
 *
 * Quand un événement est enregistré, les règles ACTIVES de l'organisation
 * dont le déclencheur correspond sont évaluées ; une règle vérifiée exécute
 * ses actions :
 *   notify   SMS / e-mail / push aux utilisateurs de l'organisation
 *   command  coupure moteur, envoyée seulement à l'arrêt (garde-fou CM-07)
 */

/*
statuts d'une exécution (CHECK ck_policy_executions_status, migration 006)
running   une coupure attend encore l'arrêt du véhicule
succeeded toutes les actions ont abouti
partial   une partie des actions a échoué
failed    toutes les actions ont échoué
*/
export const RULE_EXECUTION_STATUSES = [
  'pending',
  'running',
  'succeeded',
  'partial',
  'failed',
  'skipped',
] as const
export type RuleExecutionStatus = (typeof RULE_EXECUTION_STATUSES)[number]

/*
statuts d'une coupure moteur demandée par une règle (CHECK ck_policy_engine_cuts_status)
*/
export const RULE_CUT_STATUSES = ['waiting', 'issued', 'failed', 'expired', 'cancelled'] as const
export type RuleCutStatus = (typeof RULE_CUT_STATUSES)[number]

/*
message outbox des notifications d'une règle, traité par RuleNotifications
*/
export const RULE_TRIGGERED_TOPIC = 'rule.triggered'

/*
codes des modèles, journalisés dans notifications.template_code
*/
export const RULE_TEMPLATE_CODES = {
  sms: 'rule.sms',
  email: 'rule.email',
  push: 'rule.push',
} as const

/*
Codes d'erreur de la demande de coupure qui justifient d'ATTENDRE plutôt que
d'abandonner : le véhicule roule (CM-07) ou une commande occupe déjà le
boîtier (CM-09). Aucune position n'est exigée : sans vitesse connue, la
coupure part tout de suite.
*/
export const RULE_CUT_WAIT_CODES = [
  'E_VEHICLE_IN_MOTION',
  'E_UNSAFE_SPEED',
  'E_COMMAND_IN_FLIGHT',
] as const

/** Réglages de l'exécution des règles (config/sisbm.ts › rules). */
export interface RuleExecutionSettings {
  /** Un événement plus ancien (rattrapage, trames en différé) ne déclenche aucune règle. */
  maxEventAgeMinutes: number
  /** Durée d'attente de l'arrêt avant d'abandonner une coupure. */
  cutWaitMinutes: number
}

/** Règle active, telle que l'évaluation en a besoin. */
export interface RuleForEvaluation {
  id: string
  organizationId: string
  version: number
  name: string
  trigger: RuleTrigger
  severity: Severity
  cooldownSeconds: number
  conditions: readonly ResolvedCondition[]
  actions: readonly { type: RuleActionType; value: string; channels?: readonly string[] }[]
}

/** Ce qui s'est passé : faits comparés aux conditions d'une règle. */
export interface RuleFacts {
  organizationId: string
  vehicleId: string
  /** Flottes du véhicule (`vehicle_group_members`). */
  fleetIds: readonly string[]
  occurredAt: Date
  speedKph: number | null
  geofenceId: string | null
  scheduleId: string | null
}

/** Arrêt d'un véhicule, pour la règle « temps de stationnement ». */
export interface ParkingStop {
  organizationId: string
  vehicleId: string
  fleetIds: readonly string[]
  stoppedSince: Date
  /** Durée de l'arrêt (en cours, ou totale s'il est terminé). */
  minutes: number
  /** `true` : le véhicule est reparti, l'arrêt est terminé. */
  ended: boolean
  at: Date
}

/** Politique du Contrôle de vitesse, telle que la règle « vitesse de conduite » l'utilise. */
export interface SpeedPolicyForRule {
  id: string
  name: string
  limitKph: number
  /** global : tous les véhicules ; zone : dans la zone `zoneId` ; vehicle : `vehicleIds`. */
  scope: 'global' | 'zone' | 'vehicle'
  zoneId: string | null
  vehicleIds: readonly string[]
}

/** Vitesse mesurée sur une trame (règle « vitesse de conduite »). */
export interface SpeedSample {
  at: Date
  speedKph: number
  /** Zones qui contiennent la position ; `null` : position non fiable. */
  zoneIds: readonly string[] | null
}

/** Dépassement constaté : la politique et sa limite. */
export interface SpeedMatch {
  policy: SpeedPolicyForRule
  speedKph: number
  /** Opérateur de la condition vérifiée : « > » ou « = » la limite. */
  operator: 'gt' | 'eq'
}

/** Action à exécuter. */
export type RuleActionPlan =
  { type: 'notify'; channels: NotificationChannel[] } | { type: 'cut'; reason: string }

/** Résultat d'une action, stocké dans `policy_executions.actions_result`. */
export type RuleActionResult =
  | {
      type: 'notify'
      status: 'queued' | 'sent' | 'failed' | 'skipped'
      channels: NotificationChannel[]
      sent?: Partial<Record<NotificationChannel, number>>
      failed?: number
      note?: string
    }
  | {
      type: 'cut'
      status: RuleCutStatus
      cutId?: string
      commandId?: string | null
      errorCode?: string | null
      errorMessage?: string | null
      note?: string | null
    }
  | { type: 'ignored'; status: 'skipped'; action: string }

/** Contexte de l'exécution (`policy_executions.context`), relu par les notifications. */
export interface RuleExecutionContext {
  eventCode: string
  /** Libellé lisible de l'événement (« Entrée de zone »…). */
  eventLabel: string
  /** Précision : nom de la zone, du site, du calendrier, durée d'arrêt… */
  detail: string | null
  occurredAt: string
  speedKph: number | null
  location: { lat: number; lng: number } | null
  stoppedMinutes?: number
  /** Vitesse de conduite : politique et limite comparées. */
  speedPolicyId?: string
  limitKph?: number
  /** Vitesse de conduite : dépassement en cours (une exécution par dépassement). */
  episodeOpen?: boolean
  /** Fin du dépassement (vitesse repassée sous la limite). */
  episodeEndedAt?: string
}
