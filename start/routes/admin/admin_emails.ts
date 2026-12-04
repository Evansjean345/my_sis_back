import router from '@adonisjs/core/services/router'

const EmailController = () => import('#presentation/http/controllers/notification/email_controller')

/** Module e-mail (Brevo) : expéditeurs, envoi, historique — périmètre PLATEFORME. */
export const adminEmailRoutes = () => {
  router
    .group(() => {
      router.get('/', [EmailController, 'index'])
      router.get('/senders', [EmailController, 'senders'])
      router.post('/send', [EmailController, 'send'])
    })
    .prefix('/emails')
}
