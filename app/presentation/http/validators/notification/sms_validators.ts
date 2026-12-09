import vine from '@vinejs/vine'
import {
  SMS_HISTORY_MAX_PER_PAGE,
  SMS_HISTORY_STATUSES,
} from '#domain/notification/code_legacy/sms/sms_history'

export const smsTopUpValidator = vine.compile(
  vine.object({
    /** Crédits = segments SMS (un SMS de 160 caractères GSM-7 = 1 crédit). */
    credits: vine.number().withoutDecimals().min(1).max(1_000_000),
    /** Référence d'achat (facture Twilio, bon de commande…). */
    reference: vine.string().trim().maxLength(120).optional(),
    note: vine.string().trim().maxLength(500).optional(),
  })
)

/**
 * Accusé de remise Twilio (`StatusCallback`), en x-www-form-urlencoded.
 * Seuls les champs exploités sont validés ; la signature porte sur TOUS
 * les champs reçus, elle est donc vérifiée sur le corps brut.
 */
export const twilioStatusValidator = vine.compile(
  vine.object({
    MessageSid: vine
      .string()
      .trim()
      .regex(/^(SM|MM)[0-9a-f]{32}$/),
    MessageStatus: vine.string().trim().maxLength(30),
    ErrorCode: vine.string().trim().maxLength(10).optional(),
    ErrorMessage: vine.string().trim().maxLength(300).optional(),
  })
)

/** GET /admin/sms — historique des SMS (lecture seule). */
export const listSmsHistoryValidator = vine.compile(
  vine.object({
    organizationId: vine.string().uuid().optional(),
    status: vine.enum(SMS_HISTORY_STATUSES).optional(),
    templateCode: vine.string().trim().maxLength(80).optional(),
    /** Numéro, texte du SMS ou nom du destinataire. */
    search: vine.string().trim().maxLength(100).optional(),
    from: vine
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    to: vine
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    page: vine.number().withoutDecimals().min(1).optional(),
    perPage: vine.number().withoutDecimals().min(1).max(SMS_HISTORY_MAX_PER_PAGE).optional(),
  })
)
