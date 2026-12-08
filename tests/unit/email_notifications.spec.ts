import { test } from '@japa/runner'
import type { AuditLogger, ExecutionContext, OutboxMessage } from '#application/ports'
import type {
  EmailSenderDirectory,
  IncidentNotificationContact,
  NotificationContactReader,
} from '#application/notification/ports'
import type { EmailRequest, EmailOutcome } from '#application/notification/services/email_sender'
import type { EmailSender } from '#application/notification/services/email_sender'
import { SendAdminEmail } from '#application/notification/use_cases/email_admin_use_cases'
import {
  IncidentNotifications,
  type AlertChannelDeps,
} from '#application/notification/handlers/incident_notifications'
import type { AlertChannelSetting } from '#domain/notification/code_legacy/alert/alert_channels'
import type { SmsSender, SmsRequest } from '#application/notification/services/sms_sender'
import type { PushSender, PushRequest } from '#application/notification/services/push_sender'
import {
  adminEmailProblem,
  attachmentsProblem,
  base64Bytes,
  criticalAlertRecipients,
  incidentEmailRecipients,
  textToHtml,
} from '#domain/notification/email_policy'

const SENDERS = [
  { id: '1', name: 'SISBM', email: 'securitesisbm@gmail.com', active: true },
  { id: '2', name: 'Ancien', email: 'ancien@sisbm.ci', active: false },
]
const CONTEXTE: ExecutionContext = {
  actorId: 'u1',
  actorType: 'user',
  organizationId: 'org-sisbm',
  requestId: 'test',
}
const brouillon = (over = {}) => ({
  senderEmail: 'securitesisbm@gmail.com',
  recipients: [{ email: 'evansjean345@gmail.com', name: 'Utilisateur Test' }],
  subject: 'Test API Brevo',
  message: "Bonjour, l'intégration API fonctionne !",
  attachments: [],
  ...over,
})

class FakeEmail {
  readonly envois: EmailRequest[] = []
  constructor(
    private readonly issue: (r: EmailRequest) => EmailOutcome = () => ({
      status: 'sent',
      notificationId: 'n1',
      providerMessageId: '<id@smtp-relay.mailin.fr>',
    })
  ) {}
  async send(r: EmailRequest) {
    this.envois.push(r)
    return this.issue(r)
  }
}
const annuaire: EmailSenderDirectory = { provider: 'brevo', listSenders: async () => SENDERS }
const audit = () => {
  const actions: string[] = []
  const logger: AuditLogger = { record: async (e) => void actions.push(e.action) }
  return { logger, actions }
}

