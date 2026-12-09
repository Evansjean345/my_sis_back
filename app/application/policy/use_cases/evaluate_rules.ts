import type { Clock } from '#application/ports'
import type { RuleEngineSink } from '#application/event/ports'
import type {
  RuleEvaluationReader,
  RuleExecutionDraft,
  RuleExecutionStore,
} from '#application/policy/ports'
import type { ProcessRuleEngineCuts } from '#application/policy/use_cases/process_rule_engine_cuts'
import type { DetectedEvent } from '#domain/event/code_legacy/event/event_types'
import { eventDefinition } from '#domain/event/event_policy'
import type {
  ParkingStop,
  RuleExecutionContext,
  RuleExecutionSettings,
  RuleFacts,
  RuleForEvaluation,
  SpeedPolicyForRule,
} from '#domain/policy/code_legacy/rule/rule_execution'
import {
  inCooldown,
  isFreshForRules,
  parkingDedupKey,
  parkingRuleMatches,
  planRuleActions,
  ruleMatches,
  ruleTriggerOfEvent,
  speedEpisodeSteps,
  speedSampleMatches,
} from '#domain/policy/rule_evaluation_policy'

/**
 * =========================================================================
 *  CAS D'USAGE — Appliquer les règles d'une organisation
 * =========================================================================
 *
 * Branché après l'enregistrement des événements (trames du boîtier, plages
 * horaires) :
 *
 *   ① déclencheur de l'événement → règles ACTIVES de l'organisation ;
 *   ② conditions (en ET) et cibles (véhicule, flotte) vérifiées dans le domaine ;
 *   ③ délai de répit de la règle sur ce véhicule (`cooldown_seconds`) ;
 *   ④ exécution enregistrée, une seule fois par fait : notification par
 *     l'outbox (`rule.triggered`), coupure moteur mise en attente ;
 *   ⑤ coupure : tentée tout de suite (plages horaires) ou après
 *     l'enregistrement des positions du lot (trames du boîtier), pour que le
 *     garde-fou de vitesse lise la position la plus récente.
 *
 * Un fait trop ancien (rattrapage, trames en différé) ne déclenche rien : une
 * coupure ou un SMS pour un passage de zone d'il y a trois jours n'aurait
 * aucun sens. Au mieux : une erreur est signalée (`onError`) mais
 * n'interrompt jamais l'ingestion ni le moteur des plages horaires.
 */
export class EvaluateRules implements RuleEngineSink {
  constructor(
    private readonly reader: RuleEvaluationReader,
    private readonly store: RuleExecutionStore,
    private readonly cuts: ProcessRuleEngineCuts,
    private readonly clock: Clock,
    private readonly settings: RuleExecutionSettings,
    private readonly onError: (err: unknown, context: Record<string, unknown>) => void = () => {}
  ) {}

  async onEvents(input: Parameters<RuleEngineSink['onEvents']>[0]): Promise<void> {
    const vehicules = new Set<string>()
    try {
      const now = this.clock.now()
      const regles = new Map<string, Promise<RuleForEvaluation[]>>()
      const flottes = new Map<string, Promise<string[]>>()
      for (const { event, eventId } of input.events) {
        const trigger = ruleTriggerOfEvent(event.code)
        if (!trigger || !event.vehicleId) continue
        if (!isFreshForRules(event.occurredAt, now, this.settings.maxEventAgeMinutes)) continue

        const rules = await this.memo(regles, `${event.organizationId}:${trigger}`, () =>
          this.reader.activeRules(event.organizationId, trigger)
        )
        if (rules.length === 0) continue
        const vehicleId = event.vehicleId
        const fleetIds = await this.memo(flottes, vehicleId, () =>
          this.reader.fleetsOfVehicle(vehicleId)
        )
        const facts = factsOf(event, vehicleId, fleetIds)
        for (const rule of rules) {
          if (!ruleMatches(rule, facts)) continue
          const fait = await this.executer(rule, vehicleId, now, {
            eventId,
            dedupKey: `event:${eventId}`,
            context: contextOf(event),
          })
          if (fait !== null) vehicules.add(vehicleId)
        }
      }
    } catch (err) {
      this.onError(err, { source: input.source, events: input.events.length })
    }
    if (input.source === 'schedule') {
      for (const vehicleId of vehicules) await this.retenter(vehicleId)
    }
  }

  async onStop(input: Parameters<RuleEngineSink['onStop']>[0]): Promise<void> {
    try {
      const now = this.clock.now()
      if (!isFreshForRules(input.at, now, this.settings.maxEventAgeMinutes)) return
      const rules = await this.reader.activeRules(input.organizationId, 'parking_duration')
      if (rules.length === 0) return
      const stop: ParkingStop = {
        ...input,
        fleetIds: await this.reader.fleetsOfVehicle(input.vehicleId),
      }
      const label = eventDefinition('parking_duration').label
      for (const rule of rules) {
        if (!parkingRuleMatches(rule, stop)) continue
        const minutes = Math.round(stop.minutes)
        await this.executer(rule, input.vehicleId, now, {
          eventId: null,
          dedupKey: parkingDedupKey(stop),
          context: {
            eventCode: 'parking_duration',
            eventLabel: label,
            detail: stop.ended ? `arrêt de ${minutes} min terminé` : `arrêté depuis ${minutes} min`,
            occurredAt: input.at.toISOString(),
            speedKph: 0,
            location: null,
            stoppedMinutes: minutes,
          },
        })
      }
    } catch (err) {
      this.onError(err, { source: 'parking', vehicleId: input.vehicleId })
    }
  }

