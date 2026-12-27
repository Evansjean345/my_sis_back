import { test } from '@japa/runner'
import {
  canChangeOffer,
  daysUntil,
  dueReminderStage,
  effectiveFeatureKeys,
  isExpired,
  keysOutsideOffer,
  periodEndDate,
  reminderDedupKey,
  subscriptionTargetOf,
} from '#domain/billing/subscription_policy'
import { subscriptionNoticeRecipients } from '#domain/notification/email_policy'
import { EmailTemplates } from '#domain/notification/email_templates'
import {
  canDistributorProvision,
  canHaveDistributor,
  isRoleAllowedForKind,
  ownerRoleOf,
} from '#domain/identity/role_policy'
import { ProcessSubscriptionDeadlines } from '#application/billing/use_cases/process_subscription_deadlines'
import type {
  SubscriptionDeadline,
  SubscriptionDeadlineRepository,
} from '#application/billing/ports'
import type { EmailRequest, EmailSender } from '#application/notification/services/email_sender'

// ---------------------------------------------------------------- règles pures

test.group('Souscriptions — échéances (règles pures)', () => {
  test('jours restants, date de fin incluse', ({ assert }) => {
    assert.equal(daysUntil('2026-12-31', '2026-12-01'), 30)
    assert.equal(daysUntil('2026-12-04', '2026-12-04'), 0)
    assert.equal(daysUntil('2026-12-03', '2026-12-04'), -1)
    assert.isFalse(isExpired('2026-12-04', '2026-12-04'))
    assert.isTrue(isExpired('2026-12-03', '2026-12-04'))
    assert.isFalse(isExpired(null, '2026-12-04'))
  })

  test('palier de rappel : J-30, J-7, J-1, le plus proche seulement', ({ assert }) => {
    assert.isNull(dueReminderStage(31))
    assert.equal(dueReminderStage(30), 30)
    assert.equal(dueReminderStage(8), 30)
    assert.equal(dueReminderStage(7), 7)
    // passage manqué à J-7 : à J-5, c'est J-7 qui part, pas J-30
    assert.equal(dueReminderStage(5), 7)
    assert.equal(dueReminderStage(1), 1)
    // le dernier jour, J-1 vaut encore s'il n'est pas parti
    assert.equal(dueReminderStage(0), 1)
    assert.isNull(dueReminderStage(-1))
  })

  test('fin de période par défaut : début + N mois − 1 jour, fin de mois bornée', ({ assert }) => {
    assert.equal(periodEndDate('2026-12-04', 1), '2027-01-03')
    assert.equal(periodEndDate('2026-01-31', 1), '2026-02-27')
    assert.equal(periodEndDate('2026-12-01', 12), '2027-11-30')
    assert.equal(periodEndDate('2026-11-15', 3), '2027-02-14')
  })

  test('clé de rappel : par palier et date de fin (une prolongation relance)', ({ assert }) => {
    const a = reminderDedupKey('s1', 7, '2026-12-31', 'A@x.ci')
    assert.equal(a, reminderDedupKey('s1', 7, '2026-12-31', 'a@x.ci'))
    assert.notEqual(a, reminderDedupKey('s1', 7, '2027-01-31', 'a@x.ci'))
    assert.notEqual(a, reminderDedupKey('s1', 1, '2026-12-31', 'a@x.ci'))
  })

  test("changement d'offre : en cours seulement", ({ assert }) => {
    assert.isTrue(canChangeOffer('active'))
    assert.isTrue(canChangeOffer('suspended'))
    assert.isFalse(canChangeOffer('draft'))
    assert.isFalse(canChangeOffer('terminated'))
  })
})