test.group('e-mails · règles', () => {
  test('expéditeur Brevo actif obligatoire', ({ assert }) => {
    assert.isNull(adminEmailProblem(brouillon(), SENDERS))
    assert.match(adminEmailProblem(brouillon({ senderEmail: 'x@y.ci' }), SENDERS)!, /n'existe pas/)
    assert.match(
      adminEmailProblem(brouillon({ senderEmail: 'ancien@sisbm.ci' }), SENDERS)!,
      /activé/
    )
  })

  test('destinataires, objet et message', ({ assert }) => {
    assert.match(adminEmailProblem(brouillon({ recipients: [] }), SENDERS)!, /destinataire/)
    assert.match(
      adminEmailProblem(brouillon({ recipients: [{ email: 'pas-une-adresse' }] }), SENDERS)!,
      /invalide/
    )
    assert.match(adminEmailProblem(brouillon({ subject: '  ' }), SENDERS)!, /objet/)
    assert.match(adminEmailProblem(brouillon({ message: ' ' }), SENDERS)!, /vide/)
    // Un rapport peut partir sans texte : la pièce jointe suffit.
    assert.isNull(
      adminEmailProblem(
        brouillon({
          message: '',
          attachments: [{ name: 'rapport.pdf', contentBase64: 'JVBERi0x' }],
        }),
        SENDERS
      )
    )
  })

  test('pièces jointes : format, nombre, taille', ({ assert }) => {
    assert.equal(base64Bytes('JVBERi0x'), 6)
    assert.match(attachmentsProblem([{ name: 'virus.exe', contentBase64: 'AAAA' }])!, /refusée/)
    assert.match(attachmentsProblem([{ name: 'a.pdf', contentBase64: '<html>' }])!, /base64/)
    const six = Array.from({ length: 6 }, (_, i) => ({ name: `r${i}.pdf`, contentBase64: 'AAAA' }))
    assert.match(attachmentsProblem(six)!, /Au plus 5/)
    const lourd = [{ name: 'gros.xlsx', contentBase64: 'A'.repeat(12 * 1024 * 1024) }]
    assert.match(attachmentsProblem(lourd)!, /Mo/)
  })

  test('texte saisi échappé en paragraphes', ({ assert }) => {
    assert.equal(
      textToHtml('Bonjour <b>x</b>\nligne 2\n\nFin'),
      '<p style="margin:0 0 16px">Bonjour &lt;b&gt;x&lt;/b&gt;<br>ligne 2</p>\n<p style="margin:0 0 16px">Fin</p>'
    )
  })

  test('destinataires des notifications automatiques', ({ assert }) => {
    const base = {
      organizationContactEmail: 'contact@kone.ci',
      organizationName: 'Transports Koné',
      isPlatformOrganization: false,
      reporterName: 'Awa',
      reporterContact: 'awa@kone.ci',
    }
    assert.deepEqual(
      incidentEmailRecipients(base).map((r) => r.email),
      ['contact@kone.ci', 'awa@kone.ci']
    )
    // Déclarant joignable par téléphone seulement ; organisation plateforme : rien au « client ».
    assert.deepEqual(
      incidentEmailRecipients({
        ...base,
        isPlatformOrganization: true,
        reporterContact: '07 07 07',
      }),
      []
    )
    assert.deepEqual(
      criticalAlertRecipients([], 'ops@sisbm.ci').map((r) => r.email),
      ['ops@sisbm.ci']
    )
    assert.deepEqual(
      criticalAlertRecipients(['a@sisbm.ci', 'A@sisbm.ci'], 'ops@sisbm.ci').length,
      1
    )
  })
})

test.group('e-mails · envoi depuis le tableau de bord', () => {
  test('un e-mail par destinataire, expéditeur choisi, pièces jointes et audit', async ({
    assert,
  }) => {
    const email = new FakeEmail()
    const { logger, actions } = audit()
    const r = await new SendAdminEmail(annuaire, email as unknown as EmailSender, logger, {
      brand: 'SISBM',
    }).execute({
      context: CONTEXTE,
      organizationId: 'org-kone',
      report: true,
      draft: brouillon({
        recipients: [{ email: 'a@kone.ci' }, { email: 'A@kone.ci' }, { email: 'b@kone.ci' }],
        attachments: [{ name: 'vehicules.xlsx', contentBase64: 'UEsDBA==' }],
      }),
    })
    assert.isTrue(r.ok)
    assert.lengthOf(email.envois, 2) // doublon de casse retiré
    assert.equal(email.envois[0].sender?.email, 'securitesisbm@gmail.com')
    assert.equal(email.envois[0].templateCode, 'admin.report')
    assert.equal(email.envois[0].organizationId, 'org-kone')
    assert.deepEqual(
      email.envois[0].attachments?.map((a) => a.name),
      ['vehicules.xlsx']
    )
    assert.deepEqual(actions, ['notification.report_emailed'])
  })

  test('Brevo refuse tout : erreur 502', async ({ assert }) => {
    const email = new FakeEmail(() => ({
      status: 'failed',
      notificationId: 'n1',
      errorCode: 'brevo:unauthorized',
      errorMessage: 'Key not found',
      retryable: false,
    }))
    const r = await new SendAdminEmail(annuaire, email as unknown as EmailSender, audit().logger, {
      brand: 'SISBM',
    }).execute({ context: CONTEXTE, organizationId: null, report: false, draft: brouillon() })
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.httpStatus, 502)
  })
})

