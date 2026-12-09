import { ENGINE_CUT_COMMAND } from '#domain/policy/code_legacy/rule/rule_actions'
import type { RuleTrigger } from '#domain/policy/code_legacy/rule/rule_event_types'
import type { ConditionTarget, ResolvedCondition } from '#domain/policy/code_legacy/rule/rule_types'
import {
  RULE_CUT_WAIT_CODES,
  type ParkingStop,
  type RuleActionPlan,
  type RuleActionResult,
  type RuleExecutionStatus,
  type RuleFacts,
  type RuleForEvaluation,
} from '#domain/policy/code_legacy/rule/rule_execution'
import { notificationChannels } from '#domain/policy/rule_policy'

/**
 * =========================================================================
 *  RÈGLES — évaluation (fonctions pures)
 * =========================================================================
 *
 * Une règle a un déclencheur et des conditions ; chaque condition porte sa
 * cible (tout le client, un véhicule, une flotte). Comme l'indique le
 * formulaire, les conditions se combinent en ET : la règle est vérifiée quand
 * TOUTES le sont sur un véhicule qu'elles ciblent (les zones d'une même
 * sortie restent en OU, dans leur condition).
 *
 * « Temps de stationnement » ne passe pas par l'événement (émis une seule
 * fois, à 60 min) mais par l'arrêt en cours du véhicule : chaque règle a sa
 * propre durée (`parkingConditionMatches`).
 */

/*
déclencheur de règle correspondant à un événement enregistré
(parking_duration : voir parkingConditionMatches)
*/
const TRIGGER_OF_EVENT: Readonly<Record<string, RuleTrigger>> = {
  overspeed: 'overspeed',
  geofence_entry: 'geofence_entry',
  geofence_exit: 'geofence_exit',
  site_entry: 'site_entry',
  site_exit: 'site_exit',
  schedule_violation: 'schedule_violation',
}

/** Déclencheur de règle d'un événement, ou `null` s'il n'en déclenche aucune. */
export function ruleTriggerOfEvent(code: string): RuleTrigger | null {
  return TRIGGER_OF_EVENT[code] ?? null
}

/** Un fait trop ancien (rattrapage d'historique, trames en différé) ne déclenche rien. */
export function isFreshForRules(occurredAt: Date, now: Date, maxAgeMinutes: number): boolean {
  return now.getTime() - occurredAt.getTime() <= maxAgeMinutes * 60_000
}

/** La règle a-t-elle déjà agi sur ce véhicule pendant son délai de répit ? */
export function inCooldown(lastAt: Date | null, now: Date, cooldownSeconds: number): boolean {
  return lastAt !== null && now.getTime() - lastAt.getTime() < cooldownSeconds * 1000
}

/** Le véhicule est-il visé par la cible de la condition ? */
export function targetMatches(
  target: ConditionTarget | undefined,
  vehicleId: string,
  fleetIds: readonly string[]
): boolean {
  if (!target || target.type === 'all') return true
  if (target.type === 'vehicle') return target.id === vehicleId
  return fleetIds.includes(target.id)
}

/** Zones d'une condition : plusieurs (OU) pour une sortie, une sinon. */
function zonesOf(condition: ResolvedCondition): string[] {
  if (condition.values?.length) return [...condition.values]
  return condition.value ? [condition.value] : []
}

/**
 * Condition d'un événement vérifiée ?
 *   vitesse     la vitesse mesurée dépasse la limitation générale
 *   zone        = : la zone de l'événement est l'une des zones choisies ;
 *               ≠ : c'est une autre zone
 *   site        le site de l'événement est le site choisi
 *   calendrier  = / ≠ le calendrier qui a été enfreint
 */
export function conditionMatches(condition: ResolvedCondition, facts: RuleFacts): boolean {
  switch (condition.field) {
    case 'speed': {
      const limite = Number(condition.value)
      // Pas de mesure : l'événement « excès de vitesse » suffit.
      return facts.speedKph === null || !(limite >= 0) || facts.speedKph > limite
    }
    case 'zone': {
      if (!facts.geofenceId) return false
      const dans = zonesOf(condition).includes(facts.geofenceId)
      return condition.operator === 'neq' ? !dans : dans
    }
    case 'site':
      return facts.geofenceId !== null && facts.geofenceId === condition.value
    case 'schedule': {
      const meme = facts.scheduleId !== null && facts.scheduleId === condition.value
      return condition.operator === 'neq' ? !meme : meme
    }
    default:
      return false
  }
}