test.group('Souscriptions — distributeur et client final (règles pures)', () => {
  test('cible : compte pour un distributeur, flotte sinon', ({ assert }) => {
    assert.equal(subscriptionTargetOf('distributor'), 'account')
    assert.equal(subscriptionTargetOf('end_client'), 'fleet')
  })

  test('une offre tient dans celle du distributeur si toutes ses clés y sont', ({ assert }) => {
    assert.deepEqual(keysOutsideOffer(['map', 'trips'], ['map', 'trips', 'reports']), [])
    assert.deepEqual(keysOutsideOffer(['map', 'alerts'], ['map', 'trips']), ['alerts'])
  })

  test('pages effectives : les siennes ∩ celles du distributeur', ({ assert }) => {
    assert.deepEqual(effectiveFeatureKeys(['map', 'trips'], null), ['map', 'trips'])
    assert.deepEqual(effectiveFeatureKeys(['map', 'trips', 'alerts'], ['map', 'alerts']), [
      'map',
      'alerts',
    ])
    // distributeur sans offre active : plus aucune page
    assert.deepEqual(effectiveFeatureKeys(['map'], []), [])
  })

  test('rôles : propriétaire selon le type, rôles système bornés au type', ({ assert }) => {
    assert.equal(ownerRoleOf('end_client'), 'end_client')
    assert.equal(ownerRoleOf('distributor'), 'distributor')
    const sys = (code: string) => ({ id: code, code, organizationId: null, permissions: [] })
    assert.isTrue(isRoleAllowedForKind(sys('end_client'), 'end_client'))
    assert.isFalse(isRoleAllowedForKind(sys('distributor'), 'end_client'))
    assert.isFalse(isRoleAllowedForKind(sys('super_admin'), 'distributor'))
    assert.isTrue(
      isRoleAllowedForKind(
        { id: 'x', code: 'chef', organizationId: 'org', permissions: [] },
        'end_client'
      )
    )
    assert.isTrue(canDistributorProvision(sys('end_client')))
    assert.isFalse(canDistributorProvision(sys('super_admin')))
    assert.isTrue(canHaveDistributor('end_client'))
    assert.isFalse(canHaveDistributor('distributor'))
  })

  test('destinataires : contact + propriétaires, dédoublonnés, adresses invalides écartées', ({
    assert,
  }) => {
    const r = subscriptionNoticeRecipients({
      organizationContactEmail: 'contact@kone.ci',
      organizationName: 'Koné',
      owners: [
        { email: 'Contact@kone.ci', name: 'Doublon' },
        { email: 'direction@kone.ci', name: 'Direction' },
        { email: 'pas-une-adresse', name: 'X' },
      ],
    })
    assert.deepEqual(
      r.map((d) => d.email),
      ['contact@kone.ci', 'direction@kone.ci']
    )
  })

  test('modèles : rappel et avis de fin, HTML échappé', ({ assert }) => {
    const rappel = EmailTemplates.subscriptionReminder({
      brand: 'SISBM',
      reference: 'SUB-2026-00001',
      organizationName: 'Koné <script>',
      offerName: 'Gold',
      vehicleGroupName: 'Camions',
      endDate: '2026-12-31',
      daysLeft: 7,
    })
    assert.equal(rappel.templateCode, 'billing.subscription_reminder')
    assert.include(rappel.subject, 'dans 7 jours')
    assert.notInclude(rappel.html, '<script>')
    const fin = EmailTemplates.subscriptionEnded({
      brand: 'SISBM',
      reference: 'SUB-2026-00001',
      organizationName: 'Koné',
      offerName: 'Gold',
      vehicleGroupName: null,
      endDate: '2026-12-31',
      forDistributor: true,
    })
    assert.equal(fin.templateCode, 'billing.subscription_ended')
    assert.include(fin.subject, 'de Koné')
  })
})

// ---------------------------------------------------------------- cas d'usage

function echeance(overrides: Partial<SubscriptionDeadline> = {}): SubscriptionDeadline {
  return {
    id: 'sub-1',
    reference: 'SUB-2026-00001',
    status: 'active',
    endDate: '2026-12-11',
    organizationId: 'org-client',
    organizationName: 'Client',
    organizationContactEmail: 'contact@client.ci',
    distributorId: null,
    offerName: 'Gold',
    vehicleGroupName: 'Camions',
    ...overrides,
  }
}

function monde(lignes: SubscriptionDeadline[]) {
  const envois: EmailRequest[] = []
  const cles = new Set<string>()
  const terminees: string[] = []
  const audit: string[] = []
  const repo: SubscriptionDeadlineRepository = {
    async dueWithin() {
      return lignes
    },
    async expire(id) {
      if (terminees.includes(id)) return false
      terminees.push(id)
      return true
    },
    async owners(orgId) {
      return orgId === 'org-distrib'
        ? [{ userId: 'u-d', email: 'chef@distrib.ci', name: 'Chef distrib' }]
        : [{ userId: 'u-c', email: 'direction@client.ci', name: 'Direction' }]
    },
    async members(orgId) {
      return orgId === 'org-distrib'
        ? [{ userId: 'u-d', email: 'chef@distrib.ci', name: 'Chef distrib' }]
        : [
            { userId: 'u-c', email: 'direction@client.ci', name: 'Direction' },
            { userId: 'u-o', email: 'operateur@client.ci', name: 'Opérateur' },
          ]
    },
    async contact() {
      return { name: 'Distrib', email: 'contact@distrib.ci' }
    },
  }
  const email = {
    async send(req: EmailRequest) {
      if (req.dedupKey && cles.has(req.dedupKey)) return { status: 'duplicate' as const }
      if (req.dedupKey) cles.add(req.dedupKey)
      envois.push(req)
      return { status: 'sent' as const, notificationId: 'n', providerMessageId: 'p' }
    },
  } as unknown as EmailSender
  const uc = new ProcessSubscriptionDeadlines(
    repo,
    email,
    {
      async record(e) {
        audit.push(e.action)
      },
    },
    { now: () => new Date('2026-12-04T10:00:00Z') },
    { brand: 'SISBM', emails: true, timezone: 'Africa/Abidjan' }
  )
  return { uc, envois, terminees, audit }
}