test.group('e-mails · notifications automatiques', () => {
  const dossier = (
    over: Partial<IncidentNotificationContact> = {}
  ): IncidentNotificationContact => ({
    id: 'i1',
    reference: 'INC-2026-000200',
    title: 'Difficulté de démarrage après une commande',
    status: 'open',
    resolution: null,
    occurredAt: new Date('2026-12-03T08:00:00Z'),
    vehicleRegistration: '1001 KN 01',
    organizationId: 'org-kone',
    organizationName: 'Transports Koné',
    organizationContactEmail: 'contact@kone.ci',
    isPlatformOrganization: false,
    reporterName: 'Moussa',
    reporterContact: 'moussa@kone.ci',
    ...over,
  })
  const lecteur = (
    d: IncidentNotificationContact | null,
    severity = 'critical'
  ): NotificationContactReader => ({
    incident: async () => d,
    alert: async () => ({
      id: 'a1',
      label: 'Coupure de l’alimentation principale',
      message: null,
      severity,
      triggeredAt: new Date('2026-12-03T08:00:00Z'),
      location: { lat: 5.35, lng: -4.0 },
      vehicleRegistration: '1001 KN 01',
      organizationId: 'org-kone',
      organizationName: 'Transports Koné',
      incidentReference: null,
    }),
    platform: async () => ({ id: 'org-sisbm', contactEmail: 'ops@sisbm.ci' }),
    audience: async () => ({
      contactEmail: 'contact@kone.ci',
      contactPhone: '+2250700000001',
      owners: [
        {
          userId: 'u-dir',
          fullName: 'Direction',
          email: 'direction@kone.ci',
          phone: '+2250700000002',
        },
      ],
    }),
  })
  const config = {
    brand: 'SISBM',
    incidentEmails: true,
    criticalAlertEmails: true,
    alertRecipients: [],
  }
  const canaux = (
    reglages: Partial<AlertChannelSetting>[] = [{ channel: 'email', enabled: true }]
  ) => {
    const sms: SmsRequest[] = []
    const push: PushRequest[] = []
    const deps: AlertChannelDeps = {
      settings: {
        list: async () =>
          reglages.map((r) => ({
            channel: r.channel ?? 'email',
            enabled: r.enabled ?? false,
            minSeverity: r.minSeverity ?? 'critical',
            recipients: r.recipients ?? [],
            notifyOrganization: r.notifyOrganization ?? false,
            updatedAt: new Date(),
            updatedBy: null,
          })),
        update: async () => {
          throw new Error('inutilisé')
        },
      },
      sms: {
        send: async (r: SmsRequest) => {
          sms.push(r)
          return { status: 'sent', notificationId: 'n', providerMessageId: 'p', segments: 1 }
        },
      } as unknown as SmsSender,
      push: {
        send: async (r: PushRequest) => {
          push.push(r)
          return { status: 'sent', notificationId: 'n', providerMessageId: 'p' }
        },
      } as unknown as PushSender,
      tokens: {
        register: async () => {},
        remove: async () => true,
        forget: async () => {},
        ofOrganizations: async (ids) =>
          ids.flatMap((id) =>
            id === 'org-sisbm'
              ? [{ token: 'ExponentPushToken[sisbm1]', userId: 'u-sa' }]
              : [{ token: 'ExponentPushToken[kone1]', userId: 'u-dir' }]
          ),
        ofUser: async () => [],
        count: async () => 2,
      },
    }
    return { deps, sms, push }
  }
  const msg = (topic: string, payload: Record<string, unknown>): OutboxMessage => ({
    id: '42',
    topic,
    aggregateId: null,
    payload,
    attempts: 1,
  })

  test('dossier ouvert → client et déclarant, rattaché au dossier', async ({ assert }) => {
    const email = new FakeEmail()
    const h = new IncidentNotifications(
      lecteur(dossier()),
      email as unknown as EmailSender,
      config,
      canaux().deps
    )
    assert.deepEqual(await h.handle(msg('incident.opened', { incidentId: 'i1' })), {
      status: 'done',
    })
    assert.deepEqual(
      email.envois.map((e) => e.to),
      ['contact@kone.ci', 'moussa@kone.ci']
    )
    assert.equal(email.envois[0].incidentId, 'i1')
    assert.equal(email.envois[0].dedupKey, 'incident.opened:42:contact@kone.ci')
    assert.match(email.envois[0].subject, /INC-2026-000200 ouvert/)
  })

  test('statut : seuls résolu et clos partent, et seulement s’ils sont toujours vrais', async ({
    assert,
  }) => {
    const email = new FakeEmail()
    const resolu = dossier({ status: 'resolved', resolution: 'Faisceau remplacé.' })
    const h = new IncidentNotifications(
      lecteur(resolu),
      email as unknown as EmailSender,
      config,
      canaux().deps
    )
    await h.handle(msg('incident.status_changed', { incidentId: 'i1', status: 'in_progress' }))
    assert.lengthOf(email.envois, 0)
    await h.handle(msg('incident.status_changed', { incidentId: 'i1', status: 'closed' }))
    assert.lengthOf(email.envois, 0) // le dossier n'est pas (encore) clos
    await h.handle(msg('incident.status_changed', { incidentId: 'i1', status: 'resolved' }))
    assert.lengthOf(email.envois, 2)
    assert.match(email.envois[0].text, /Faisceau remplacé/)
  })

  test('alerte : seules les critiques partent, vers l’équipe SISBM', async ({ assert }) => {
    const email = new FakeEmail()
    const h = new IncidentNotifications(
      lecteur(null),
      email as unknown as EmailSender,
      config,
      canaux().deps
    )
    await h.handle(msg('alert.raised', { alertId: 'a1', severity: 'warning' }))
    assert.lengthOf(email.envois, 0)
    await h.handle(msg('alert.raised', { alertId: 'a1', severity: 'critical' }))
    assert.deepEqual(
      email.envois.map((e) => e.to),
      ['ops@sisbm.ci']
    )
    assert.equal(email.envois[0].alertId, 'a1')
    assert.equal(email.envois[0].templateCode, 'alert.critical')
  })

  test('échec passager → nouvel essai ; désactivé → rien', async ({ assert }) => {
    const email = new FakeEmail(() => ({
      status: 'failed',
      notificationId: 'n1',
      errorCode: 'brevo:http_429',
      errorMessage: 'Too many requests',
      retryable: true,
    }))
    const h = new IncidentNotifications(
      lecteur(dossier()),
      email as unknown as EmailSender,
      config,
      canaux().deps
    )
    const r = await h.handle(msg('incident.opened', { incidentId: 'i1' }))
    assert.equal(r.status, 'retry')
    const off = new IncidentNotifications(
      lecteur(dossier()),
      email as unknown as EmailSender,
      { ...config, incidentEmails: false },
      canaux().deps
    )
    email.envois.length = 0
    await off.handle(msg('incident.opened', { incidentId: 'i1' }))
    assert.lengthOf(email.envois, 0)
  })

  test('canaux : SMS et push selon le seuil, organisation prévenue si demandé', async ({
    assert,
  }) => {
    const email = new FakeEmail()
    const c = canaux([
      { channel: 'email', enabled: true, minSeverity: 'critical' },
      { channel: 'sms', enabled: true, minSeverity: 'warning', recipients: ['+2250500000000'] },
      { channel: 'push', enabled: true, minSeverity: 'warning', notifyOrganization: true },
    ])
    const h = new IncidentNotifications(
      lecteur(null, 'warning'),
      email as unknown as EmailSender,
      config,
      c.deps
    )
    assert.deepEqual(await h.handle(msg('alert.raised', { alertId: 'a1', severity: 'warning' })), {
      status: 'done',
    })
    // e-mail : seuil critique non atteint
    assert.lengthOf(email.envois, 0)
    assert.deepEqual(
      c.sms.map((r) => r.to),
      ['+2250500000000']
    )
    assert.equal(c.sms[0].alertId, 'a1')
    assert.equal(c.sms[0].dedupKey, 'alert.raised:42:sms:+2250500000000')
    assert.deepEqual(
      c.push.map((r) => r.to),
      ['ExponentPushToken[sisbm1]', 'ExponentPushToken[kone1]']
    )
    assert.equal(c.push[0].message.data.alertId, 'a1')
  })

  test('canal e-mail avec « prévenir l’organisation » : équipe + contact + propriétaires', async ({
    assert,
  }) => {
    const email = new FakeEmail()
    const c = canaux([
      { channel: 'email', enabled: true, recipients: ['noc@sisbm.ci'], notifyOrganization: true },
    ])
    const h = new IncidentNotifications(
      lecteur(null),
      email as unknown as EmailSender,
      config,
      c.deps
    )
    await h.handle(msg('alert.raised', { alertId: 'a1', severity: 'critical' }))
    assert.deepEqual(
      email.envois.map((e) => e.to),
      ['noc@sisbm.ci', 'contact@kone.ci', 'direction@kone.ci']
    )
  })

  test('NOTIFY_CRITICAL_ALERT_EMAILS=false coupe le canal e-mail des alertes', async ({
    assert,
  }) => {
    const email = new FakeEmail()
    const h = new IncidentNotifications(
      lecteur(null),
      email as unknown as EmailSender,
      { ...config, criticalAlertEmails: false },
      canaux().deps
    )
    await h.handle(msg('alert.raised', { alertId: 'a1', severity: 'critical' }))
    assert.lengthOf(email.envois, 0)
  })
})
