import type {
  RuleActionResult,
  RuleCutStatus,
  RuleExecutionContext,
  RuleExecutionStatus,
} from '#domain/policy/code_legacy/rule/rule_execution'

/**
 * =========================================================================
 *  RÈGLES — historique des exécutions (GET [/admin]/rules/executions)
 * =========================================================================
 */

export const RULE_EXECUTIONS_DEFAULT_PER_PAGE = 25
export const RULE_EXECUTIONS_MAX_PER_PAGE = 100

/*
statuts filtrables dans l'historique
*/
export const RULE_EXECUTION_FILTER_STATUSES = ['running', 'succeeded', 'partial', 'failed'] as const

export interface RuleExecutionQuery {
  /** `null` : toutes les organisations (plateforme). */
  organizationId: string | null
  ruleId?: string
  vehicleId?: string
  status?: (typeof RULE_EXECUTION_FILTER_STATUSES)[number]
  /** AAAA-MM-JJ, bornes incluses. */
  from?: string
  to?: string
  page: number
  perPage: number
}

/** Coupure moteur d'une exécution, état courant. */
export interface RuleExecutionCut {
  id: string
  status: RuleCutStatus
  attempts: number
  lastErrorCode: string | null
  lastErrorMessage: string | null
  note: string | null
  expiresAt: string
  resolvedAt: string | null
  commandId: string | null
  /** Statut de la commande boîtier (`acknowledged` = coupure confirmée). */
  commandStatus: string | null
}

export interface RuleExecutionEntry {
  id: string
  rule: { id: string; name: string; trigger: string; severity: string }
  organization: { id: string; name: string; code: string }
  vehicle: { id: string; registration: string } | null
  status: RuleExecutionStatus
  startedAt: string
  finishedAt: string | null
  context: RuleExecutionContext
  actions: RuleActionResult[]
  cut: RuleExecutionCut | null
  /** Notifications journalisées, par canal et par statut. */
  notifications: { channel: string; status: string; count: number }[]
}

export interface RuleExecutionPage {
  data: RuleExecutionEntry[]
  meta: {
    total: number
    page: number
    perPage: number
    counts: Record<'running' | 'succeeded' | 'partial' | 'failed', number>
  }
}