  /**
   * Vitesse de conduite : chaque trame comparée à la limite de la politique
   * du Contrôle de vitesse choisie dans la règle ; une exécution au début de
   * chaque dépassement, puis plus rien tant que la vitesse reste au-dessus.
   */
  async onSpeed(input: Parameters<RuleEngineSink['onSpeed']>[0]): Promise<void> {
    try {
      const now = this.clock.now()
      const samples = input.samples.filter((s) =>
        isFreshForRules(s.at, now, this.settings.maxEventAgeMinutes)
      )
      if (samples.length === 0) return
      const rules = await this.reader.activeRules(input.organizationId, 'overspeed')
      if (rules.length === 0) return
      const [politiques, fleetIds] = await Promise.all([
        this.reader.speedPolicies(input.organizationId),
        this.reader.fleetsOfVehicle(input.vehicleId),
      ])
      const parId = new Map<string, SpeedPolicyForRule>(politiques.map((p) => [p.id, p]))
      const label = eventDefinition('overspeed').label

      for (const rule of rules) {
        const episode = await this.reader.speedEpisode(rule.id, input.vehicleId)
        const steps = speedEpisodeSteps(samples, episode?.open ?? false, (s) =>
          speedSampleMatches(rule, s, parId, input.vehicleId, fleetIds)
        )
        let ouvert = episode?.open ? episode.executionId : null
        for (const step of steps) {
          if (step.type === 'end') {
            if (ouvert) await this.store.closeSpeedEpisode(ouvert, step.at)
            ouvert = null
            continue
          }
          const { policy, speedKph, operator } = step.match
          const vitesse = Math.round(speedKph)
          const cree = await this.executer(rule, input.vehicleId, now, {
            eventId: null,
            dedupKey: `speed:${input.vehicleId}:${step.sample.at.toISOString()}`,
            context: {
              eventCode: 'overspeed',
              eventLabel: label,
              detail: `${vitesse} km/h ${operator === 'eq' ? '=' : '>'} ${policy.limitKph} km/h (${policy.name})`,
              occurredAt: step.sample.at.toISOString(),
              speedKph: vitesse,
              location: null,
              speedPolicyId: policy.id,
              limitKph: policy.limitKph,
              episodeOpen: true,
            },
          })
          ouvert = cree
        }
      }
    } catch (err) {
      this.onError(err, { source: 'speed', vehicleId: input.vehicleId })
    }
  }

  async afterPositions(input: { vehicleId: string }): Promise<void> {
    await this.retenter(input.vehicleId)
  }

  /** Enregistre l'exécution d'une règle vérifiée ; son identifiant si elle a été créée. */
  private async executer(
    rule: RuleForEvaluation,
    vehicleId: string,
    now: Date,
    fait: Pick<RuleExecutionDraft, 'eventId' | 'dedupKey' | 'context'>
  ): Promise<string | null> {
    const dernier = await this.reader.lastExecutionAt(rule.id, vehicleId)
    if (inCooldown(dernier, now, rule.cooldownSeconds)) return null
    const { plans, ignored } = planRuleActions(rule, fait.context.eventLabel, fait.context.detail)
    if (plans.length === 0) return null
    const cree = await this.store.record({
      rule,
      vehicleId,
      ...fait,
      plans,
      ignored,
      startedAt: now,
      cutExpiresAt: new Date(now.getTime() + this.settings.cutWaitMinutes * 60_000),
    })
    return cree?.executionId ?? null
  }

  private async retenter(vehicleId: string): Promise<void> {
    try {
      await this.cuts.execute({ vehicleId })
    } catch (err) {
      this.onError(err, { source: 'cuts', vehicleId })
    }
  }

  private memo<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
    let v = cache.get(key)
    if (!v) {
      v = load()
      cache.set(key, v)
    }
    return v
  }
}

/** Faits comparés aux conditions. */
function factsOf(event: DetectedEvent, vehicleId: string, fleetIds: string[]): RuleFacts {
  const scheduleId = event.payload.scheduleId
  return {
    organizationId: event.organizationId,
    vehicleId,
    fleetIds,
    occurredAt: event.occurredAt,
    speedKph: event.actualValue ?? event.speedKph,
    geofenceId: event.geofenceId,
    scheduleId: typeof scheduleId === 'string' ? scheduleId : null,
  }
}

/** Contexte lisible de l'exécution (relu par les notifications et l'historique). */
function contextOf(event: DetectedEvent): RuleExecutionContext {
  const vitesse = event.actualValue ?? event.speedKph
  return {
    eventCode: event.code,
    eventLabel: eventDefinition(event.code).label,
    detail:
      event.code === 'overspeed' && vitesse !== null ? `${Math.round(vitesse)} km/h` : event.detail,
    occurredAt: event.occurredAt.toISOString(),
    speedKph: event.speedKph,
    location: event.location ? { lat: event.location.lat, lng: event.location.lng } : null,
  }
}
