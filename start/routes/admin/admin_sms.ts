import router from '@adonisjs/core/services/router'

const SmsController = () => import('#presentation/http/controllers/notification/sms_controller')

/** SMS envoyés, solde SMS de la plateforme et compte Twilio — périmètre PLATEFORME. */
export const adminSmsRoutes = () => {
  router
    .group(() => {
      // historique des SMS envoyés (lecture seule)
      router.get('/', [SmsController, 'index'])
      router.get('/balance', [SmsController, 'balance'])
      router.post('/topup', [SmsController, 'topUp'])
    })
    .prefix('/sms')
}
