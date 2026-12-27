import router from '@adonisjs/core/services/router'

const RoleController = () => import('#presentation/http/controllers/identity/role_controller')

/**
 * Rôles personnalisés de l'organisation de l'acteur.
 * La liste reste `GET /api/v1/roles` (UserController.roles, `userRoles`).
 */
export const customRoleRoutes = () => {
  router
    .group(() => {
      router.get('/catalog', [RoleController, 'catalog'])
      router.post('/', [RoleController, 'store'])
      router.patch('/:id', [RoleController, 'update'])
      router.delete('/:id', [RoleController, 'destroy'])
    })
    .prefix('/roles')
    .where('id', router.matchers.uuid())
}
