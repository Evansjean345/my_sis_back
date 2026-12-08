import vine from '@vinejs/vine'
import {
  ALERT_SEVERITIES,
  EXPO_PUSH_TOKEN_PATTERN,
  MAX_CHANNEL_RECIPIENTS,
  PUSH_PLATFORMS,
} from '#domain/notification/code_legacy/alert/alert_channels'

/** PUT /admin/notifications/channels/:channel — champs absents : inchangés. */
export const updateAlertChannelValidator = vine.compile(
  vine.object({
    enabled: vine.boolean().optional(),
    minSeverity: vine.enum(ALERT_SEVERITIES).optional(),
    /** E-mails (email) ou numéros E.164 (sms) ; contrôlés par le cas d'usage. */
    recipients: vine
      .array(vine.string().trim().maxLength(160))
      .maxLength(MAX_CHANNEL_RECIPIENTS)
      .optional(),
    notifyOrganization: vine.boolean().optional(),
  })
)

/** POST /admin/notifications/channels/:channel/test */
export const testAlertChannelValidator = vine.compile(
  vine.object({
    /** Adresse e-mail ou numéro E.164 ; absent : destinataires du canal (push : mes appareils). */
    to: vine.string().trim().maxLength(160).optional(),
  })
)

/** POST /users/me/push-tokens — enregistré par l'application mobile (Expo). */
export const registerPushTokenValidator = vine.compile(
  vine.object({
    token: vine.string().trim().regex(EXPO_PUSH_TOKEN_PATTERN),
    platform: vine.enum(PUSH_PLATFORMS).optional(),
    deviceName: vine.string().trim().maxLength(120).optional(),
  })
)

/** DELETE /users/me/push-tokens — déconnexion de l'application mobile. */
export const removePushTokenValidator = vine.compile(
  vine.object({
    token: vine.string().trim().regex(EXPO_PUSH_TOKEN_PATTERN),
  })
)
