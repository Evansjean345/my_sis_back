import { test } from '@japa/runner'
import type {
  PendingRuleCut,
  RuleCutStore,
  RuleEngineCommandIssuer,
  RuleEvaluationReader,
  RuleExecutionDraft,
  RuleExecutionStore,
} from '#application/policy/ports'
import { EvaluateRules } from '#application/policy/use_cases/evaluate_rules'
import { ProcessRuleEngineCuts } from '#application/policy/use_cases/process_rule_engine_cuts'
import type { DetectedEvent } from '#domain/event/code_legacy/event/event_types'
import type {
  ParkingStop,
  RuleFacts,
  RuleForEvaluation,
  SpeedPolicyForRule,
  SpeedSample,
} from '#domain/policy/code_legacy/rule/rule_execution'
import type { ResolvedCondition } from '#domain/policy/code_legacy/rule/rule_types'
import {
  conditionMatches,
  cutShouldWait,
  executionStatus,
  inCooldown,
  isFreshForRules,
  parkingConditionMatches,
  parkingRuleMatches,
  speedEpisodeSteps,
  speedPolicyApplies,
  speedSampleMatches,
  planRuleActions,
  ruleMatches,
  ruleTriggerOfEvent,
  targetMatches,
} from '#domain/policy/rule_evaluation_policy'
import { ruleRecipients, ruleSmsBody } from '#domain/notification/rule_notification_policy'
import { isGsm7 } from '#domain/notification/sms_message'

const NOW = new Date('2026-12-09T10:00:00Z')
const cond = (over: Partial<ResolvedCondition>): ResolvedCondition => ({
  id: 'c1',
  field: 'zone',
  operator: 'eq',
  value: 'z1',
  target: { type: 'all' },
  ...over,
})
const faits = (over: Partial<RuleFacts> = {}): RuleFacts => ({
  organizationId: 'org',
  vehicleId: 'v1',
  fleetIds: ['f1'],
  occurredAt: NOW,
  speedKph: 40,
  geofenceId: 'z1',
  scheduleId: null,
  ...over,
})
const regle = (over: Partial<RuleForEvaluation> = {}): RuleForEvaluation => ({
  id: 'r1',
  organizationId: 'org',
  version: 1,
  name: 'Zone interdite',
  trigger: 'geofence_entry',
  severity: 'high',
  cooldownSeconds: 300,
  conditions: [cond({})],
  actions: [
    { type: 'notify', value: '', channels: ['sms', 'email'] },
    { type: 'command', value: 'engine_cut' },
  ],
  ...over,
})
const arret = (over: Partial<ParkingStop> = {}): ParkingStop => ({
  organizationId: 'org',
  vehicleId: 'v1',
  fleetIds: [],
  stoppedSince: new Date('2026-12-09T09:00:00Z'),
  minutes: 45,
  ended: false,
  at: NOW,
  ...over,
})

