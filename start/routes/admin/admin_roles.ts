import router from '@adonisjs/core/services/router'

const RoleController = () => import('#presentation/http/controllers/identity/role_controller')

/** Rôles de toutes les organisations : système (lecture seule) et personnalisés. */
export const adminRoleRoutes = () => {
  router
    .group(() => {
      router.get('/catalog', [RoleController, 'catalogAll'])
      router.get('/', [RoleController, 'indexAll'])
      router.post('/', [RoleController, 'storeAll'])
      router.get('/:id', [RoleController, 'showAll'])
      router.patch('/:id', [RoleController, 'updateAll'])
      router.delete('/:id', [RoleController, 'destroyAll'])
    })
    .prefix('/roles')
    .where('id', router.matchers.uuid())
}