/** Toutes les conditions de la règle sont-elles vérifiées sur ce véhicule (ET) ? */
export function ruleMatches(
  rule: Pick<RuleForEvaluation, 'conditions'>,
  facts: RuleFacts
): boolean {
  return (
    rule.conditions.length > 0 &&
    rule.conditions.every(
      (c) => targetMatches(c.target, facts.vehicleId, facts.fleetIds) && conditionMatches(c, facts)
    )
  )
}

/** Règle « temps de stationnement » vérifiée par un arrêt : toutes ses conditions (ET). */
export function parkingRuleMatches(
  rule: Pick<RuleForEvaluation, 'conditions'>,
  stop: ParkingStop
): boolean {
  return (
    rule.conditions.length > 0 && rule.conditions.every((c) => parkingConditionMatches(c, stop))
  )
}

/**
 * Condition « temps de stationnement » vérifiée par un arrêt ?
 *   >  pendant l'arrêt, dès que la durée dépasse la valeur
 *   =  pendant l'arrêt, quand la durée atteint la valeur
 *   <  à la fin de l'arrêt (le véhicule repart), s'il a été plus court
 *   ≠  à la fin de l'arrêt, si sa durée diffère de la valeur
 */
export function parkingConditionMatches(condition: ResolvedCondition, stop: ParkingStop): boolean {
  if (condition.field !== 'parking_duration') return false
  if (!targetMatches(condition.target, stop.vehicleId, stop.fleetIds)) return false
  const v = Number(condition.value)
  if (!(v >= 0)) return false
  switch (condition.operator) {
    case 'gt':
      return !stop.ended && stop.minutes > v
    case 'eq':
      return !stop.ended && stop.minutes >= v
    case 'lt':
      return stop.ended && stop.minutes < v
    case 'neq':
      return stop.ended && Math.round(stop.minutes) !== v
    default:
      return false
  }
}

/**
 * Clé d'unicité d'une exécution déclenchée par un arrêt : une par arrêt
 * (et une à sa fin, pour « < » et « ≠ »).
 */
export function parkingDedupKey(stop: ParkingStop): string {
  return `parking:${stop.vehicleId}:${stop.stoppedSince.toISOString()}${stop.ended ? ':fin' : ''}`
}

/** Motif d'une coupure moteur demandée par une règle (≥ 5 caractères, CM-08). */
export function cutReason(ruleName: string, eventLabel: string, detail: string | null): string {
  const precision = detail ? ` (${detail})` : ''
  return `Règle « ${ruleName} » : ${eventLabel}${precision}`.slice(0, 500)
}

/** Actions à exécuter pour une règle vérifiée (les anciens types sont ignorés). */
export function planRuleActions(
  rule: Pick<RuleForEvaluation, 'trigger' | 'actions' | 'name'>,
  eventLabel: string,
  detail: string | null
): { plans: RuleActionPlan[]; ignored: string[] } {
  const plans: RuleActionPlan[] = []
  const ignored: string[] = []
  for (const a of rule.actions) {
    if (a.type === 'notify') {
      plans.push({ type: 'notify', channels: notificationChannels(rule.trigger, a.channels ?? []) })
    } else if (a.type === 'command' && (a.value === ENGINE_CUT_COMMAND || a.value === '')) {
      plans.push({ type: 'cut', reason: cutReason(rule.name, eventLabel, detail) })
    } else {
      ignored.push(a.type)
    }
  }
  return { plans, ignored }
}

/** Faut-il attendre et retenter la coupure, ou l'abandonner ? */
export function cutShouldWait(errorCode: string | null): boolean {
  return errorCode !== null && (RULE_CUT_WAIT_CODES as readonly string[]).includes(errorCode)
}

/** Statut global d'une exécution, d'après le résultat de ses actions. */
export function executionStatus(results: readonly RuleActionResult[]): RuleExecutionStatus {
  const utiles = results.filter((r) => r.type !== 'ignored')
  if (utiles.length === 0) return 'skipped'
  if (utiles.some((r) => r.type === 'cut' && r.status === 'waiting')) return 'running'
  const echecs = utiles.filter(
    (r) =>
      r.status === 'failed' ||
      (r.type === 'cut' && (r.status === 'expired' || r.status === 'cancelled'))
  ).length
  if (echecs === 0) return 'succeeded'
  return echecs === utiles.length ? 'failed' : 'partial'
}