test.group('Moteur de règles — évaluation (domaine)', () => {
  test('déclencheurs : les événements de conduite, pas les autres', ({ assert }) => {
    assert.equal(ruleTriggerOfEvent('geofence_exit'), 'geofence_exit')
    assert.isNull(ruleTriggerOfEvent('overspeed'))
    assert.equal(ruleTriggerOfEvent('schedule_violation'), 'schedule_violation')
    assert.isNull(ruleTriggerOfEvent('parking_duration'))
    assert.isNull(ruleTriggerOfEvent('power_cut'))
  })

  test('cibles : tout le client, un véhicule, une flotte', ({ assert }) => {
    assert.isTrue(targetMatches({ type: 'all' }, 'v1', []))
    assert.isTrue(targetMatches({ type: 'vehicle', id: 'v1' }, 'v1', []))
    assert.isFalse(targetMatches({ type: 'vehicle', id: 'v2' }, 'v1', []))
    assert.isTrue(targetMatches({ type: 'fleet', id: 'f1' }, 'v1', ['f1']))
    assert.isFalse(targetMatches({ type: 'fleet', id: 'f2' }, 'v1', ['f1']))
  })

  test('zone = / ≠, plusieurs zones (OU) pour une sortie', ({ assert }) => {
    assert.isTrue(conditionMatches(cond({}), faits()))
    assert.isFalse(conditionMatches(cond({ operator: 'neq' }), faits()))
    assert.isTrue(conditionMatches(cond({ operator: 'neq' }), faits({ geofenceId: 'z9' })))
    assert.isTrue(conditionMatches(cond({ values: ['z5', 'z1'] }), faits()))
    assert.isFalse(conditionMatches(cond({}), faits({ geofenceId: null })))
  })

  test('zone : à l’intérieur (entrée) / à l’extérieur (sortie) de la zone choisie', ({
    assert,
  }) => {
    // Entrée dans z1 : « à l'intérieur de z1 ».
    assert.isTrue(conditionMatches(cond({ operator: 'in' }), faits()))
    assert.isFalse(conditionMatches(cond({ operator: 'in' }), faits({ geofenceId: 'z9' })))
    // Entrée dans l'une de plusieurs zones (OU).
    assert.isTrue(conditionMatches(cond({ operator: 'in', values: ['z5', 'z1'] }), faits()))
    // Sortie de z1 : « à l'extérieur de z1 » ; plusieurs zones possibles (OU).
    assert.isTrue(conditionMatches(cond({ operator: 'outside' }), faits()))
    assert.isTrue(conditionMatches(cond({ operator: 'outside', values: ['z5', 'z1'] }), faits()))
    assert.isFalse(conditionMatches(cond({ operator: 'outside' }), faits({ geofenceId: 'z9' })))
  })

  test('calendrier = / ≠', ({ assert }) => {
    const s = cond({ field: 'schedule', value: 's1' })
    assert.isTrue(conditionMatches(s, faits({ scheduleId: 's1' })))
    assert.isTrue(conditionMatches({ ...s, operator: 'neq' }, faits({ scheduleId: 's2' })))
  })

  test('conditions en ET, chacune sur sa cible', ({ assert }) => {
    const r = regle({
      conditions: [
        cond({ id: 'a', target: { type: 'vehicle', id: 'v1' } }),
        cond({ id: 'b', target: { type: 'fleet', id: 'f1' } }),
      ],
    })
    assert.isTrue(ruleMatches(r, faits()))
    assert.isFalse(ruleMatches(r, faits({ fleetIds: [] })))
    assert.isFalse(ruleMatches(r, faits({ vehicleId: 'v2' })))
    assert.isFalse(ruleMatches(regle({ conditions: [] }), faits()))
    const p = regle({
      conditions: [
        cond({ field: 'parking_duration', operator: 'gt', value: '30' }),
        cond({ field: 'parking_duration', operator: 'lt', value: '60', id: 'c2' }),
      ],
    })
    assert.isFalse(parkingRuleMatches(p, arret()))
    // « > 30 » ET « < 60 » : vérifiée à la fin de l'arrêt, sur sa durée.
    assert.isTrue(parkingRuleMatches(p, arret({ ended: true })))
    assert.isFalse(parkingRuleMatches(p, arret({ ended: true, minutes: 70 })))
    assert.isFalse(parkingRuleMatches(p, arret({ ended: true, minutes: 20 })))
    // « > 30 » ET « = 40 » : pendant l'arrêt, pas à sa fin.
    const q = regle({
      conditions: [
        cond({ field: 'parking_duration', operator: 'gt', value: '30' }),
        cond({ field: 'parking_duration', operator: 'eq', value: '40', id: 'c2' }),
      ],
    })
    assert.isTrue(parkingRuleMatches(q, arret()))
    assert.isFalse(parkingRuleMatches(q, arret({ ended: true })))
  })

  test('temps de stationnement : > et = pendant l’arrêt, < et ≠ à sa fin', ({ assert }) => {
    const p = (operator: ResolvedCondition['operator'], value: string) =>
      cond({ field: 'parking_duration', operator, value })
    assert.isTrue(parkingConditionMatches(p('gt', '30'), arret()))
    assert.isFalse(parkingConditionMatches(p('gt', '60'), arret()))
    assert.isTrue(parkingConditionMatches(p('eq', '45'), arret()))
    assert.isFalse(parkingConditionMatches(p('lt', '60'), arret()))
    assert.isTrue(parkingConditionMatches(p('lt', '60'), arret({ ended: true })))
    assert.isFalse(parkingConditionMatches(p('neq', '30'), arret({ ended: true })))
  })

  test('fraîcheur, délai de répit', ({ assert }) => {
    assert.isTrue(isFreshForRules(new Date(NOW.getTime() - 5 * 60_000), NOW, 15))
    assert.isFalse(isFreshForRules(new Date(NOW.getTime() - 60 * 60_000), NOW, 15))
    assert.isTrue(inCooldown(new Date(NOW.getTime() - 60_000), NOW, 300))
    assert.isFalse(inCooldown(new Date(NOW.getTime() - 600_000), NOW, 300))
    assert.isFalse(inCooldown(null, NOW, 300))
  })

  test('actions : notification (push toujours inclus) et coupure motivée', ({ assert }) => {
    const { plans, ignored } = planRuleActions(
      regle({ actions: [...regle().actions, { type: 'alert', value: 'high' }] }),
      'Entrée de zone',
      'Port'
    )
    assert.deepEqual(plans[0], { type: 'notify', channels: ['push', 'sms', 'email'] })
    assert.equal(plans[1].type, 'cut')
    assert.include((plans[1] as { reason: string }).reason, 'Zone interdite')
    assert.deepEqual(ignored, ['alert'])
  })

  test('attente de la coupure, statut de l’exécution', ({ assert }) => {
    assert.isTrue(cutShouldWait('E_VEHICLE_IN_MOTION'))
    assert.isTrue(cutShouldWait('E_COMMAND_IN_FLIGHT'))
    assert.isFalse(cutShouldWait('E_DEVICE_NO_RELAY'))
    assert.equal(
      executionStatus([
        { type: 'notify', status: 'queued', channels: ['push'] },
        { type: 'cut', status: 'waiting' },
      ]),
      'running'
    )
    assert.equal(
      executionStatus([
        { type: 'notify', status: 'sent', channels: ['push'] },
        { type: 'cut', status: 'failed' },
      ]),
      'partial'
    )
    assert.equal(executionStatus([{ type: 'cut', status: 'issued' }]), 'succeeded')
  })

  test('SMS GSM-7 court, destinataires valides et dédoublonnés', ({ assert }) => {
    const corps = ruleSmsBody('SISBM CORE', {
      executionId: '1',
      ruleId: 'r1',
      ruleName: 'Zone « interdite »',
      severity: 'critical',
      eventLabel: 'Entrée de zone',
      detail: '72 km/h ≥ 60 km/h (Ville)',
      organizationName: 'Transports Koné',
      vehicleRegistration: '1001 KN 01',
      occurredAt: '09/12/2026 10:00',
      location: null,
    })
    assert.isTrue(isGsm7(corps))
    assert.include(corps, '72 km/h >= 60 km/h')
    assert.isBelow(corps.length, 301)
    const d = ruleRecipients({
      contactEmail: 'Contact@kone.ci',
      contactPhone: '+2250700000001',
      users: [
        { userId: 'u1', fullName: 'A', email: 'contact@kone.ci', phone: '+2250700000001' },
        { userId: 'u2', fullName: 'B', email: 'b@kone', phone: '0700' },
        { userId: 'u3', fullName: 'C', email: 'c@kone.ci', phone: '+225 07 00 00 00 03' },
      ],
    })
    assert.deepEqual(
      d.emails.map((e) => e.email),
      ['contact@kone.ci', 'c@kone.ci']
    )
    assert.deepEqual(
      d.phones.map((p) => p.phone),
      ['+2250700000001', '+2250700000003']
    )
  })
})

