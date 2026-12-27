// start/routes/admin_routes.ts
import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'
import { adminDeviceCommandsGroup } from '#start/routes/admin/admin_device_command'
import { adminDeviceRoutes } from '#start/routes/admin/admin_device'
import { adminOrgRoutes } from '#start/routes/admin/admin_organizations'
import { adminUsersRoutes } from '#start/routes/admin/admin_users'
import { adminRoleRoutes } from '#start/routes/admin/admin_roles'
import { adminUtilRoutes } from '#start/routes/admin/admin_utils'
import { adminVehicleGroupRoutes } from '#start/routes/admin/admin_vehicle_group'
import { adminDeviceGroupRoutes } from '#start/routes/admin/admin_device_group'
import { adminVehicleRoutes } from '#start/routes/admin/admin_vehicle'
import { adminUsageScheduleRoutes } from '#start/routes/admin/admin_usage_schedules'
import { adminDriverRoutes } from '#start/routes/admin/admin_drivers'
import { adminSmsRoutes } from '#start/routes/admin/admin_sms'
import { adminOfferRoutes } from '#start/routes/admin/admin_offers'
import { adminSubscriptionRoutes } from '#start/routes/admin/admin_subscriptions'
import { adminRuleEngineRoutes } from '#start/routes/admin/admin_rule_engine'
import { adminIncidentRoutes } from '#start/routes/admin/admin_incidents'
import { adminReportRoutes } from '#start/routes/admin/admin_reports'
import { adminEventRoutes } from '#start/routes/admin/admin_events'
import { adminEmailRoutes } from '#start/routes/admin/admin_emails'
import { adminNotificationRoutes } from '#start/routes/admin/admin_notifications'

export const adminRoutes = () => {
  router
    .group(() => {
      adminDeviceGroupRoutes()
      adminDeviceCommandsGroup()
      adminVehicleGroupRoutes()
      adminVehicleRoutes()
      adminDeviceRoutes()
      adminOrgRoutes()
      adminUsersRoutes()
      adminRoleRoutes()
      adminUtilRoutes()
      adminUsageScheduleRoutes()
      adminDriverRoutes()
      adminSmsRoutes()
      adminOfferRoutes()
      adminSubscriptionRoutes()
      adminRuleEngineRoutes()
      adminIncidentRoutes()
      adminReportRoutes()
      adminEventRoutes()
      adminEmailRoutes()
      adminNotificationRoutes()
    })
    .prefix('/admin')
    .as('admin')
    .use([middleware.auth(), middleware.platformAdmin()])
}
