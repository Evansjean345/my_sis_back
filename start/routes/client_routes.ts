// start/routes/client_routes.ts
import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'
import { auditLogsRoutes } from '#start/routes/client/audit'
import { deviceCommandsRoutes } from '#start/routes/client/device_commands'
import { deviceGroupRoutes } from '#start/routes/client/device_group'
import { deviceRoutes } from '#start/routes/client/devices'
import { fleetRoutes } from '#start/routes/client/fleet'
import { organizationRoutes } from '#start/routes/client/organizations'
import { userRoles, userRoutes } from '#start/routes/client/users'
import { customRoleRoutes } from '#start/routes/client/roles'
import { vehicleRoutes } from '#start/routes/client/vehicles'
import { vehicleGroupRoutes } from '#start/routes/client/vehicle_group'
import { getUtilsRoutes } from '#start/routes/client/utils'
import { SecurityAndImmobilizationRoutes } from '#start/routes/client/security_immobilizations'
import { usageScheduleRoutes } from '#start/routes/client/usage_schedules'
import { driverRoutes } from '#start/routes/client/drivers'
import { driverGroupRoutes } from '#start/routes/client/driver_group'
import { subscriptionRoutes } from '#start/routes/client/subscriptions'
import { ruleEngineRoutes } from '#start/routes/client/rule_engine'
import { distributorRoutes } from '#start/routes/client/distributor'
import { reportRoutes } from '#start/routes/client/reports'

export const clientRoutes = () => {
  router
    .group(() => {
      auditLogsRoutes()
      deviceCommandsRoutes()
      deviceGroupRoutes()
      vehicleGroupRoutes()
      deviceRoutes()
      fleetRoutes()
      organizationRoutes()
      userRoles()
      customRoleRoutes()
      userRoutes()
      vehicleRoutes()
      getUtilsRoutes()
      SecurityAndImmobilizationRoutes()
      usageScheduleRoutes()
      driverRoutes()
      driverGroupRoutes()
      subscriptionRoutes()
      ruleEngineRoutes()
      distributorRoutes()
      reportRoutes()
    })
    .use(middleware.auth())
}
