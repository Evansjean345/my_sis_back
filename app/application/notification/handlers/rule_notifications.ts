import type { OutboxHandler, OutboxHandlingResult, OutboxMessage } from '#application/ports'
import type { PushTokenRepository } from '#application/notification/ports'
import type { EmailSender } from '#application/notification/services/email_sender'
import type { PushSender } from '#application/notification/services/push_sender'
import type { SmsSender } from '#application/notification/services/sms_sender'
import type { RuleNotificationReader } from '#application/policy/ports'
import { EmailTemplates } from '#domain/notification/email_templates'
import {
  ruleRecipients,
  rulePushMessage,
  type RuleNotificationFacts,
} from '#domain/notification/rule_notification_policy'
import {
  criticiteLabel,
  natureOf,
  ruleAlertPush,
  ruleAlertSms,
  type DrivingAlertFacts,
} from '#domain/notification/rule_alert_message'
import {
  RULE_TEMPLATE_CODES,
  RULE_TRIGGERED_TOPIC,
} from '#domain/policy/code_legacy/rule/rule_execution'
import { notificationChannels } from '#domain/policy/rule_policy'
import type { EventType } from '#domain/policy/code_legacy/rule/rule_event_types'

export interface RuleNotificationsDeps {
  reader: RuleNotificationReader
  sms: SmsSender
  email: EmailSender
  push: PushSender
  tokens: PushTokenRepository
}

/** Date lisible (heure d'Abidjan, UTC+0). */
function dateFr(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Africa/Abidjan',
  }).format(d)
}

/**
 * =========================================================================
 *  HANDLER OUTBOX — notifications des règles du moteur de règles
 * =========================================================================
 *
 *   rule.triggered → utilisateurs ACTIFS de l'organisation de la règle (et
 *                    son contact), sur les canaux choisis dans l'action
 *                    « Envoyer une notification » :
 *                      push  (Expo)   jetons des comptes de l'organisation
 *                      sms   (Twilio) numéros des comptes, débite le solde
 *                      email (Brevo)  adresses des comptes
 *
 * Indépendant de la « Configuration des notifications » (alertes de l'équipe
 * SISBM, migration 041) : une règle est réglée par son client.
 * Idempotence : `dedupKey = rule.triggered:<exécution>:<canal>:<adresse>`.
 * Le bilan (envois par canal, échecs) est écrit dans l'historique de la règle.
 */
export class RuleNotifications implements OutboxHandler {
  readonly name = 'rule-notifications'
  readonly topics = [RULE_TRIGGERED_TOPIC] as const

  constructor(
    private readonly deps: RuleNotificationsDeps,
    private readonly config: { brand: string }
  ) {}

  async handle(message: OutboxMessage): Promise<OutboxHandlingResult> {
    const id = String(message.payload.executionId ?? '')
    const exec = id ? await this.deps.reader.execution(id) : null
    if (!exec?.notify) return { status: 'done' }

    const canaux = notificationChannels(exec.trigger as EventType, exec.notify.channels)
    const audience = await this.deps.reader.audience(exec.organizationId)
    const { emails, phones } = ruleRecipients(audience)
    const faits: RuleNotificationFacts = {
      executionId: exec.executionId,
      ruleId: exec.ruleId,
      ruleName: exec.ruleName,
      severity: exec.severity,
      eventLabel: exec.context.eventLabel,
      detail: exec.context.detail,
      organizationName: exec.organizationName,
      vehicleRegistration: exec.vehicleRegistration,
      occurredAt: dateFr(exec.context.occurredAt),
      location: exec.location,
    }
    // Alerte de conduite : référence, nature, profil, conducteur, lieu.
    const alerte: DrivingAlertFacts = {
      brand: this.config.brand,
      reference: exec.reference,
      ruleName: exec.ruleName,
      severityLabel: criticiteLabel(exec.severity),
      nature: natureOf(exec.context.eventCode ?? exec.trigger, exec.context.eventLabel),
      profiles: exec.profiles,
      organizationName: exec.organizationName,
      vehicleRegistration: exec.vehicleRegistration,
      driverName: exec.driverName,
      occurredAt: exec.context.occurredAt,
      address: exec.address,
      location: exec.location,
    }
    const lien = {
      outboxId: message.id,
      topic: message.topic,
      executionId: exec.executionId,
      reference: exec.reference,
      ruleId: exec.ruleId,
    }
    const cle = (canal: string, adresse: string) =>
      `${message.topic}:${exec.executionId}:${canal}:${adresse}`

    const envoyes: Partial<Record<'sms' | 'email' | 'push', number>> = {}
    let echecs = 0
    const reessayer: string[] = []
    const compter = (
      canal: 'sms' | 'email' | 'push',
      issue: { status: string; retryable?: boolean; errorCode?: string; errorMessage?: string }
    ) => {
      if (issue.status === 'failed') {
        echecs += 1
        if (issue.retryable) reessayer.push(`${issue.errorCode} : ${issue.errorMessage}`)
      } else {
        envoyes[canal] = (envoyes[canal] ?? 0) + 1
      }
    }

    if (canaux.includes('push')) {
      const jetons = await this.deps.tokens.ofOrganizations([exec.organizationId])
      const base = rulePushMessage(this.config.brand, faits)
      const contenu = {
        ...base,
        ...ruleAlertPush(alerte),
        data: { ...base.data, reference: exec.reference },
      }
      for (const j of jetons) {
        compter(
          'push',
          await this.deps.push.send({
            organizationId: exec.organizationId,
            recipientUserId: j.userId,
            to: j.token,
            message: contenu,
            dedupKey: cle('push', j.token),
            payload: lien,
          })
        )
      }
    }

    if (canaux.includes('sms')) {
      const corps = ruleAlertSms(alerte)
      for (const t of phones) {
        compter(
          'sms',
          await this.deps.sms.send({
            organizationId: exec.organizationId,
            recipientUserId: t.userId,
            to: t.phone,
            body: corps,
            templateCode: RULE_TEMPLATE_CODES.sms,
            dedupKey: cle('sms', t.phone),
            payload: lien,
          })
        )
      }
    }

    if (canaux.includes('email')) {
      const rendu = EmailTemplates.ruleTriggered({ ...alerte, engineCut: exec.engineCut })
      for (const d of emails) {
        compter(
          'email',
          await this.deps.email.send({
            organizationId: exec.organizationId,
            recipientUserId: d.userId,
            to: d.email,
            toName: d.name ?? undefined,
            subject: rendu.subject,
            html: rendu.html,
            text: rendu.text,
            journalBody: rendu.journalBody,
            templateCode: rendu.templateCode,
            dedupKey: cle('email', d.email),
            incidentId: null,
            alertId: null,
            payload: lien,
          })
        )
      }
    }

    // Un échec passager repart (les envois réussis sont protégés par leur dedupKey).
    if (reessayer.length > 0 && message.attempts < 5) {
      return { status: 'retry', reason: reessayer[0] }
    }
    const total = Object.values(envoyes).reduce((a, b) => a + (b ?? 0), 0)
    await this.deps.reader.recordDelivery(exec.executionId, {
      status: total > 0 ? 'sent' : echecs > 0 ? 'failed' : 'skipped',
      sent: envoyes,
      failed: echecs,
      ...(total === 0 && echecs === 0
        ? {
            note: "Aucun destinataire joignable (téléphone, e-mail ou appareil) dans l'organisation.",
          }
        : {}),
    })
    return { status: 'done' }
  }
}
