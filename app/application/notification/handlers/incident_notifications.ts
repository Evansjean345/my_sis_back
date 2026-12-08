import type { OutboxHandler, OutboxHandlingResult, OutboxMessage } from '#application/ports'
import type {
  AlertChannelSettingsRepository,
  AlertNotificationContact,
  NotificationContactReader,
  OrganizationAudience,
  PushTokenRepository,
} from '#application/notification/ports'
import type { EmailOutcome, EmailSender } from '#application/notification/services/email_sender'
import type { SmsSender } from '#application/notification/services/sms_sender'
import type { PushSender } from '#application/notification/services/push_sender'
import {
  alertPushMessage,
  alertSmsBody,
  channelsFor,
  type AlertFacts,
} from '#domain/notification/alert_channel_policy'
import {
  ALERT_TEMPLATE_CODES,
  type AlertChannelSetting,
} from '#domain/notification/code_legacy/alert/alert_channels'
import {
  NOTIFICATION_TOPICS,
  type EmailRecipient,
} from '#domain/notification/code_legacy/email/email_rules'
import {
  criticalAlertRecipients,
  incidentEmailRecipients,
  isNotifiedIncidentStatus,
} from '#domain/notification/email_policy'
import { EmailTemplates, type RenderedEmail } from '#domain/notification/email_templates'

export interface IncidentNotificationsConfig {
  brand: string
  incidentEmails: boolean
  /** `NOTIFY_CRITICAL_ALERT_EMAILS=false` coupe le canal e-mail des alertes, quel que soit son réglage. */
  criticalAlertEmails: boolean
  /** `ALERT_EMAIL_RECIPIENTS` ; utilisé si le canal e-mail n'a pas de destinataires. */
  alertRecipients: readonly string[]
}

/** Canaux des alertes (migration 041) : réglages, SMS, push. */
export interface AlertChannelDeps {
  settings: AlertChannelSettingsRepository
  sms: SmsSender
  push: PushSender
  tokens: PushTokenRepository
}

/** Date lisible dans un e-mail (heure d'Abidjan, UTC+0). */
function dateFr(d: Date): string {
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Africa/Abidjan',
  }).format(d)
}

/**
 * =========================================================================
 *  HANDLER OUTBOX — e-mails automatiques des incidents et des alertes
 * =========================================================================
 *
 *   incident.opened          → client (contact + déclarant) : dossier ouvert
 *   incident.status_changed  → client : dossier résolu ou clôturé (le reste est ignoré)
 *   alert.raised             → équipe SISBM (et l'organisation si demandé), sur
 *                              chaque canal ACTIF dont le seuil de gravité est
 *                              atteint : push (Expo), e-mail (Brevo), SMS (Twilio)
 *                              — page « Configuration des notifications », migration 041
 *
 * Aucune validation : la chaîne est entièrement automatique, personne
 * n'intervient. Dossier et alerte sont RELUS au moment de
 * l'envoi. Idempotence : `dedupKey = <topic>:<id outbox>:<adresse>`.
 */
export class IncidentNotifications implements OutboxHandler {
  readonly name = 'incident-notifications'
  readonly topics = [
    NOTIFICATION_TOPICS.incidentOpened,
    NOTIFICATION_TOPICS.incidentStatusChanged,
    NOTIFICATION_TOPICS.alertRaised,
  ] as const

  constructor(
    private readonly contacts: NotificationContactReader,
    private readonly email: EmailSender,
    private readonly config: IncidentNotificationsConfig,
    private readonly channels: AlertChannelDeps
  ) {}

  async handle(message: OutboxMessage): Promise<OutboxHandlingResult> {
    switch (message.topic) {
      case NOTIFICATION_TOPICS.incidentOpened:
      case NOTIFICATION_TOPICS.incidentStatusChanged:
        return this.incident(message)
      case NOTIFICATION_TOPICS.alertRaised:
        return this.alerte(message)
      default:
        return { status: 'done' }
    }
  }