const politique = (over: Partial<SpeedPolicyForRule> = {}): SpeedPolicyForRule => ({
  id: 'sp1',
  name: 'Ville',
  limitKph: 50,
  scope: 'global',
  zoneId: null,
  vehicleIds: [],
  ...over,
})
const echantillon = (secondes: number, speedKph: number, zoneIds: string[] = []): SpeedSample => ({
  at: new Date(NOW.getTime() - (120 - secondes) * 1000),
  speedKph,
  zoneIds,
})
const regleVitesse = (over: Partial<ResolvedCondition> = {}) =>
  regle({
    trigger: 'overspeed',
    conditions: [cond({ field: 'speed_policy', operator: 'gt', value: 'sp1', ...over })],
    actions: [{ type: 'notify', value: '', channels: ['sms'] }],
  })

test.group('Moteur de règles — vitesse de conduite (domaine)', () => {
  test('portée de la politique : globale, zone où roule le véhicule, véhicules', ({ assert }) => {
    assert.isTrue(speedPolicyApplies(politique(), 'v1', null))
    const zone = politique({ scope: 'zone', zoneId: 'z1' })
    assert.isTrue(speedPolicyApplies(zone, 'v1', ['z1']))
    assert.isFalse(speedPolicyApplies(zone, 'v1', ['z2']))
    assert.isFalse(speedPolicyApplies(zone, 'v1', null))
    const vehicules = politique({ scope: 'vehicle', vehicleIds: ['v2'] })
    assert.isFalse(speedPolicyApplies(vehicules, 'v1', []))
    assert.isTrue(speedPolicyApplies(vehicules, 'v2', []))
  })

  test('vitesse > limite, ou = limite au km/h près', ({ assert }) => {
    const p = new Map([['sp1', politique()]])
    // « supérieure à » : strictement au-dessus de la limite (50 km/h)
    assert.equal(
      speedSampleMatches(regleVitesse(), echantillon(0, 51), p, 'v1', [])?.operator,
      'gt'
    )
    assert.isNull(speedSampleMatches(regleVitesse(), echantillon(0, 50), p, 'v1', []))
    // « égale à » : vitesse arrondie égale à la limite
    const egale = regleVitesse({ operator: 'eq' })
    assert.equal(speedSampleMatches(egale, echantillon(0, 50.4), p, 'v1', [])?.operator, 'eq')
    assert.isNull(speedSampleMatches(egale, echantillon(0, 52), p, 'v1', []))
    assert.isNull(speedSampleMatches(egale, echantillon(0, 48), p, 'v1', []))
    // politique inconnue ou inactive (absente), cible non visée, ancien opérateur
    assert.isNull(
      speedSampleMatches(regleVitesse({ value: 'sp9' }), echantillon(0, 80), p, 'v1', [])
    )
    assert.isNull(
      speedSampleMatches(
        regleVitesse({ target: { type: 'vehicle', id: 'v2' } }),
        echantillon(0, 80),
        p,
        'v1',
        []
      )
    )
    assert.isNull(
      speedSampleMatches(regleVitesse({ operator: 'gte' }), echantillon(0, 80), p, 'v1', [])
    )
  })

  test('une exécution par dépassement', ({ assert }) => {
    const matcher = (s: SpeedSample) =>
      s.speedKph >= 50
        ? { policy: politique(), speedKph: s.speedKph, operator: 'gt' as const }
        : null
    const lot = [
      echantillon(0, 40),
      echantillon(10, 55),
      echantillon(20, 70),
      echantillon(30, 45),
      echantillon(40, 60),
    ]
    assert.deepEqual(
      speedEpisodeSteps(lot, false, matcher).map((s) => s.type),
      ['start', 'end', 'start']
    )
    // dépassement déjà en cours avant le lot : pas de nouveau départ
    assert.deepEqual(
      speedEpisodeSteps([echantillon(0, 80), echantillon(10, 90)], true, matcher).map(
        (s) => s.type
      ),
      []
    )
  })
})

