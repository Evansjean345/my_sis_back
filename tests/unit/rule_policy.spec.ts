import { test } from '@japa/runner'
import {
  EVENT_TYPES,
  PUSH_ONLY_EVENT_TYPES,
  RULE_TRIGGERS,
} from '#domain/policy/code_legacy/rule/rule_event_types'
import type { RuleReferences } from '#domain/policy/code_legacy/rule/rule_types'
import {
  actionValue,
  conditionTarget,
  conditionValue,
  geofenceAlerts,
  geofenceProblem,
  notificationChannels,
  resolveConditions,
  ruleFieldsForEvent,
  ruleOperatorsFor,
  ruleProblem,
  siteProblem,
  speedPolicyProblem,
  zoneIdsOf,
} from '#domain/policy/rule_policy'

const base = {
  name: 'Sortie du dépôt',
  trigger: 'geofence_exit' as const,
  conditions: [{ field: 'zone' as const, operator: 'outside' as const, value: 'z1' }],
  actions: [{ type: 'notify' as const, value: '', channels: ['push'] }],
}

test.group('Règles — cohérence', () => {
  test('règle valide', ({ assert }) => {
    assert.isNull(ruleProblem(base))
  })

  test('au moins une action : notification ou coupure moteur, sans doublon', ({ assert }) => {
    assert.equal(ruleProblem({ ...base, actions: [] }), 'Ajoutez au moins une action.')
    assert.isNull(
      ruleProblem({
        ...base,
        actions: [...base.actions, { type: 'command', value: actionValue('command', '') }],
      })
    )
    for (const type of ['alert', 'incident'] as const) {
      assert.match(
        ruleProblem({ ...base, actions: [{ type, value: 'critical' }] })!,
        /notification ou couper le moteur/
      )
    }
    assert.match(
      ruleProblem({ ...base, actions: [...base.actions, ...base.actions] })!,
      /qu'une fois/
    )
    assert.equal(actionValue('command', 'autre'), 'engine_cut')
  })

  test('un opérateur par condition : une autre condition prend un autre opérateur', ({
    assert,
  }) => {
    const parking = {
      ...base,
      trigger: 'parking_duration' as const,
      conditions: [
        { field: 'parking_duration' as const, operator: 'gt' as const, value: '10' },
        { field: 'parking_duration' as const, operator: 'lt' as const, value: '30' },
      ],
    }
    assert.isNull(ruleProblem(parking))
    assert.match(
      ruleProblem({
        ...parking,
        conditions: [
          ...parking.conditions,
          { field: 'parking_duration' as const, operator: 'gt' as const, value: '20' },
        ],
      })!,
      /qu’à une seule condition/
    )
    // Sortie de zone : un seul opérateur (« à l'extérieur de »), donc une seule condition.
    assert.match(
      ruleProblem({
        ...base,
        conditions: [...base.conditions, { ...base.conditions[0], value: 'z2' }],
      })!,
      /qu’à une seule condition/
    )
  })

  test('les 7 règles et leur condition obligatoire', ({ assert }) => {
    assert.deepEqual(
      [...RULE_TRIGGERS],
      [
        'overspeed',
        'geofence_exit',
        'geofence_entry',
        'site_entry',
        'site_exit',
        'schedule_violation',
        'parking_duration',
      ]
    )
    assert.match(ruleProblem({ ...base, conditions: [] })!, /condition de la règle/)
    assert.match(ruleProblem({ ...base, trigger: 'sos', conditions: [] })!, /ne se configure pas/)
  })

  test('opérateurs de chaque règle (référentiel du backend)', ({ assert }) => {
    assert.deepEqual(ruleOperatorsFor('overspeed', 'speed_policy'), ['gt', 'eq'])
    assert.deepEqual(ruleOperatorsFor('geofence_exit', 'zone'), ['outside'])
    assert.deepEqual(ruleOperatorsFor('geofence_entry', 'zone'), ['in'])
    assert.deepEqual(ruleOperatorsFor('site_entry', 'site'), ['eq'])
    assert.deepEqual(ruleOperatorsFor('site_exit', 'site'), ['eq'])
    assert.deepEqual(ruleOperatorsFor('schedule_violation', 'schedule'), ['eq', 'neq'])
    assert.deepEqual(ruleOperatorsFor('parking_duration', 'parking_duration'), ['eq', 'lt', 'gt'])
  })

  test('vitesse de conduite : > ou = limite d’une politique du Contrôle de vitesse', ({
    assert,
  }) => {
    assert.equal(conditionValue('overspeed', 'speed_policy', ' p1 '), 'p1')
    const vitesse = (
      field: 'speed' | 'speed_policy',
      operator: 'gte' | 'eq' | 'gt',
      value: string
    ) =>
      ruleProblem({
        ...base,
        trigger: 'overspeed',
        conditions: [{ field, operator, value }],
      })
    assert.isNull(vitesse('speed_policy', 'gt', 'p1'))
    assert.isNull(vitesse('speed_policy', 'eq', 'p1'))
    assert.match(vitesse('speed_policy', 'gt', '')!, /Contrôle de vitesse/)
    assert.match(vitesse('speed_policy', 'gte', 'p1')!, /opérateur/)
    // « > » et « = » : une condition chacun, pas deux fois le même.
    const deux = (a: 'gt' | 'eq', b: 'gt' | 'eq') =>
      ruleProblem({
        ...base,
        trigger: 'overspeed',
        conditions: [
          { field: 'speed_policy', operator: a, value: 'p1' },
          { field: 'speed_policy', operator: b, value: 'p2' },
        ],
      })
    assert.isNull(deux('gt', 'eq'))
    assert.match(deux('gt', 'gt')!, /qu’à une seule condition/)
    assert.match(vitesse('speed', 'gt', '90')!, /ne correspond pas à l'événement/)
  })

  test('temps de stationnement : = / < / > (≠ retiré)', ({ assert }) => {
    const op = (operator: 'eq' | 'neq' | 'lt' | 'gt') =>
      ruleProblem({
        ...base,
        trigger: 'parking_duration',
        conditions: [{ field: 'parking_duration', operator, value: '30' }],
      })
    assert.isNull(op('eq'))
    assert.isNull(op('lt'))
    assert.isNull(op('gt'))
    assert.match(op('neq')!, /opérateur/)
  })

  test('temps de stationnement : minutes entières entre 1 et 10080', ({ assert }) => {
    const parking = (value: string) =>
      ruleProblem({
        ...base,
        trigger: 'parking_duration',
        conditions: [{ field: 'parking_duration', operator: 'gt', value }],
      })
    assert.isNull(parking('30'))
    assert.match(parking('0')!, /minutes/)
    assert.match(parking('12.5')!, /minutes/)
    assert.match(parking('20000')!, /minutes/)
  })

  test("la condition correspond à l'événement et à son opérateur", ({ assert }) => {
    assert.deepEqual(ruleFieldsForEvent('overspeed'), ['speed_policy'])
    assert.deepEqual(ruleFieldsForEvent('site_entry'), ['site'])
    assert.deepEqual(ruleFieldsForEvent('sos'), [])
    assert.match(ruleProblem({ ...base, trigger: 'overspeed' })!, /ne correspond pas à l'événement/)
    assert.match(
      ruleProblem({
        ...base,
        conditions: [{ field: 'zone', operator: 'gt', value: 'z1' }],
      })!,
      /opérateur/
    )
  })

  test('entrée et sortie de zone : plusieurs zones en OU, dédoublonnées', ({ assert }) => {
    assert.deepEqual(
      zoneIdsOf('geofence_exit', {
        field: 'zone',
        operator: 'eq',
        value: '',
        values: ['a', 'b', 'a'],
      }),
      ['a', 'b']
    )
    // Entrée de zone : les zones choisies (`values`) priment sur `value`.
    assert.deepEqual(
      zoneIdsOf('geofence_entry', { field: 'zone', operator: 'in', value: 'a', values: ['b'] }),
      ['b']
    )
    // Autre règle : une seule valeur.
    assert.deepEqual(
      zoneIdsOf('site_entry', { field: 'zone', operator: 'eq', value: 'a', values: ['b'] }),
      ['a']
    )
  })

  test('cible véhicule ou flotte obligatoire si choisie', ({ assert }) => {
    assert.match(
      ruleProblem({
        ...base,
        conditions: [{ ...base.conditions[0], target: { type: 'fleet', id: '' } }],
      })!,
      /flotte/
    )
  })

  test('notification : push toujours, SMS / e-mail hors événements push seul', ({ assert }) => {
    assert.deepEqual(notificationChannels('overspeed', ['sms', 'email', 'fax']), [
      'push',
      'sms',
      'email',
    ])
    assert.deepEqual(notificationChannels('sos', ['sms']), ['push'])
  })
})

test.group('Zones et politiques de vitesse', () => {
  const zone = {
    name: 'Dépôt',
    shape: 'circle' as const,
    center: { lat: 5.3, lng: -4 },
    radiusM: 400,
    points: [],
  }

  test('cercle de 50 m minimum, polygone de 3 sommets', ({ assert }) => {
    assert.isNull(geofenceProblem(zone))
    assert.match(geofenceProblem({ ...zone, radiusM: 20 })!, /50 m/)
    assert.match(
      geofenceProblem({ ...zone, shape: 'polygon', points: [zone.center] })!,
      /3 sommets/
    )
  })

  test("point d'intérêt : nom, point placé sur la carte, rayon", ({ assert }) => {
    const site = { name: 'Agence Plateau', position: { lat: 5.32, lng: -4.02 }, radiusM: 100 }
    assert.isNull(siteProblem(site))
    assert.match(siteProblem({ ...site, name: ' ' })!, /Nom/)
    assert.match(siteProblem({ ...site, position: null })!, /carte/)
    assert.match(siteProblem({ ...site, radiusM: 5 })!, /Rayon/)
  })

  test('une zone est surveillée à l’entrée et à la sortie (plus de type)', ({ assert }) => {
    assert.deepEqual(geofenceAlerts(), { alertOnEntry: true, alertOnExit: true })
  })

  test('politique : limite, zone ou véhicules selon la portée', ({ assert }) => {
    const p = {
      name: 'Ville',
      scope: 'global' as const,
      zoneId: null,
      vehicleIds: [],
      limitKph: 50,
    }
    assert.isNull(speedPolicyProblem(p))
    // Limite autorisée : SPEED_LIMIT_MIN_KPH (5) – SPEED_LIMIT_MAX_KPH (400).
    assert.isNull(speedPolicyProblem({ ...p, limitKph: 250 }))
    assert.match(speedPolicyProblem({ ...p, limitKph: 401 })!, /5 et 400/)
    assert.match(speedPolicyProblem({ ...p, limitKph: 4 })!, /5 et 400/)
    assert.match(speedPolicyProblem({ ...p, scope: 'zone' })!, /zone/)
    assert.match(speedPolicyProblem({ ...p, scope: 'vehicle' })!, /véhicule/)
  })
})

test.group('Règles — référentiel', () => {
  test('towing, tamper et harsh_driving ne sont plus des déclencheurs', ({ assert }) => {
    for (const removed of ['towing', 'tamper', 'harsh_driving']) {
      assert.notInclude(EVENT_TYPES as readonly string[], removed)
      assert.notInclude(PUSH_ONLY_EVENT_TYPES as readonly string[], removed)
    }
    assert.lengthOf(EVENT_TYPES, 13)
  })

  test('cible normalisée', ({ assert }) => {
    assert.deepEqual(conditionTarget(), { type: 'all' })
    assert.deepEqual(conditionTarget({ type: 'fleet' }), { type: 'fleet', id: '' })
    assert.deepEqual(conditionTarget({ type: 'vehicle', id: 'v1' }), { type: 'vehicle', id: 'v1' })
  })
})

test.group('Règles — références du client', () => {
  const refs: RuleReferences = {
    speedPolicies: new Map([
      ['p1', { name: 'Limite générale', active: true }],
      ['p2', { name: 'Ancienne', active: false }],
    ]),
    zones: new Map([
      ['z1', { name: 'Dépôt', active: true, alertOnEntry: true, alertOnExit: true }],
      ['z2', { name: 'Port', active: true, alertOnEntry: true, alertOnExit: true }],
      ['z3', { name: 'Ancienne zone', active: false, alertOnEntry: true, alertOnExit: true }],
    ]),
    sites: new Map([
      ['p1', { name: 'Agence Plateau', active: true }],
      ['p9', { name: 'Ancien site', active: false }],
    ]),
    schedules: new Map([['s1', { name: 'Semaine', active: true }]]),
    vehicles: new Map([
      ['v1', { registration: 'AB-1234-CI', active: true }],
      ['v2', { registration: 'CD-5678-CI', active: false }],
    ]),
    fleets: new Map([['f1', { name: 'Flotte Bus' }]]),
  }

  test('libellés calculés et cible résolue', ({ assert }) => {
    const r = resolveConditions(
      'overspeed',
      [{ field: 'speed_policy', operator: 'eq', value: 'p1', target: { type: 'fleet', id: 'f1' } }],
      refs
    )
    assert.notProperty(r, 'problem')
    if ('conditions' in r) {
      assert.equal(r.conditions[0].valueLabel, 'Limite générale')
      assert.deepEqual(r.conditions[0].target, { type: 'fleet', id: 'f1', label: 'Flotte Bus' })
      assert.equal(r.conditions[0].id, 'c1')
    }
  })

  test('sortie de zone : plusieurs zones, chacune active', ({ assert }) => {
    const ok = resolveConditions(
      'geofence_exit',
      [{ field: 'zone', operator: 'outside', value: '', values: ['z1', 'z2'] }],
      refs
    )
    assert.deepEqual('conditions' in ok ? ok.conditions[0].valueLabels : null, ['Dépôt', 'Port'])
    const ko = resolveConditions(
      'geofence_exit',
      [{ field: 'zone', operator: 'outside', value: '', values: ['z1', 'z3'] }],
      refs
    )
    assert.match('problem' in ko ? ko.problem : '', /active/)
  })

  test('entrée de zone : plusieurs zones, comme la sortie', ({ assert }) => {
    const r = resolveConditions(
      'geofence_entry',
      [{ field: 'zone', operator: 'in', value: '', values: ['z1', 'z2', 'z1'] }],
      refs
    )
    assert.deepEqual('conditions' in r ? r.conditions[0].values : null, ['z1', 'z2'])
    assert.deepEqual('conditions' in r ? r.conditions[0].valueLabels : null, ['Dépôt', 'Port'])
  })

  test('entrée de zone : « à l’intérieur de » une zone active', ({ assert }) => {
    for (const value of ['z1', 'z2']) {
      const r = resolveConditions(
        'geofence_entry',
        [{ field: 'zone', operator: 'in', value }],
        refs
      )
      assert.isTrue('conditions' in r)
    }
    const ko = resolveConditions(
      'geofence_entry',
      [{ field: 'zone', operator: 'in', value: 'z3' }],
      refs
    )
    assert.match('problem' in ko ? ko.problem : '', /active/)
  })

  test('zone : seuls « à l’intérieur de » (entrée) et « à l’extérieur de » (sortie)', ({
    assert,
  }) => {
    const zone = (
      trigger: 'geofence_entry' | 'geofence_exit',
      operator: 'in' | 'outside' | 'eq' | 'neq'
    ) => ruleProblem({ ...base, trigger, conditions: [{ field: 'zone', operator, value: 'z1' }] })
    assert.isNull(zone('geofence_entry', 'in'))
    assert.isNull(zone('geofence_exit', 'outside'))
    for (const operator of ['eq', 'neq', 'outside'] as const) {
      assert.isNotNull(zone('geofence_entry', operator))
    }
    for (const operator of ['eq', 'neq', 'in'] as const) {
      assert.isNotNull(zone('geofence_exit', operator))
    }
  })

  test("site : point d'intérêt actif du client", ({ assert }) => {
    const ok = resolveConditions(
      'site_entry',
      [{ field: 'site', operator: 'eq', value: 'p1' }],
      refs
    )
    assert.equal('conditions' in ok ? ok.conditions[0].valueLabel : null, 'Agence Plateau')
    for (const value of ['p9', 'inconnu']) {
      const ko = resolveConditions('site_exit', [{ field: 'site', operator: 'eq', value }], refs)
      assert.match('problem' in ko ? ko.problem : '', /point d'intérêt actif/)
    }
  })

  test('références inactives ou inconnues refusées', ({ assert }) => {
    const policy = resolveConditions(
      'overspeed',
      [{ field: 'speed_policy', operator: 'eq', value: 'p2' }],
      refs
    )
    assert.match('problem' in policy ? policy.problem : '', /politique de vitesse active/)
    const vehicle = resolveConditions(
      'overspeed',
      [
        {
          field: 'speed_policy',
          operator: 'eq',
          value: 'p1',
          target: { type: 'vehicle', id: 'v2' },
        },
      ],
      refs
    )
    assert.match('problem' in vehicle ? vehicle.problem : '', /véhicule choisi/)
    const fleet = resolveConditions(
      'schedule_violation',
      [
        {
          field: 'schedule',
          operator: 'eq',
          value: 's1',
          target: { type: 'fleet', id: 'inconnue' },
        },
      ],
      refs
    )
    assert.match('problem' in fleet ? fleet.problem : '', /flotte choisie/)
  })
})
