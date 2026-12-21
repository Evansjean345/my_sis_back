import { test } from '@japa/runner'
import {
  DEFAULT_DRIVER_SCORE_POINTS,
  type DriverScoreCriterion,
} from '#domain/fleet/code_legacy/driver_scoring'
import {
  assignmentState,
  computeDriverScore,
  EMPTY_DRIVER_ACTIVITY,
  rankByScore,
  validateAssignmentPeriod,
  validateScorePoints,
} from '#domain/fleet/driver_score_policy'

const zero = Object.fromEntries(
  Object.keys(DEFAULT_DRIVER_SCORE_POINTS).map((k) => [k, 0])
) as Record<DriverScoreCriterion, number>

test.group('conducteurs · score de conduite', () => {
  test('base 100, malus et bonus signés, borné entre 0 et 100', ({ assert }) => {
    const m = {
      ...EMPTY_DRIVER_ACTIVITY,
      trips: 10,
      distanceMeters: 450_000, // 4,5 tranches de 100 km
      overspeed: 3,
      siteEntries: 4,
    }
    const r = computeDriverScore(m, { ...zero, overspeed: -5, site_entry: 2, distance_100km: 1 })
    // 100 − 15 + 8 + 4,5 = 97,5 → 98
    assert.equal(r.pointsTotal, -2.5)
    assert.equal(r.score, 98)
    const lignes = Object.fromEntries(r.lines.map((l) => [l.criterion, l]))
    assert.deepInclude(lignes.overspeed, { quantity: 3, points: -5, total: -15 })
    assert.deepInclude(lignes.distance_100km, { quantity: 4.5, total: 4.5 })

    const pire = computeDriverScore({ ...m, overspeed: 40 }, { ...zero, overspeed: -5 })
    assert.equal(pire.score, 0)
    const meilleur = computeDriverScore(m, { ...zero, site_entry: 50 })
    assert.equal(meilleur.score, 100)
  })

  test('durées converties en heures : stationnement et temps en zone', ({ assert }) => {
    const m = {
      ...EMPTY_DRIVER_ACTIVITY,
      trips: 2,
      stops: 1,
      parkingSeconds: 5400,
      geofenceSeconds: 1800,
    }
    const r = computeDriverScore(m, { ...zero, parking_hour: -2, geofence_hour: 4, stop: -1 })
    // 1,5 h × −2 + 0,5 h × 4 − 1 = −2
    assert.equal(r.pointsTotal, -2)
    assert.equal(r.score, 98)
  })

  test('sans activité sur la période : pas de note, classé après les autres', ({ assert }) => {
    assert.isNull(computeDriverScore(EMPTY_DRIVER_ACTIVITY, DEFAULT_DRIVER_SCORE_POINTS).score)
    const classement = rankByScore([
      { name: 'Zoé', score: null },
      { name: 'Ali', score: 80 },
      { name: 'Bea', score: 92 },
      { name: 'Cyr', score: 80 },
    ])
    assert.deepEqual(
      classement.map((r) => [r.name, r.rank]),
      [
        ['Bea', 1],
        ['Ali', 2],
        ['Cyr', 2],
        ['Zoé', null],
      ]
    )
  })

  test('barème : critère connu et points de −100 à +100', ({ assert }) => {
    assert.isTrue(validateScorePoints({ overspeed: -7.5, site_entry: 3 }).ok)
    const inconnu = validateScorePoints({ hard_braking: -3 })
    assert.isFalse(inconnu.ok)
    if (!inconnu.ok) assert.equal(inconnu.error.code, 'E_DRIVER_SCORE_UNKNOWN_CRITERION')
    const hors = validateScorePoints({ overspeed: -150 })
    if (!hors.ok) assert.equal(hors.error.code, 'E_DRIVER_SCORE_POINTS_RANGE')
    assert.isFalse(hors.ok)
  })
})

test.group('conducteurs · affectations', () => {
  test('période : fin ≥ début ; temporaire avec date de fin', ({ assert }) => {
    assert.isTrue(
      validateAssignmentPeriod({ kind: 'principal', startsOn: '2026-12-01', endsOn: null }).ok
    )
    const inverse = validateAssignmentPeriod({
      kind: 'principal',
      startsOn: '2026-12-10',
      endsOn: '2026-12-01',
    })
    if (!inverse.ok) assert.equal(inverse.error.code, 'E_DRIVER_ASSIGNMENT_DATES')
    assert.isFalse(inverse.ok)
    const sansFin = validateAssignmentPeriod({
      kind: 'temporary',
      startsOn: '2026-12-10',
      endsOn: null,
    })
    if (!sansFin.ok) assert.equal(sansFin.error.code, 'E_DRIVER_ASSIGNMENT_END_REQUIRED')
    assert.isFalse(sansFin.ok)
  })

  test('état à une date : à venir, en cours (bornes incluses), terminée', ({ assert }) => {
    const p = { startsOn: '2026-12-10', endsOn: '2026-12-20' }
    assert.equal(assignmentState(p, '2026-12-09'), 'upcoming')
    assert.equal(assignmentState(p, '2026-12-10'), 'current')
    assert.equal(assignmentState(p, '2026-12-20'), 'current')
    assert.equal(assignmentState(p, '2026-12-21'), 'ended')
    assert.equal(assignmentState({ startsOn: '2026-01-01', endsOn: null }, '2030-01-01'), 'current')
  })
})