  private async incident(message: OutboxMessage): Promise<OutboxHandlingResult> {
    if (!this.config.incidentEmails) return { status: 'done' }
    const id = String(message.payload.incidentId ?? message.aggregateId ?? '')
    const dossier = id ? await this.contacts.incident(id) : null
    if (!dossier) return { status: 'done' }

    let rendu: RenderedEmail
    if (message.topic === NOTIFICATION_TOPICS.incidentOpened) {
      rendu = EmailTemplates.incidentOpened({
        brand: this.config.brand,
        reference: dossier.reference,
        title: dossier.title,
        organizationName: dossier.organizationName,
        vehicleRegistration: dossier.vehicleRegistration,
        occurredAt: dateFr(dossier.occurredAt),
        declared: dossier.reporterContact !== null,
      })
    } else {
      const statut = String(message.payload.status ?? '')
      // Le dossier a encore changé depuis : seul l'état annoncé et toujours vrai part.
      if (!isNotifiedIncidentStatus(statut) || dossier.status !== statut) return { status: 'done' }
      rendu = EmailTemplates.incidentStatusChanged({
        brand: this.config.brand,
        reference: dossier.reference,
        title: dossier.title,
        status: statut,
        resolution: dossier.resolution,
      })
    }

    const destinataires = incidentEmailRecipients({
      organizationContactEmail: dossier.organizationContactEmail,
      organizationName: dossier.organizationName,
      isPlatformOrganization: dossier.isPlatformOrganization,
      reporterName: dossier.reporterName,
      reporterContact: dossier.reporterContact,
    })
    return this.envoyer(message, destinataires, rendu, {
      organizationId: dossier.organizationId,
      incidentId: dossier.id,
    })
  }

  private async alerte(message: OutboxMessage): Promise<OutboxHandlingResult> {
    const tous = await this.channels.settings.list()
    const reglages = tous.filter((r) => r.channel !== 'email' || this.config.criticalAlertEmails)
    const gravite = String(message.payload.severity ?? '')
    if (gravite && channelsFor(reglages, gravite).length === 0) return { status: 'done' }

    const id = String(message.payload.alertId ?? message.aggregateId ?? '')
    const alerte = id ? await this.contacts.alert(id) : null
    if (!alerte) return { status: 'done' }
    // Gravité RELUE : celle de l'alerte au moment de l'envoi.
    const actifs = channelsFor(reglages, alerte.severity)
    if (actifs.length === 0) return { status: 'done' }

    const plateforme = await this.contacts.platform()
    const audience = actifs.some((c) => c.notifyOrganization)
      ? await this.contacts.audience(alerte.organizationId)
      : null
    const faits: AlertFacts = {
      alertId: alerte.id,
      label: alerte.label,
      message: alerte.message,
      severity: alerte.severity,
      organizationName: alerte.organizationName,
      vehicleRegistration: alerte.vehicleRegistration,
      triggeredAt: dateFr(alerte.triggeredAt),
    }

    const reessayer: string[] = []
    for (const canal of actifs) {
      const org = canal.notifyOrganization ? audience : null
      if (canal.channel === 'email') {
        const r = await this.alerteEmail(
          message,
          alerte,
          canal,
          org,
          plateforme?.contactEmail ?? null
        )
        if (r.status === 'retry') reessayer.push(r.reason)
      } else if (canal.channel === 'sms') {
        reessayer.push(...(await this.alerteSms(message, alerte, canal, org, faits)))
      } else {
        reessayer.push(
          ...(await this.alertePush(message, alerte, canal, plateforme?.id ?? null, faits))
        )
      }
    }
    return reessayer.length > 0 ? { status: 'retry', reason: reessayer[0] } : { status: 'done' }
  }

  private alerteEmail(
    message: OutboxMessage,
    alerte: AlertNotificationContact,
    canal: AlertChannelSetting,
    org: OrganizationAudience | null,
    contactPlateforme: string | null
  ): Promise<OutboxHandlingResult> {
    // Destinataires du canal ; à défaut, ALERT_EMAIL_RECIPIENTS puis le contact SISBM.
    const equipe = criticalAlertRecipients(
      canal.recipients.length > 0 ? canal.recipients : this.config.alertRecipients,
      contactPlateforme
    )
    const client: EmailRecipient[] = org
      ? [
          ...(org.contactEmail ? [{ email: org.contactEmail, name: alerte.organizationName }] : []),
          ...org.owners.map((o) => ({ email: o.email, name: o.fullName })),
        ]
      : []
    const vus = new Set<string>()
    const destinataires = [...equipe, ...client].filter((d) => {
      const k = d.email.toLowerCase()
      if (vus.has(k)) return false
      vus.add(k)
      return true
    })
    const rendu = EmailTemplates.criticalAlert({
      brand: this.config.brand,
      label: alerte.label,
      message: alerte.message,
      organizationName: alerte.organizationName,
      vehicleRegistration: alerte.vehicleRegistration,
      triggeredAt: dateFr(alerte.triggeredAt),
      location: alerte.location,
      incidentReference: alerte.incidentReference,
      severity: alerte.severity,
    })
    return this.envoyer(message, destinataires, rendu, {
      organizationId: alerte.organizationId,
      alertId: alerte.id,
    })
  }