// ------------------------------------------------------------------ cas d'usage

class FakeReader implements RuleEvaluationReader {
  rules: RuleForEvaluation[] = []
  last: Date | null = null
  policies: SpeedPolicyForRule[] = []
  episode: { executionId: string; open: boolean } | null = null
  async speedPolicies() {
    return this.policies
  }
  async speedEpisode() {
    return this.episode
  }
  async activeRules(_org: string, trigger: string) {
    return this.rules.filter((r) => r.trigger === trigger)
  }
  async fleetsOfVehicle() {
    return ['f1']
  }
  async lastExecutionAt() {
    return this.last
  }
}
class FakeStore implements RuleExecutionStore {
  drafts: RuleExecutionDraft[] = []
  closed: string[] = []
  async closeSpeedEpisode(id: string) {
    this.closed.push(id)
  }
  async record(d: RuleExecutionDraft) {
    if (this.drafts.some((x) => x.dedupKey === d.dedupKey && x.rule.id === d.rule.id)) return null
    this.drafts.push(d)
    return { executionId: String(this.drafts.length), cutId: null }
  }
}
class FakeCuts implements RuleCutStore {
  list: PendingRuleCut[] = []
  resolved: { id: string; status: string; note?: string | null }[] = []
  attempts: string[] = []
  cut = false
  async waiting() {
    return this.list.filter((c) => !this.resolved.some((r) => r.id === c.id))
  }
  async engineAlreadyCut() {
    return this.cut
  }
  async recordAttempt(id: string) {
    this.attempts.push(id)
  }
  async resolve(id: string, o: { status: string; note?: string | null }) {
    this.resolved.push({ id, status: o.status, note: o.note })
    return true
  }
}
class FakeIssuer implements RuleEngineCommandIssuer {
  answers: { commandId: string | null; errorCode: string | null }[] = []
  calls = 0
  async cut() {
    const a = this.answers[this.calls++] ?? { commandId: 'cmd', errorCode: null }
    return { ...a, status: a.commandId ? 'sent' : null, errorMessage: a.errorCode }
  }
}
const horloge = { now: () => NOW }
const evenement = (over: Partial<DetectedEvent> = {}): DetectedEvent => ({
  code: 'geofence_entry',
  organizationId: 'org',
  vehicleId: 'v1',
  deviceId: 'd1',
  geofenceId: 'z1',
  occurredAt: NOW,
  location: { lat: 5.3, lng: -4.0 },
  speedKph: 30,
  thresholdValue: null,
  actualValue: null,
  subject: { type: 'vehicle', id: 'v1' },
  detail: 'Port',
  payload: {},
  dedupKey: 'k',
  ...over,
})
const pendante = (over: Partial<PendingRuleCut> = {}): PendingRuleCut => ({
  id: 'cut1',
  policyId: 'r1',
  executionId: '1',
  organizationId: 'org',
  vehicleId: 'v1',
  reason: 'Règle « Zone interdite » : Entrée de zone',
  attempts: 0,
  expiresAt: new Date(NOW.getTime() + 30 * 60_000),
  ...over,
})

