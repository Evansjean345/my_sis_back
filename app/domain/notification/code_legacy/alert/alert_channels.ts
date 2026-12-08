/**
 * =========================================================================
 *  CANAUX DE NOTIFICATION DES ALERTES — constantes (migration 041)
 * =========================================================================
 */

/*
canaux par lesquels une alerte peut partir
push  : Expo push notifications (application mobile)
email : Brevo
sms   : Twilio, débite le solde SMS de la plateforme
*/
export const ALERT_CHANNELS = ['push', 'email', 'sms'] as const
export type AlertChannel = (typeof ALERT_CHANNELS)[number]

/*
prestataire de chaque canal (logos du tableau de bord)
*/
export const ALERT_CHANNEL_PROVIDERS: Record<AlertChannel, string> = {
  push: 'expo',
  email: 'brevo',
  sms: 'twilio',
}

/*
gravités d'alerte, de la plus faible à la plus forte
*/
export const ALERT_SEVERITIES = ['info', 'warning', 'critical'] as const
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number]

/*
destinataires fixes par canal (CHECK de la migration 041)
*/
export const MAX_CHANNEL_RECIPIENTS = 20

/*
jeton Expo : ExponentPushToken[xxxx] (ou ExpoPushToken[xxxx])
*/
export const EXPO_PUSH_TOKEN_PATTERN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/

/*
plateformes d'un appareil qui enregistre un jeton push
*/
export const PUSH_PLATFORMS = ['ios', 'android', 'web'] as const
export type PushPlatform = (typeof PUSH_PLATFORMS)[number]

/*
codes des modèles, journalisés dans notifications.template_code
*/
export const ALERT_TEMPLATE_CODES = {
  email: 'alert.critical',
  sms: 'alert.sms',
  push: 'alert.push',
  test: 'alert.channel_test',
} as const

/*
réglage d'un canal (une ligne de notification_channel_settings)
*/
export interface AlertChannelSetting {
  channel: AlertChannel
  enabled: boolean
  /** Gravité minimale déclenchant l'envoi sur ce canal. */
  minSeverity: AlertSeverity
  /** E-mails (email) ou numéros E.164 (sms) de l'équipe SISBM ; vide pour push. */
  recipients: string[]
  /** Prévenir aussi l'organisation de l'alerte (contact et comptes propriétaires). */
  notifyOrganization: boolean
  updatedAt: Date
  updatedBy: string | null
}

/*
modification d'un canal depuis le tableau de bord (champs absents : inchangés)
*/
export interface AlertChannelPatch {
  enabled?: boolean
  minSeverity?: AlertSeverity
  recipients?: string[]
  notifyOrganization?: boolean
}

/*
contenu d'une notification push
*/
export interface PushMessage {
  templateCode: string
  title: string
  body: string
  /** Données transmises à l'application mobile (navigation vers l'alerte). */
  data: Record<string, unknown>
}
