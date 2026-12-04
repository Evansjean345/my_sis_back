import vine from '@vinejs/vine'
import {
  ADMIN_EMAIL_MAX_RECIPIENTS,
  ADMIN_EMAIL_MESSAGE_MAX_LENGTH,
  ADMIN_EMAIL_SUBJECT_MAX_LENGTH,
  EMAIL_ATTACHMENT_MAX_COUNT,
  EMAIL_HISTORY_MAX_PER_PAGE,
  EMAIL_HISTORY_STATUSES,
} from '#domain/notification/code_legacy/email/email_rules'

const jour = () =>
  vine
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()

/** GET /admin/emails — historique (canal e-mail). */
export const listEmailHistoryValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    status: vine.enum(EMAIL_HISTORY_STATUSES).optional(),
    templateCode: vine.string().trim().maxLength(60).optional(),
    search: vine.string().trim().minLength(1).maxLength(120).optional(),
    from: jour(),
    to: jour(),
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).max(EMAIL_HISTORY_MAX_PER_PAGE).optional(),
  })
)

/**
 * POST /admin/emails/send — message ou rapport. Expéditeur actif, adresses,
 * formats et taille des pièces jointes : règles du domaine (`adminEmailProblem`).
 */
export const sendEmailValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    senderEmail: vine.string().trim().maxLength(254),
    recipients: vine
      .array(
        vine.object({
          email: vine.string().trim().maxLength(254),
          name: vine.string().trim().maxLength(120).optional(),
        })
      )
      .minLength(1)
      .maxLength(ADMIN_EMAIL_MAX_RECIPIENTS),
    subject: vine.string().trim().maxLength(ADMIN_EMAIL_SUBJECT_MAX_LENGTH),
    message: vine.string().maxLength(ADMIN_EMAIL_MESSAGE_MAX_LENGTH).optional(),
    attachments: vine
      .array(
        vine.object({
          name: vine.string().trim().maxLength(160),
          contentBase64: vine.string(),
        })
      )
      .maxLength(EMAIL_ATTACHMENT_MAX_COUNT)
      .optional(),
    report: vine.boolean().optional(),
  })
)
