import router from '@adonisjs/core/services/router'
const DistributorController = () =>
  import('#presentation/http/controllers/distributor/distributor_controller')

/**
 * Espace distributeur (migration 040) : ses clients finaux et leurs
 * souscriptions (`distributor:read` / `distributor:write`). Sa propre
 * souscription se gère par `/subscriptions` (changement d'offre).
 */
export const distributorRoutes = () => {
  router
    .group(() => {
      router.get('/overview', [DistributorController, 'overview'])
      router.get('/offers', [DistributorController, 'offers'])

      router.get('/clients', [DistributorController, 'clients'])
      router.post('/clients', [DistributorController, 'storeClient'])
      router.get('/clients/:id', [DistributorController, 'client'])

      router.get('/subscriptions', [DistributorController, 'subscriptions'])
      router.post('/subscriptions', [DistributorController, 'storeSubscription'])
      router.get('/subscriptions/:id', [DistributorController, 'subscription'])
      router.patch('/subscriptions/:id', [DistributorController, 'updateSubscription'])
      router.post('/subscriptions/:id/status', [DistributorController, 'changeSubscriptionStatus'])
      router.post('/subscriptions/:id/change-offer', [
        DistributorController,
        'changeSubscriptionOffer',
      ])
      router.delete('/subscriptions/:id', [DistributorController, 'destroySubscription'])
    })
    .prefix('/distributor')
    .where('id', router.matchers.uuid())
}
