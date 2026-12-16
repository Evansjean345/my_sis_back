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
  type SpeedMatch,
  type SpeedPolicyForRule,
  type SpeedSample,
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
 *
 * « Vitesse de conduite » ne passe pas non plus par l'événement « excès de
 * vitesse » (seuil général de 90 km/h) : chaque trame est comparée à la
 * limite de la politique du Contrôle de vitesse choisie dans la règle
 * (`speedSampleMatches`), une exécution par dépassement (`speedEpisodeSteps`).
 */

/*
déclencheur de règle correspondant à un événement enregistré
(parking_duration : voir parkingConditionMatches ; overspeed : voir speedSampleMatches)
*/
const TRIGGER_OF_EVENT: Readonly<Record<string, RuleTrigger>> = {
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

/** Zones d'une condition : plusieurs (OU) pour une entrée ou une sortie de zone, une sinon. */
function zonesOf(condition: ResolvedCondition): string[] {
  if (condition.values?.length) return [...condition.values]
  return condition.value ? [condition.value] : []
}

/**
 * Condition d'un événement vérifiée ?
 *   zone        = : la zone de l'événement est l'une des zones choisies ;
 *               ≠ : c'est une autre zone
 *   site        le site de l'événement est le site choisi
 *   calendrier  = / ≠ le calendrier qui a été enfreint
 */
export function conditionMatches(condition: ResolvedCondition, facts: RuleFacts): boolean {
  switch (condition.field) {
    case 'zone': {
      // « à l'intérieur de » (entrée) / « à l'extérieur de » (sortie) : l'événement
      // porte sur une des zones choisies. `neq` : règles d'avant la migration 051.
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

/**
 * Règle « temps de stationnement » vérifiée par un arrêt : toutes ses
 * conditions (ET), une par opérateur.
 *   - sans « < » : vérifiée pendant l'arrêt (> et = dès que la durée est atteinte) ;
 *   - avec « < » : la durée n'est connue qu'à la fin de l'arrêt, toute la
 *     règle est donc vérifiée à ce moment-là (ex. « > 10 min » ET « < 30 min »
 *     = arrêt de plus de 10 et de moins de 30 minutes).
 */
export function parkingRuleMatches(
  rule: Pick<RuleForEvaluation, 'conditions'>,
  stop: ParkingStop
): boolean {
  if (rule.conditions.length === 0) return false
  if (rule.conditions.length === 1) return parkingConditionMatches(rule.conditions[0], stop)
  const aLaFin = rule.conditions.some((c) => c.operator === 'lt')
  if (stop.ended !== aLaFin) return false
  return rule.conditions.every((c) => parkingDurationMatches(c, stop))
}

/** Durée de l'arrêt comparée à la valeur de la condition (sans tenir compte du moment). */
function parkingDurationMatches(condition: ResolvedCondition, stop: ParkingStop): boolean {
  if (condition.field !== 'parking_duration') return false
  if (!targetMatches(condition.target, stop.vehicleId, stop.fleetIds)) return false
  const v = Number(condition.value)
  if (!(v >= 0)) return false
  switch (condition.operator) {
    case 'gt':
      return stop.minutes > v
    case 'eq':
      return stop.minutes >= v
    case 'lt':
      return stop.minutes < v
    default:
      return false
  }
}

/**
 * Condition « temps de stationnement » vérifiée par un arrêt ?
 *   >  pendant l'arrêt, dès que la durée dépasse la valeur
 *   =  pendant l'arrêt, quand la durée atteint la valeur
 *   <  à la fin de l'arrêt (le véhicule repart), s'il a été plus court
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

/** La politique de vitesse couvre-t-elle le véhicule à cette position ? */
export function speedPolicyApplies(
  policy: SpeedPolicyForRule,
  vehicleId: string,
  zoneIds: readonly string[] | null
): boolean {
  if (policy.scope === 'vehicle') return policy.vehicleIds.includes(vehicleId)
  if (policy.scope === 'zone')
    return policy.zoneId !== null && (zoneIds ?? []).includes(policy.zoneId)
  return true
}

/**
 * « Vitesse de conduite » vérifiée sur une trame ? Toutes les conditions (ET) :
 * véhicule ciblé, politique choisie ACTIVE (`policies`) et qui couvre le
 * véhicule (portée globale, zone où il roule, véhicules désignés), puis
 * selon l'opérateur de la condition :
 *   >  vitesse supérieure à la limite de la politique ;
 *   =  vitesse égale à la limite, au km/h près (vitesse arrondie).
 * Renvoie la politique de la première condition, ou `null`.
 */
export function speedSampleMatches(
  rule: Pick<RuleForEvaluation, 'conditions'>,
  sample: SpeedSample,
  policies: ReadonlyMap<string, SpeedPolicyForRule>,
  vehicleId: string,
  fleetIds: readonly string[]
): SpeedMatch | null {
  if (rule.conditions.length === 0) return null
  let match: SpeedMatch | null = null
  for (const c of rule.conditions) {
    if (c.field !== 'speed_policy') return null
    if (c.operator !== 'gt' && c.operator !== 'eq') return null
    if (!targetMatches(c.target, vehicleId, fleetIds)) return null
    const policy = policies.get(c.value)
    if (!policy || !speedPolicyApplies(policy, vehicleId, sample.zoneIds)) return null
    const verifiee =
      c.operator === 'gt'
        ? sample.speedKph > policy.limitKph
        : Math.round(sample.speedKph) === policy.limitKph
    if (!verifiee) return null
    match ??= { policy, speedKph: sample.speedKph, operator: c.operator }
  }
  return match
}

/** Étape d'un dépassement : il commence (exécution) ou se termine. */
export type SpeedEpisodeStep =
  { type: 'start'; sample: SpeedSample; match: SpeedMatch } | { type: 'end'; at: Date }

/**
 * Dépassements d'un lot de trames, dans l'ordre chronologique : la règle
 * agit une fois au début d'un dépassement, puis attend que la vitesse
 * repasse sous la limite (ou que le véhicule sorte du champ de la
 * politique) pour pouvoir agir de nouveau. `open` : dépassement en cours
 * avant ce lot.
 */
export function speedEpisodeSteps(
  samples: readonly SpeedSample[],
  open: boolean,
  matcher: (sample: SpeedSample) => SpeedMatch | null
): SpeedEpisodeStep[] {
  const steps: SpeedEpisodeStep[] = []
  let enCours = open
  for (const sample of [...samples].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const match = matcher(sample)
    if (match && !enCours) {
      steps.push({ type: 'start', sample, match })
      enCours = true
    } else if (!match && enCours) {
      steps.push({ type: 'end', at: sample.at })
      enCours = false
    }
  }
  return steps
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
