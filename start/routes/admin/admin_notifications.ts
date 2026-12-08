import router from '@adonisjs/core/services/router'

const NotificationChannelController = () =>
  import('#presentation/http/controllers/notification/notification_channel_controller')

/**
 * Canaux de notification des alertes (migration 041) : push (Expo), e-mail
 * (Brevo), SMS (Twilio) — périmètre PLATEFORME.
 */
export const adminNotificationRoutes = () => {
  router
    .group(() => {
      router.get('/channels', [NotificationChannelController, 'index'])
      router.put('/channels/:channel', [NotificationChannelController, 'update'])
      router.post('/channels/:channel/test', [NotificationChannelController, 'test'])
    })
    .prefix('/notifications')
    .where('channel', /^(push|email|sms)$/)
}