test.group('Moteur de règles — cas d’usage', () => {
  const montage = () => {
    const reader = new FakeReader()
    const store = new FakeStore()
    const cuts = new FakeCuts()
    const issuer = new FakeIssuer()
    const process = new ProcessRuleEngineCuts(cuts, issuer, horloge)
    const evaluate = new EvaluateRules(reader, store, process, horloge, {
      maxEventAgeMinutes: 15,
      cutWaitMinutes: 30,
    })
    return { reader, store, cuts, issuer, evaluate }
  }

  test('événement enregistré → exécution unique, coupure différée (trames)', async ({ assert }) => {
    const { reader, store, issuer, evaluate } = montage()
    reader.rules = [regle()]
    const e = { event: evenement(), eventId: 'ev1' }
    await evaluate.onEvents({ events: [e], source: 'tracker' })
    await evaluate.onEvents({ events: [e], source: 'tracker' })
    assert.lengthOf(store.drafts, 1)
    assert.equal(store.drafts[0].dedupKey, 'event:ev1')
    assert.equal(store.drafts[0].context.eventLabel.length > 0, true)
    assert.deepEqual(
      store.drafts[0].plans.map((p) => p.type),
      ['notify', 'cut']
    )
    // Source « trames » : la coupure attend l'enregistrement des positions.
    assert.equal(issuer.calls, 0)
  })

  test('événement ancien, autre zone, délai de répit : rien', async ({ assert }) => {
    const { reader, store, evaluate } = montage()
    reader.rules = [regle()]
    await evaluate.onEvents({
      events: [
        { event: evenement({ occurredAt: new Date(NOW.getTime() - 3_600_000) }), eventId: 'a' },
        { event: evenement({ geofenceId: 'z2' }), eventId: 'b' },
      ],
      source: 'tracker',
    })
    reader.last = new Date(NOW.getTime() - 60_000)
    await evaluate.onEvents({ events: [{ event: evenement(), eventId: 'c' }], source: 'tracker' })
    assert.lengthOf(store.drafts, 0)
  })

  test('stationnement : une exécution par arrêt et par condition', async ({ assert }) => {
    const { reader, store, evaluate } = montage()
    reader.rules = [
      regle({
        trigger: 'parking_duration',
        conditions: [cond({ field: 'parking_duration', operator: 'gt', value: '30' })],
        actions: [{ type: 'notify', value: '', channels: ['sms'] }],
      }),
    ]
    const base = {
      organizationId: 'org',
      vehicleId: 'v1',
      stoppedSince: new Date('2026-12-09T09:00:00Z'),
      ended: false,
      at: NOW,
    }
    await evaluate.onStop({ ...base, minutes: 20 })
    await evaluate.onStop({ ...base, minutes: 35 })
    await evaluate.onStop({ ...base, minutes: 50 })
    assert.lengthOf(store.drafts, 1)
    assert.equal(store.drafts[0].context.stoppedMinutes, 35)
  })

  test('coupure : véhicule en mouvement → attente, puis émise à l’arrêt', async ({ assert }) => {
    const { cuts, issuer } = montage()
    const process = new ProcessRuleEngineCuts(cuts, issuer, horloge)
    cuts.list = [pendante()]
    issuer.answers = [
      { commandId: null, errorCode: 'E_VEHICLE_IN_MOTION' },
      { commandId: 'cmd-42', errorCode: null },
    ]
    const premier = await process.execute({ vehicleId: 'v1' })
    assert.deepEqual(premier, { issued: 0, waiting: 1, failed: 0, expired: 0 })
    assert.deepEqual(cuts.attempts, ['cut1'])
    const second = await process.execute({ vehicleId: 'v1' })
    assert.equal(second.issued, 1)
    assert.equal(cuts.resolved[0].status, 'issued')
  })

  test('coupure : refus définitif, échéance dépassée, moteur déjà coupé', async ({ assert }) => {
    const { cuts, issuer } = montage()
    const process = new ProcessRuleEngineCuts(cuts, issuer, horloge)
    cuts.list = [
      pendante({ id: 'a' }),
      pendante({ id: 'b', expiresAt: new Date(NOW.getTime() - 1000) }),
    ]
    issuer.answers = [{ commandId: null, errorCode: 'E_DEVICE_NO_RELAY' }]
    const r = await process.execute()
    assert.deepEqual(r, { issued: 0, waiting: 0, failed: 1, expired: 1 })

    const suite = montage()
    suite.cuts.list = [pendante({ id: 'c' })]
    suite.cuts.cut = true
    await new ProcessRuleEngineCuts(suite.cuts, suite.issuer, horloge).execute()
    assert.equal(suite.issuer.calls, 0)
    assert.equal(suite.cuts.resolved[0].status, 'issued')
  })

  test('vitesse de conduite : exécution au début du dépassement, fin enregistrée', async ({
    assert,
  }) => {
    const { reader, store, evaluate } = montage()
    reader.rules = [regleVitesse()]
    reader.policies = [politique({ limitKph: 60 })]
    await evaluate.onSpeed({
      organizationId: 'org',
      vehicleId: 'v1',
      samples: [echantillon(0, 50), echantillon(10, 64), echantillon(20, 72)],
    })
    assert.lengthOf(store.drafts, 1)
    assert.equal(store.drafts[0].context.limitKph, 60)
    assert.isTrue(store.drafts[0].context.episodeOpen)
    assert.include(store.drafts[0].context.detail ?? '', '64 km/h > 60 km/h (Ville)')

    reader.episode = { executionId: '1', open: true }
    await evaluate.onSpeed({
      organizationId: 'org',
      vehicleId: 'v1',
      samples: [echantillon(30, 70), echantillon(40, 40)],
    })
    assert.lengthOf(store.drafts, 1)
    assert.deepEqual(store.closed, ['1'])
  })
})
