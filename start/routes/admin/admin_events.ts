import router from '@adonisjs/core/services/router'
const EventController = () => import('#presentation/http/controllers/event/event_controller')

/**
 * Événements et alertes — tableau de bord de l'exploitant (toutes
 * organisations, filtre `organizationId`). Créés automatiquement par la
 * chaîne événement → alerte → incident.
 */
export const adminEventRoutes = () => {
  router
    .group(() => {
      router.get('/catalogue', [EventController, 'catalogue'])
      router.get('/', [EventController, 'index'])
    })
    .prefix('/events')

  router
    .group(() => {
      router.get('/', [EventController, 'alerts'])
      router.get('/:id', [EventController, 'showAlert'])
      router.patch('/:id/status', [EventController, 'alertStatus'])
    })
    .prefix('/alerts')
    .where('id', router.matchers.uuid())
}
