import { BusinessRuleViolation, Err, Ok, type DomainError, type Result } from '#domain/kernel'
import type { AuditLogger, ExecutionContext, UseCase } from '#application/ports'
import type { EmailHistoryReader, EmailSenderDirectory } from '#application/notification/ports'
import type { EmailSender } from '#application/notification/services/email_sender'
import {
  EMAIL_HISTORY_DEFAULT_PER_PAGE,
  EMAIL_HISTORY_MAX_PER_PAGE,
  type AdminEmailDraft,
  type EmailHistoryPage,
  type EmailHistoryQuery,
  type EmailSenderIdentity,
} from '#domain/notification/code_legacy/email/email_rules'
import { adminEmailProblem, textToHtml, uniqueRecipients } from '#domain/notification/email_policy'
import { EmailTemplates } from '#domain/notification/email_templates'
import { EmailProviderUnavailableError } from '#domain/notification/errors'
import { maskEmail } from '#domain/notification/email_message'

export interface EmailSendersView {
  provider: string
  /** Expéditeur par défaut (`MAIL_FROM_EMAIL`) : codes, mots de passe, notifications. */
  defaultSender: { email: string; name: string }
  senders: EmailSenderIdentity[]
}

/**
 * CAS D'USAGE — Expéditeurs du compte e-mail (Brevo GET /v3/senders).
 */
export class ListEmailSenders implements UseCase<void, EmailSendersView> {
  constructor(
    private readonly directory: EmailSenderDirectory,
    private readonly defaults: { email: string; name: string }
  ) {}

  async execute(): Promise<Result<EmailSendersView, DomainError>> {
    try {
      const senders = await this.directory.listSenders()
      return Ok({ provider: this.directory.provider, defaultSender: this.defaults, senders })
    } catch (err) {
      return Err(new EmailProviderUnavailableError((err as Error).message))
    }
  }
}

export interface SendAdminEmailInput {
  context: ExecutionContext
  /** Client concerné (journal, rapports par client) ; absent : organisation de l'auteur. */
  organizationId: string | null
  draft: AdminEmailDraft
  /** Envoi d'un rapport PDF / Excel (modèle `admin.report`). */
  report: boolean
}

export interface SendAdminEmailOutput {
  sent: Array<{ email: string; notificationId: string; providerMessageId: string }>
  failed: Array<{ email: string; errorCode: string; errorMessage: string }>
}

/**
 * CAS D'USAGE — Envoyer un e-mail depuis le tableau de bord (message ou
 * rapport en pièce jointe). Un e-mail PAR destinataire : chacun a sa ligne
 * dans l'historique et aucun ne voit les adresses des autres.
 */
export class SendAdminEmail implements UseCase<SendAdminEmailInput, SendAdminEmailOutput> {
  constructor(
    private readonly directory: EmailSenderDirectory,
    private readonly sender: EmailSender,
    private readonly audit: AuditLogger,
    private readonly config: { brand: string }
  ) {}

  async execute(input: SendAdminEmailInput): Promise<Result<SendAdminEmailOutput, DomainError>> {
    let senders: EmailSenderIdentity[]
    try {
      senders = await this.directory.listSenders()
    } catch (err) {
      return Err(new EmailProviderUnavailableError((err as Error).message))
    }
    const probleme = adminEmailProblem(input.draft, senders)
    if (probleme) return Err(new BusinessRuleViolation('E_INVALID_EMAIL', probleme))

    const expediteur = senders.find(
      (s) => s.email.toLowerCase() === input.draft.senderEmail.trim().toLowerCase()
    )!
    const organizationId = input.organizationId ?? input.context.organizationId
    const rendu = EmailTemplates.adminMessage({
      brand: this.config.brand,
      subject: input.draft.subject,
      messageHtml: textToHtml(input.draft.message),
      messageText: input.draft.message,
      attachmentNames: input.draft.attachments.map((a) => a.name),
      report: input.report,
    })

    const out: SendAdminEmailOutput = { sent: [], failed: [] }
    for (const r of uniqueRecipients(input.draft.recipients)) {
      const issue = await this.sender.send({
        organizationId,
        recipientUserId: null,
        to: r.email,
        toName: r.name ?? undefined,
        subject: rendu.subject,
        html: rendu.html,
        text: rendu.text,
        journalBody: rendu.journalBody,
        templateCode: rendu.templateCode,
        // Pas de clé d'idempotence : renvoyer le même message est un geste volontaire.
        dedupKey: null,
        sender: { email: expediteur.email, name: expediteur.name },
        attachments: input.draft.attachments,
        payload: { actorId: input.context.actorId },
      })
      if (issue.status === 'sent') {
        out.sent.push({
          email: r.email,
          notificationId: issue.notificationId,
          providerMessageId: issue.providerMessageId,
        })
      } else if (issue.status === 'failed') {
        out.failed.push({
          email: r.email,
          errorCode: issue.errorCode,
          errorMessage: issue.errorMessage,
        })
      }
    }

    await this.audit
      .record({
        context: { ...input.context, organizationId },
        action: input.report ? 'notification.report_emailed' : 'notification.email_sent',
        resourceType: 'notification',
        metadata: {
          subject: rendu.subject,
          sender: expediteur.email,
          sent: out.sent.length,
          failed: out.failed.length,
          recipients: uniqueRecipients(input.draft.recipients).map((r) => maskEmail(r.email)),
          attachments: input.draft.attachments.map((a) => a.name),
        },
      })
      .catch(() => undefined)

    if (out.sent.length === 0 && out.failed.length > 0) {
      return Err(
        new EmailProviderUnavailableError(out.failed[0].errorMessage, { failed: out.failed })
      )
    }
    return Ok(out)
  }
}

/** CAS D'USAGE — Historique des e-mails envoyés par la plateforme. */
export class ListEmailHistory implements UseCase<Partial<EmailHistoryQuery>, EmailHistoryPage> {
  constructor(private readonly history: EmailHistoryReader) {}

  async execute(input: Partial<EmailHistoryQuery>): Promise<Result<EmailHistoryPage, DomainError>> {
    return Ok(
      await this.history.list({
        ...input,
        page: Math.max(1, Math.trunc(input.page ?? 1)),
        perPage: Math.min(
          Math.max(1, Math.trunc(input.perPage ?? EMAIL_HISTORY_DEFAULT_PER_PAGE)),
          EMAIL_HISTORY_MAX_PER_PAGE
        ),
      })
    )
  }
}
