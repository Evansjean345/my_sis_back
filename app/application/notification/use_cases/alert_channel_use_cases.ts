import { BusinessRuleViolation, Err, Ok, type DomainError, type Result } from '#domain/kernel'
import type { AuditLogger, ExecutionContext, UseCase } from '#application/ports'
import type {
  AlertChannelSettingsRepository,
  PushTokenRepository,
} from '#application/notification/ports'
import type { EmailSender } from '#application/notification/services/email_sender'
import type { SmsSender } from '#application/notification/services/sms_sender'
import type { PushSender } from '#application/notification/services/push_sender'
import {
  ALERT_TEMPLATE_CODES,
  type AlertChannel,
  type AlertChannelPatch,
  type AlertChannelSetting,
} from '#domain/notification/code_legacy/alert/alert_channels'
import { channelTestText, normalizeRecipients } from '#domain/notification/alert_channel_policy'
import { textToHtml } from '#domain/notification/email_policy'
import { EmailTemplates } from '#domain/notification/email_templates'

export interface UpdateAlertChannelInput {
  context: ExecutionContext
  channel: AlertChannel
  patch: AlertChannelPatch
}

/**
 * CAS D'USAGE — Régler un canal des alertes (page « Configuration des
 * notifications »). Destinataires normalisés et vérifiés (e-mail / E.164),
 * modification tracée dans le journal d'audit (`notification.channel_updated`).
 */
export class UpdateAlertChannel implements UseCase<UpdateAlertChannelInput, AlertChannelSetting> {
  constructor(
    private readonly settings: AlertChannelSettingsRepository,
    private readonly audit: AuditLogger
  ) {}

  async execute(input: UpdateAlertChannelInput): Promise<Result<AlertChannelSetting, DomainError>> {
    const patch: AlertChannelPatch = { ...input.patch }
    if (patch.recipients !== undefined) {
      const { recipients, invalid } = normalizeRecipients(input.channel, patch.recipients)
      if (invalid.length > 0) {
        return Err(
          new BusinessRuleViolation(
            'E_INVALID_CHANNEL_RECIPIENTS',
            input.channel === 'push'
              ? 'Le canal push n’a pas de destinataires fixes : il vise les appareils des comptes'
              : `Destinataire(s) refusé(s) : ${invalid.join(', ')}`,
            { invalid }
          )
        )
      }
      patch.recipients = recipients
    }

    const reglages = await this.settings.list()
    const avant = reglages.find((s) => s.channel === input.channel) ?? null
    const apres = await this.settings.update(input.channel, patch, input.context.actorId)
    await this.audit.record({
      context: input.context,
      action: 'notification.channel_updated',
      resourceType: 'notification_channel',
      before: avant ? resume(avant) : undefined,
      after: resume(apres),
      metadata: { channel: input.channel },
    })
    return Ok(apres)
  }
}

function resume(s: AlertChannelSetting) {
  return {
    channel: s.channel,
    enabled: s.enabled,
    minSeverity: s.minSeverity,
    recipients: s.recipients,
    notifyOrganization: s.notifyOrganization,
  }
}

export interface TestAlertChannelInput {
  context: ExecutionContext
  channel: AlertChannel
  /** Adresse ou numéro de test ; absent : les destinataires du canal (push : mes appareils). */
  to?: string
}

export interface TestAlertChannelOutput {
  sent: Array<{ to: string; notificationId: string }>
  failed: Array<{ to: string; errorCode: string; errorMessage: string }>
}

/**
 * CAS D'USAGE — Envoyer un message de TEST sur un canal, même inactif.
 *
 *   email : l'adresse donnée, sinon les destinataires du canal ;
 *   sms   : le numéro donné, sinon les destinataires du canal (débite le solde) ;
 *   push  : les appareils du compte connecté (application mobile connectée).
 */
export class TestAlertChannel implements UseCase<TestAlertChannelInput, TestAlertChannelOutput> {
  constructor(
    private readonly settings: AlertChannelSettingsRepository,
    private readonly tokens: PushTokenRepository,
    private readonly email: EmailSender,
    private readonly sms: SmsSender,
    private readonly push: PushSender,
    private readonly config: { brand: string }
  ) {}

  async execute(
    input: TestAlertChannelInput
  ): Promise<Result<TestAlertChannelOutput, DomainError>> {
    const reglages = await this.settings.list()
    const reglage = reglages.find((s) => s.channel === input.channel)
    const texte = channelTestText(this.config.brand, input.channel)
    const org = input.context.organizationId
    const sortie: TestAlertChannelOutput = { sent: [], failed: [] }
    // Une clé par essai : un test se rejoue à volonté.
    const cle = (to: string) => `alert-test:${input.channel}:${Date.now()}:${to}`

    if (input.channel === 'push') {
      const jetons = input.context.actorId ? await this.tokens.ofUser(input.context.actorId) : []
      if (jetons.length === 0) {
        return Err(
          new BusinessRuleViolation(
            'E_PUSH_NO_DEVICE',
            'Aucun appareil enregistré pour votre compte : connectez-vous à l’application mobile SISBM'
          )
        )
      }
      for (const j of jetons) {
        const r = await this.push.send({
          organizationId: org,
          recipientUserId: j.userId,
          to: j.token,
          message: {
            templateCode: ALERT_TEMPLATE_CODES.test,
            title: `${this.config.brand} — test`,
            body: texte,
            data: { type: 'test' },
          },
          dedupKey: cle(j.token),
        })
        this.noter(sortie, `${j.token.slice(0, 22)}…`, r)
      }
      return Ok(sortie)
    }

    const cibles = input.to ? [input.to] : (reglage?.recipients ?? [])
    const { recipients, invalid } = normalizeRecipients(input.channel, cibles)
    if (invalid.length > 0 || recipients.length === 0) {
      return Err(
        new BusinessRuleViolation(
          'E_INVALID_CHANNEL_RECIPIENTS',
          recipients.length === 0 && invalid.length === 0
            ? 'Aucun destinataire : saisissez une adresse de test ou ceux du canal'
            : `Destinataire(s) refusé(s) : ${invalid.join(', ')}`,
          { invalid }
        )
      )
    }

    for (const to of recipients) {
      if (input.channel === 'email') {
        const rendu = EmailTemplates.adminMessage({
          brand: this.config.brand,
          subject: `${this.config.brand} - Test du canal e-mail des alertes`,
          messageHtml: textToHtml(texte),
          messageText: texte,
          attachmentNames: [],
          report: false,
        })
        const r = await this.email.send({
          organizationId: org,
          recipientUserId: null,
          to,
          subject: rendu.subject,
          html: rendu.html,
          text: rendu.text,
          journalBody: rendu.journalBody,
          templateCode: ALERT_TEMPLATE_CODES.test,
          dedupKey: cle(to),
        })
        this.noter(sortie, to, r)
      } else {
        const r = await this.sms.send({
          organizationId: org,
          recipientUserId: null,
          to,
          body: texte,
          templateCode: ALERT_TEMPLATE_CODES.test,
          dedupKey: cle(to),
        })
        this.noter(sortie, to, r)
      }
    }
    return Ok(sortie)
  }

  private noter(
    sortie: TestAlertChannelOutput,
    to: string,
    r:
      | { status: 'sent'; notificationId: string }
      | { status: 'duplicate' }
      | { status: 'failed'; errorCode: string; errorMessage: string }
  ) {
    if (r.status === 'sent') sortie.sent.push({ to, notificationId: r.notificationId })
    else if (r.status === 'failed') {
      sortie.failed.push({ to, errorCode: r.errorCode, errorMessage: r.errorMessage })
    }
  }
}
