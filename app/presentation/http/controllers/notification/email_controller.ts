import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { DomainError } from '#domain/kernel'
import { authorizePlatform } from '#presentation/http/support/platform_scope'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import {
  listEmailHistoryValidator,
  sendEmailValidator,
} from '#presentation/http/validators/notification/email_validators'
import {
  ListEmailHistory,
  ListEmailSenders,
  SendAdminEmail,
} from '#application/notification/use_cases/email_admin_use_cases'

/**
 * =========================================================================
 *  MODULE E-MAIL — tableau de bord d'administration (joker `*` exigé)
 * =========================================================================
 *
 * Brevo : expéditeurs du compte, envoi (message ou rapport PDF / Excel en
 * pièce jointe), historique de tous les e-mails de la plateforme.
 */
@inject()
export default class EmailController {
  constructor(
    private readonly listSenders: ListEmailSenders,
    private readonly sendEmail: SendAdminEmail,
    private readonly listHistory: ListEmailHistory
  ) {}

  /** GET /admin/emails/senders */
  async senders(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const r = await this.listSenders.execute()
    if (!r.ok) return this.echec(ctx, r.error)
    return ctx.response.ok({ data: r.value })
  }

  /** POST /admin/emails/send — { senderEmail, recipients[], subject, message?, attachments?, organizationId?, report? } */
  async send(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const p = await ctx.request.validateUsing(sendEmailValidator)
    const r = await this.sendEmail.execute({
      context: toExecutionContext(ctx),
      organizationId: p.organizationId ?? null,
      report: p.report ?? false,
      draft: {
        senderEmail: p.senderEmail,
        recipients: p.recipients,
        subject: p.subject,
        message: p.message ?? '',
        attachments: p.attachments ?? [],
      },
    })
    if (!r.ok) return this.echec(ctx, r.error)
    return ctx.response.created({ data: r.value })
  }

  /** GET /admin/emails ?organizationId=&status=&templateCode=&search=&from=&to=&page=&perPage= */
  async index(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const f = await ctx.request.validateUsing(listEmailHistoryValidator)
    const r = await this.listHistory.execute(f)
    if (!r.ok) return this.echec(ctx, r.error)
    return ctx.response.ok(r.value)
  }

  private echec(ctx: HttpContext, error: DomainError) {
    return ctx.response.status(error.httpStatus).send({ error: error.toJSON() })
  }
}