test.group('Souscriptions — cas d’usage des échéances', () => {
  test('J-7 : un rappel au contact et à TOUS les membres, une seule fois', async ({ assert }) => {
    const m = monde([echeance({ endDate: '2026-12-11' })])
    const r1 = await m.uc.execute()
    assert.isTrue(r1.ok)
    if (!r1.ok) return
    assert.equal(r1.value.today, '2026-12-04')
    assert.equal(r1.value.remindersSent, 3)
    assert.deepEqual(
      m.envois.map((e) => e.to),
      ['contact@client.ci', 'direction@client.ci', 'operateur@client.ci']
    )
    assert.equal(m.envois[0].templateCode, 'billing.subscription_reminder')
    assert.equal(m.envois[1].recipientUserId, 'u-c')

    // second passage le même jour : rien de plus
    const r2 = await m.uc.execute()
    assert.isTrue(r2.ok)
    if (r2.ok) assert.equal(r2.value.remindersSent, 0)
    assert.lengthOf(m.envois, 3)
  })

  test('avant J-30 : rien ; entre deux paliers, seul le palier atteint part une fois', async ({
    assert,
  }) => {
    const loin = monde([echeance({ endDate: '2027-01-04' })]) // J-31
    await loin.uc.execute()
    assert.lengthOf(loin.envois, 0)

    // J-20 : le palier atteint est J-30 (rattrapé s'il a été manqué), une seule fois
    const m = monde([echeance({ endDate: '2026-12-24' })])
    const r1 = await m.uc.execute()
    const r2 = await m.uc.execute({ today: '2026-12-05' })
    assert.isTrue(r1.ok && r2.ok)
    if (r1.ok) assert.equal(r1.value.entries[0].stage, 30)
    assert.lengthOf(m.envois, 3)
  })

  test('échue : terminée, tracée, avis au client ET à son distributeur', async ({ assert }) => {
    const m = monde([echeance({ endDate: '2026-12-03', distributorId: 'org-distrib' })])
    const r = await m.uc.execute()
    assert.isTrue(r.ok)
    if (!r.ok) return
    assert.equal(r.value.expired, 1)
    assert.deepEqual(m.terminees, ['sub-1'])
    assert.deepEqual(m.audit, ['billing.subscription.expired'])
    assert.deepEqual(
      m.envois.map((e) => e.to),
      [
        'contact@client.ci',
        'direction@client.ci',
        'operateur@client.ci',
        'contact@distrib.ci',
        'chef@distrib.ci',
      ]
    )
    assert.isTrue(m.envois.every((e) => e.templateCode === 'billing.subscription_ended'))
    assert.include(m.envois[3].subject, 'de Client')
  })

  test('simulation : rien terminé, rien envoyé', async ({ assert }) => {
    const m = monde([
      echeance({ endDate: '2026-12-03' }),
      echeance({ id: 's2', endDate: '2026-12-05' }),
    ])
    const r = await m.uc.execute({ dryRun: true })
    assert.isTrue(r.ok)
    if (!r.ok) return
    assert.equal(r.value.expired, 1)
    assert.deepEqual(
      r.value.entries.map((e) => [e.action, e.stage]),
      [
        ['expired', null],
        ['reminder', 1],
      ]
    )
    assert.lengthOf(m.terminees, 0)
    assert.lengthOf(m.envois, 0)
  })

  test('jour de référence forcé (--date)', async ({ assert }) => {
    const m = monde([echeance({ endDate: '2026-12-31' })])
    const r = await m.uc.execute({ today: '2026-12-01' })
    assert.isTrue(r.ok)
    if (r.ok) assert.equal(r.value.entries[0].stage, 30)
  })
})