  private async alerteSms(
    message: OutboxMessage,
    alerte: AlertNotificationContact,
    canal: AlertChannelSetting,
    org: OrganizationAudience | null,
    faits: AlertFacts
  ): Promise<string[]> {
    const numeros = new Map<string, string | null>()
    for (const n of canal.recipients) numeros.set(n, null)
    if (org) {
      if (org.contactPhone) numeros.set(org.contactPhone, null)
      for (const o of org.owners)
        if (o.phone && !numeros.has(o.phone)) numeros.set(o.phone, o.userId)
    }
    const corps = alertSmsBody(this.config.brand, faits)
    const reessayer: string[] = []
    for (const [numero, userId] of numeros) {
      const issue = await this.channels.sms.send({
        organizationId: alerte.organizationId,
        recipientUserId: userId,
        to: numero,
        body: corps,
        templateCode: ALERT_TEMPLATE_CODES.sms,
        dedupKey: `${message.topic}:${message.id}:sms:${numero}`,
        payload: { outboxId: message.id, topic: message.topic },
        alertId: alerte.id,
      })
      if (issue.status === 'failed' && issue.retryable) {
        reessayer.push(`${issue.errorCode} : ${issue.errorMessage}`)
      }
    }
    return reessayer
  }

  private async alertePush(
    message: OutboxMessage,
    alerte: AlertNotificationContact,
    canal: AlertChannelSetting,
    plateformeId: string | null,
    faits: AlertFacts
  ): Promise<string[]> {
    const organisations = [
      ...(plateformeId ? [plateformeId] : []),
      ...(canal.notifyOrganization && alerte.organizationId !== plateformeId
        ? [alerte.organizationId]
        : []),
    ]
    if (organisations.length === 0) return []
    const jetons = await this.channels.tokens.ofOrganizations(organisations)
    const contenu = alertPushMessage(this.config.brand, faits)
    const reessayer: string[] = []
    for (const j of jetons) {
      const issue = await this.channels.push.send({
        organizationId: alerte.organizationId,
        recipientUserId: j.userId,
        to: j.token,
        message: contenu,
        dedupKey: `${message.topic}:${message.id}:push:${j.token}`,
        payload: { outboxId: message.id, topic: message.topic },
        alertId: alerte.id,
      })
      if (issue.status === 'failed' && issue.retryable) {
        reessayer.push(`${issue.errorCode} : ${issue.errorMessage}`)
      }
    }
    return reessayer
  }

  private async envoyer(
    message: OutboxMessage,
    destinataires: readonly EmailRecipient[],
    rendu: RenderedEmail,
    lien: { organizationId: string; incidentId?: string; alertId?: string }
  ): Promise<OutboxHandlingResult> {
    const reessayer: string[] = []
    for (const d of destinataires) {
      const issue: EmailOutcome = await this.email.send({
        organizationId: lien.organizationId,
        recipientUserId: null,
        to: d.email,
        toName: d.name ?? undefined,
        subject: rendu.subject,
        html: rendu.html,
        text: rendu.text,
        journalBody: rendu.journalBody,
        templateCode: rendu.templateCode,
        dedupKey: `${message.topic}:${message.id}:${d.email.toLowerCase()}`,
        incidentId: lien.incidentId ?? null,
        alertId: lien.alertId ?? null,
        payload: { outboxId: message.id, topic: message.topic },
      })
      if (issue.status === 'failed' && issue.retryable) {
        reessayer.push(`${issue.errorCode} : ${issue.errorMessage}`)
      }
    }
    // Les envois réussis ne repartent pas au nouvel essai (dedupKey par adresse).
    return reessayer.length > 0 ? { status: 'retry', reason: reessayer[0] } : { status: 'done' }
  }
}
