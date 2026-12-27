import type { ApplicationService } from '@adonisjs/core/types'
import { LucidUnitOfWork } from '#infrastructure/persistence/unit_of_work'
import { LucidAuditLogger } from '#infrastructure/persistence/audit_logger'
import { SystemClock } from '#infrastructure/services/clock'
import { UuidGenerator } from '#infrastructure/services/id_generator'
import { LucidDeviceCommandRepository } from '#infrastructure/persistence/repositories/device_command_repository'
import { LucidVehicleStateReader } from '#infrastructure/persistence/readers/vehicle_state_reader'
import { RequestImmobilization } from '#application/security/use_cases/request_immobilization'
import { DispatchEngineCommand } from '#application/security/use_cases/dispatch_engine_command'
import { RequestEngineRestore } from '#application/security/use_cases/request_engine_restore'
import { LucidDeviceProviderReader } from '#infrastructure/persistence/readers/device_provider_reader'
import sisbmConfig from '#config/sisbm'
import { FlespiClient } from '#infrastructure/gateways/flespi/flespi_client'
import {
  HttpFlespiCommandGateway,
  FlespiDeviceCommandGateway,
} from '#infrastructure/gateways/flespi/flespi_command_gateway'
import { FlespiDeviceGateway } from '#infrastructure/gateways/flespi/flespi_device_gateway'
import { FlespiChannelGateway } from '#infrastructure/gateways/flespi/flespi_channel_gateway'
import { FlespiProtocolGateway } from '#infrastructure/gateways/flespi/flespi_protocol_gateway'
import { FlespiCommandTracker } from '#infrastructure/gateways/flespi/flespi_command_tracker'
import { FlespiProvisioning } from '#infrastructure/gateways/flespi/flespi_provisioning'
import {
  LucidPositionRepository,
  LucidVehicleLastPositionRepository,
  LucidIngestMessageRepository,
} from '#infrastructure/persistence/repositories/telemetry_repositories'
import { LucidTripRepository } from '#infrastructure/persistence/repositories/trip_repository'
import { CachedDeviceResolver } from '#infrastructure/persistence/readers/device_resolver'
import { TransmitBroadcaster } from '#infrastructure/realtime/transmit_broadcaster'
import { LucidTripReader } from '#infrastructure/persistence/readers/trip_reader'
import { ListTrips } from '#application/telemetry/use_cases/list_trips'
import { GetTrip } from '#application/telemetry/use_cases/get_trip'
import { ReadTripPoints } from '#application/telemetry/use_cases/read_trip_points'
import { FollowVehicles } from '#application/telemetry/use_cases/follow_vehicles'
import { LucidIncidentRepository } from '#infrastructure/persistence/repositories/incident_repository'
import { ListIncidents } from '#application/incident/use_cases/list_incidents'
import { OpenIncident } from '#application/incident/use_cases/open_incident'
import { ChangeIncidentStatus } from '#application/incident/use_cases/change_incident_status'
import { AddIncidentNote } from '#application/incident/use_cases/add_incident_note'
import { DeclareIncident } from '#application/incident/use_cases/declare_incident'
import { BuildTripReport } from '#application/telemetry/use_cases/build_trip_report'
import {
  LucidOrganizationRepository,
  LucidRoleCatalog,
  LucidUserAccountRepository,
} from '#infrastructure/persistence/repositories/identity_repositories'
import { AdonisPasswordHasher } from '#infrastructure/services/password_hasher'
import { RoleAssignment } from '#application/identity/services/role_assignment'
import { CreateOrganization } from '#application/identity/use_cases/create_organization'
import { CreateOrganizationUser } from '#application/identity/use_cases/create_organization_user'
import {
  LucidDeviceGroupMembership,
  LucidDriverGroupMembership,
  LucidVehicleGroupMembership,
} from '#infrastructure/persistence/repositories/group_membership_repository'
import { LucidAuditLogReader } from '#infrastructure/persistence/readers/audit_log_reader'
import { CancelEngineCommand } from '#application/security/use_cases/cancel_engine_command'
import { EnforceUsageSchedules } from '#application/scheduling/use_cases/enforce_usage_schedules'
import { FillMissingAddresses } from '#application/geocoding/use_cases/fill_missing_addresses'
import { NominatimReverseGeocoder } from '#infrastructure/geocoding/nominatim_reverse_geocoder'
import { CachedReverseGeocoder } from '#infrastructure/geocoding/cached_reverse_geocoder'
import { LucidAddressTargetRepository } from '#infrastructure/persistence/repositories/address_target_repository'
import { UseCaseEngineCommandIssuer } from '#application/scheduling/engine_command_issuer'
import { LucidUsageScheduleRepository } from '#infrastructure/persistence/repositories/usage_schedule_repository'
import {
  LucidEnforcementEventLog,
  LucidEnforcementReader,
  LucidEnforcementStateStore,
} from '#infrastructure/persistence/readers/schedule_enforcement_reader'
import logger from '@adonisjs/core/services/logger'
import env from '#start/env'
import { SuspendUserAccount } from '#application/identity/use_cases/suspend_user_account'
import {
  CreateCustomRole,
  DeleteCustomRole,
  UpdateCustomRole,
} from '#application/identity/use_cases/manage_custom_roles'
import { LucidCustomRoleRepository } from '#infrastructure/persistence/repositories/custom_role_repository'
import { RequestPasswordReset } from '#application/identity/use_cases/request_password_reset'
import { VerifyPasswordResetCode } from '#application/identity/use_cases/verify_password_reset_code'
import { ResetPassword } from '#application/identity/use_cases/reset_password'
import { OtpVerifier } from '#application/identity/services/otp_verifier'
import { SmsSender } from '#application/notification/services/sms_sender'
import { IdentityNotifications } from '#application/notification/handlers/identity_notifications'
import { EmailSender } from '#application/notification/services/email_sender'
import { NotificationDispatcher } from '#application/notification/services/notification_dispatcher'
import type { EmailGateway } from '#application/notification/ports'
import { BrevoClient } from '#infrastructure/gateways/brevo/brevo_client'
import { BrevoEmailGateway } from '#infrastructure/gateways/brevo/brevo_email_gateway'
import { LogEmailGateway } from '#infrastructure/gateways/brevo/log_email_gateway'
import {
  BrevoSenderDirectory,
  ConfiguredSenderDirectory,
} from '#infrastructure/gateways/brevo/brevo_sender_directory'
import {
  ListEmailHistory,
  ListEmailSenders,
  SendAdminEmail,
} from '#application/notification/use_cases/email_admin_use_cases'
import { IncidentNotifications } from '#application/notification/handlers/incident_notifications'
import { PushSender } from '#application/notification/services/push_sender'
import {
  TestAlertChannel,
  UpdateAlertChannel,
} from '#application/notification/use_cases/alert_channel_use_cases'
import {
  LucidAlertChannelSettings,
  LucidPushTokenRepository,
} from '#infrastructure/persistence/repositories/alert_channel_repositories'
import { ExpoPushGateway } from '#infrastructure/gateways/expo/expo_push_gateway'
import { LogPushGateway } from '#infrastructure/gateways/expo/log_push_gateway'
import { ProcessSubscriptionDeadlines } from '#application/billing/use_cases/process_subscription_deadlines'
import { LucidSubscriptionDeadlineRepository } from '#infrastructure/persistence/repositories/subscription_deadline_repository'
import { LucidEmailHistoryReader } from '#infrastructure/persistence/readers/email_history_reader'
import { LucidNotificationContactReader } from '#infrastructure/persistence/readers/notification_contact_reader'
import type { SmsGateway } from '#application/notification/ports'
import { LucidOtpRepository } from '#infrastructure/persistence/repositories/otp_repository'
import {
  LucidNotificationJournal,
  LucidSmsBalanceLedger,
} from '#infrastructure/persistence/repositories/notification_repositories'
import { HmacOtpCodeService } from '#infrastructure/services/otp_code_service'
import { TwilioClient } from '#infrastructure/gateways/twilio/twilio_client'
import { TwilioSmsGateway } from '#infrastructure/gateways/twilio/twilio_sms_gateway'
import { TwilioAccountGateway } from '#infrastructure/gateways/twilio/twilio_account_gateway'
import { LogSmsGateway } from '#infrastructure/gateways/sms/log_sms_gateway'
import { OutboxDispatcher } from '#infrastructure/messaging/outbox_dispatcher'
import { DEFAULT_EVENT_THRESHOLDS } from '#domain/event/code_legacy/event/event_thresholds'
import { RecordEvents } from '#application/event/use_cases/record_events'
import { DetectTrackerEvents } from '#application/event/use_cases/detect_tracker_events'
import { ScanEventWatchdogs } from '#application/event/use_cases/scan_event_watchdogs'
import {
  ChangeAlertStatus,
  ListAlerts,
  ListEvents,
} from '#application/event/use_cases/alert_use_cases'
import { CommandFailureEvents } from '#application/event/handlers/command_failure_events'
import { ScheduleViolationEvents } from '#application/event/handlers/schedule_violation_events'
import {
  LucidCommandContextReader,
  LucidEventStore,
  LucidGeofenceLocator,
  LucidTrackerEventStateStore,
  LucidWatchdogReader,
} from '#infrastructure/persistence/repositories/event_repository'
import { LucidEventReader } from '#infrastructure/persistence/readers/event_reader'
import { hostname } from 'node:os'
import { EvaluateRules } from '#application/policy/use_cases/evaluate_rules'
import { ProcessRuleEngineCuts } from '#application/policy/use_cases/process_rule_engine_cuts'
import { UseCaseRuleEngineCommandIssuer } from '#application/policy/rule_engine_command_issuer'
import { RuleNotifications } from '#application/notification/handlers/rule_notifications'
import {
  LucidRuleCutStore,
  LucidRuleEvaluationReader,
  LucidRuleExecutionStore,
} from '#infrastructure/persistence/repositories/rule_execution_repository'
import { LucidRuleNotificationReader } from '#infrastructure/persistence/readers/rule_notification_reader'

/**
 * =========================================================================
 *  COMPOSITION ROOT
 * =========================================================================
 *
 * SEUL endroit du projet où les interfaces du domaine rencontrent leurs
 * implémentations concrètes. Partout ailleurs, le code dépend d'abstractions.
 *
 * Le câblage est EXPLICITE, pas auto-résolu. Les dépendances des cas d'usage
 * sont des interfaces TypeScript : elles n'existent pas au runtime, le
 * conteneur ne peut donc pas les déduire. C'est un avantage — la composition
 * complète du système se lit d'un seul coup d'oeil, ici.
 *
 * Pour brancher des doubles en test, on ne modifie que ce fichier.
 *
 * Vérification de la santé de l'architecture :
 *
 *     grep -rl "@adonisjs" app/modules/<ctx>/domain/       -> doit être vide
 *     grep -rl "@adonisjs" app/modules/<ctx>/application/  -> seulement `inject`
 */
export default class ContainerProvider {
  constructor(protected app: ApplicationService) {}

  register() {
    const immo = sisbmConfig.immobilization
    const flespi = {
      token: sisbmConfig.flespi.token,
      baseUrl: sisbmConfig.flespi.baseUrl,
      timeoutMs: sisbmConfig.flespi.timeoutMs,
    }

    // ------------------------------------------------------------- Flespi
    // Un SEUL client HTTP partagé : même jeton, même politique de réessai.
    this.app.container.singleton(FlespiClient, () => new FlespiClient(flespi))
    this.app.container.singleton(FlespiChannelGateway, async (resolver) => {
      return new FlespiChannelGateway(await resolver.make(FlespiClient))
    })
    this.app.container.singleton(FlespiDeviceGateway, async (resolver) => {
      return new FlespiDeviceGateway(await resolver.make(FlespiClient))
    })
    // Singleton : son cache du catalogue protocoles n'a d'intérêt que partagé.
    this.app.container.singleton(FlespiProtocolGateway, async (resolver) => {
      return new FlespiProtocolGateway(await resolver.make(FlespiClient))
    })
    this.app.container.singleton(HttpFlespiCommandGateway, async (resolver) => {
      return new HttpFlespiCommandGateway(await resolver.make(FlespiClient))
    })
    this.app.container.singleton(FlespiCommandTracker, async (resolver) => {
      return new FlespiCommandTracker(await resolver.make(HttpFlespiCommandGateway))
    })
    this.app.container.singleton(FlespiProvisioning, async (resolver) => {
      return new FlespiProvisioning(
        await resolver.make(FlespiChannelGateway),
        await resolver.make(FlespiDeviceGateway),
        await resolver.make(FlespiProtocolGateway)
      )
    })
    // Adaptateur du port sécurité — prêt pour le branchement de l'immobilisation (Jalon 3).
    this.app.container.singleton(FlespiDeviceCommandGateway, async (resolver) => {
      return new FlespiDeviceCommandGateway(
        await resolver.make(HttpFlespiCommandGateway),
        immo.commandTtlMinutes * 60
      )
    })

    // ------------------------------------------------------------- télémétrie
    // Le résolveur est un SINGLETON : son cache mémoire n'a d'intérêt que
    // partagé entre toutes les trames du processus.
    this.app.container.singleton(CachedDeviceResolver, () => new CachedDeviceResolver())
    this.app.container.singleton(LucidPositionRepository, () => new LucidPositionRepository())
    this.app.container.singleton(LucidTripRepository, () => new LucidTripRepository())
    this.app.container.singleton(
      LucidIngestMessageRepository,
      () => new LucidIngestMessageRepository()
    )
    this.app.container.singleton(
      LucidVehicleLastPositionRepository,
      () => new LucidVehicleLastPositionRepository()
    )
    this.app.container.singleton(TransmitBroadcaster, () => new TransmitBroadcaster())
    // ------------------------------------------------------------- lecture des trajets
    this.app.container.singleton(LucidTripReader, () => new LucidTripReader())
    this.app.container.singleton(
      ListTrips,
      async (r) => new ListTrips(await r.make(LucidTripReader))
    )
    this.app.container.singleton(GetTrip, async (r) => new GetTrip(await r.make(LucidTripReader)))
    this.app.container.singleton(
      ReadTripPoints,
      async (r) => new ReadTripPoints(await r.make(LucidTripReader))
    )
    this.app.container.singleton(
      FollowVehicles,
      async (r) => new FollowVehicles(await r.make(LucidTripReader))
    )
    this.app.container.singleton(
      BuildTripReport,
      async (r) => new BuildTripReport(await r.make(LucidTripReader))
    )

    // ------------------------------------------------------------- incidents
    this.app.container.singleton(LucidIncidentRepository, () => new LucidIncidentRepository())
    this.app.container.singleton(
      ListIncidents,
      async (r) => new ListIncidents(await r.make(LucidIncidentRepository))
    )
    this.app.container.singleton(
      OpenIncident,
      async (r) =>
        new OpenIncident(
          await r.make(LucidIncidentRepository),
          new SystemClock(),
          new LucidAuditLogger()
        )
    )
    this.app.container.singleton(
      ChangeIncidentStatus,
      async (r) =>
        new ChangeIncidentStatus(
          await r.make(LucidIncidentRepository),
          new SystemClock(),
          new LucidAuditLogger()
        )
    )
    // Déclaration pour le compte d'un client : passe par l'ouverture d'un dossier.
    this.app.container.singleton(
      DeclareIncident,
      async (r) => new DeclareIncident(await r.make(OpenIncident), new SystemClock())
    )
    // Suivi du dossier : note du super administrateur.
    this.app.container.singleton(
      AddIncidentNote,
      async (r) =>
        new AddIncidentNote(await r.make(LucidIncidentRepository), new LucidAuditLogger())
    )

    // ------------------------------------------------------------- sécurité
    this.app.container.singleton(RequestImmobilization, () => {
      return new RequestImmobilization(
        new LucidUnitOfWork(),
        new LucidDeviceCommandRepository(),
        new LucidVehicleStateReader(),
        new SystemClock(),
        new UuidGenerator(),
        new LucidAuditLogger(),
        {
          safetySpeedKph: immo.safetySpeedKph,
          commandTtlMinutes: immo.commandTtlMinutes,
        }
      )
    })

    /**
     * Émission réelle vers le boîtier. Le garde-fou `immo.enabled`
     * (IMMOBILIZATION_ENABLED) est porté par le cas d'usage : tant qu'il est
     * à `false`, aucune coupure ne part, quel que soit l'appelant.
     */
    this.app.container.singleton(DispatchEngineCommand, async (resolver) => {
      return new DispatchEngineCommand(
        new LucidUnitOfWork(),
        new LucidDeviceCommandRepository(),
        new LucidVehicleStateReader(),
        new LucidDeviceProviderReader(),
        await resolver.make(FlespiDeviceCommandGateway),
        new SystemClock(),
        new LucidAuditLogger(),
        {
          enabled: immo.enabled,
        }
      )
    })

    this.app.container.singleton(RequestEngineRestore, () => {
      return new RequestEngineRestore(
        new LucidUnitOfWork(),
        new LucidDeviceCommandRepository(),
        new LucidVehicleStateReader(),
        new SystemClock(),
        new UuidGenerator(),
        new LucidAuditLogger(),
        {
          safetySpeedKph: immo.safetySpeedKph,
          commandTtlMinutes: immo.commandTtlMinutes,
        }
      )
    })

    this.app.container.singleton(CancelEngineCommand, () => {
      return new CancelEngineCommand(
        new LucidUnitOfWork(),
        new LucidDeviceCommandRepository(),
        new SystemClock(),
        new LucidAuditLogger()
      )
    })

    // ------------------------------------------------------------- immobilisation planifiée
    this.registerScheduling()

    // ------------------------------------------------------------- notification (SMS)
    this.registerNotification()

    // ------------------------------------------------------------- identité
    this.registerIdentity()

    // ------------------------------------------------------------- outbox
    this.registerOutbox()
    // Événements → alertes → incidents (fichier « LISTE DES ÉVÉNEMENTS SISBM CORE »).
    this.registerEvents()

    // ------------------------------------------------------------- groupes et audit
    // Adaptateurs sans état : un singleton suffit, et le conteneur peut les
    // injecter directement dans les contrôleurs (@inject).
    this.app.container.singleton(
      LucidVehicleGroupMembership,
      () => new LucidVehicleGroupMembership()
    )
    this.app.container.singleton(LucidDeviceGroupMembership, () => new LucidDeviceGroupMembership())
    this.app.container.singleton(LucidDriverGroupMembership, () => new LucidDriverGroupMembership())
    this.app.container.singleton(LucidAuditLogger, () => new LucidAuditLogger())
    this.app.container.singleton(LucidAuditLogReader, () => new LucidAuditLogReader())
  }

  /**
   * Immobilisation planifiée — calendriers d'utilisation appliqués au moteur.
   *
   * Le moteur n'a AUCUN accès direct à la passerelle : il émet par
   * `UseCaseEngineCommandIssuer`, c'est-à-dire par les cas d'usage de
   * l'opérateur, avec tous leurs garde-fous (CM-07, CM-09, relais,
   * IMMOBILIZATION_ENABLED). Le suivi flespi (`FlespiCommandTracker`) sert de
   * réconciliateur avant chaque passage.
   */
  private registerScheduling() {
    const planif = sisbmConfig.schedules

    this.app.container.singleton(
      LucidUsageScheduleRepository,
      () => new LucidUsageScheduleRepository()
    )
    this.app.container.singleton(LucidEnforcementReader, () => new LucidEnforcementReader())

    // ---- Géocodage inverse : Nominatim auto-hébergé + cache Redis (migration 053)
    const geocodage = sisbmConfig.geocoding
    this.app.container.singleton(
      CachedReverseGeocoder,
      () =>
        new CachedReverseGeocoder(
          new NominatimReverseGeocoder({
            url: geocodage.url,
            language: geocodage.language,
            timeoutMs: geocodage.timeoutMs,
          }),
          {
            language: geocodage.language,
            precision: geocodage.cachePrecision,
            ttlSeconds: geocodage.cacheTtlSeconds,
          }
        )
    )
    this.app.container.singleton(
      FillMissingAddresses,
      async (resolver) =>
        new FillMissingAddresses(
          await resolver.make(CachedReverseGeocoder),
          new LucidAddressTargetRepository({
            backfillDays: geocodage.backfillDays,
            refreshMeters: geocodage.refreshMeters,
          })
        )
    )

    this.app.container.singleton(EnforceUsageSchedules, async (resolver) => {
      const issuer = new UseCaseEngineCommandIssuer(
        await resolver.make(RequestImmobilization),
        await resolver.make(RequestEngineRestore),
        await resolver.make(DispatchEngineCommand),
        await resolver.make(CancelEngineCommand)
      )
      return new EnforceUsageSchedules(
        await resolver.make(LucidEnforcementReader),
        new LucidEnforcementStateStore(),
        issuer,
        await resolver.make(FlespiCommandTracker),
        new SystemClock(),
        new LucidAuditLogger(),
        // Journal d'exécution (migration create_schedule_enforcement_events) :
        // 7e paramètre du constructeur, AVANT les réglages.
        new LucidEnforcementEventLog(),
        {
          retryIntervalSeconds: planif.retryIntervalSeconds,
          backoffSeconds: planif.backoffSeconds,
          maxCommandsPerPass: planif.maxCommandsPerPass,
        },
        (err, vehicleId) =>
          logger.error(
            { err, vehicleId },
            '[schedules] erreur pendant l’application d’un calendrier'
          ),
        // Gestion des événements : « Conduite hors horaires autorisés ».
        await resolver.make(ScheduleViolationEvents)
      )
    })
  }

  /**
   * Notification — SMS (Twilio).
   *
   * UN SEUL `SmsSender` pour toute la plateforme : il tient le solde global
   * et le journal. La passerelle est choisie par `SMS_PROVIDER` : `twilio`,
   * ou `log` en développement (aucun envoi, SMS dans la console).
   */
  private registerNotification() {
    const tw = sisbmConfig.twilio
    const sms = sisbmConfig.sms

    this.app.container.singleton(
      TwilioClient,
      () =>
        new TwilioClient({
          accountSid: tw.accountSid,
          apiKeySid: tw.apiKeySid,
          apiKeySecret: tw.apiKeySecret,
          authToken: tw.authToken,
          baseUrl: tw.baseUrl,
          timeoutMs: tw.timeoutMs,
        })
    )
    this.app.container.singleton(TwilioAccountGateway, async (resolver) => {
      return new TwilioAccountGateway(await resolver.make(TwilioClient))
    })
    this.app.container.singleton(LucidSmsBalanceLedger, () => new LucidSmsBalanceLedger())
    this.app.container.singleton(LucidNotificationJournal, () => new LucidNotificationJournal())

    this.app.container.singleton(SmsSender, async (resolver) => {
      const gateway: SmsGateway =
        sms.provider === 'twilio'
          ? new TwilioSmsGateway(await resolver.make(TwilioClient), {
              from: tw.from,
              messagingServiceSid: tw.messagingServiceSid,
              statusCallbackUrl: tw.statusCallbackUrl,
            })
          : new LogSmsGateway(this.app.inProduction)
      if (sms.provider !== 'twilio' && this.app.inProduction) {
        logger.error('[sms] SMS_PROVIDER=log en production : aucun SMS ne partira')
      }
      // Visible au démarrage de chaque processus : évite de chercher pourquoi
      // les SMS « restent dans les logs ».
      logger.info(`[sms] passerelle : ${gateway.provider}`)
      return new SmsSender(
        new LucidUnitOfWork(),
        gateway,
        await resolver.make(LucidNotificationJournal),
        await resolver.make(LucidSmsBalanceLedger),
        new SystemClock(),
        { enforceBalance: sms.enforceBalance },
        (message, meta) => logger.warn(meta, message)
      )
    })

    // ---- e-mail (Brevo)
    const mail = sisbmConfig.mail
    this.app.container.singleton(BrevoClient, () => new BrevoClient(sisbmConfig.brevo))
    this.app.container.singleton(EmailSender, async (resolver) => {
      const gateway: EmailGateway =
        mail.provider === 'brevo'
          ? new BrevoEmailGateway(await resolver.make(BrevoClient), {
              fromEmail: mail.fromEmail,
              fromName: mail.fromName,
              replyTo: mail.replyTo,
            })
          : new LogEmailGateway(this.app.inProduction)
      if (mail.provider !== 'brevo' && this.app.inProduction) {
        logger.error('[email] MAIL_PROVIDER=log en production : aucun e-mail ne partira')
      }
      logger.info(`[email] passerelle : ${gateway.provider}`)
      return new EmailSender(
        gateway,
        await resolver.make(LucidNotificationJournal),
        new SystemClock(),
        (message, meta) => logger.warn(meta, message)
      )
    })

    // ---- notifications push (Expo) et canaux des alertes (migration 041)
    const push = sisbmConfig.push
    this.app.container.singleton(LucidAlertChannelSettings, () => new LucidAlertChannelSettings())
    this.app.container.singleton(LucidPushTokenRepository, () => new LucidPushTokenRepository())
    this.app.container.singleton(PushSender, async (resolver) => {
      const gateway =
        push.provider === 'expo'
          ? new ExpoPushGateway({
              baseUrl: push.baseUrl,
              accessToken: push.accessToken,
              timeoutMs: push.timeoutMs,
            })
          : new LogPushGateway(this.app.inProduction)
      if (push.provider !== 'expo' && this.app.inProduction) {
        logger.error('[push] PUSH_PROVIDER=log en production : aucune notification push ne partira')
      }
      logger.info(`[push] passerelle : ${gateway.provider}`)
      return new PushSender(
        gateway,
        await resolver.make(LucidNotificationJournal),
        await resolver.make(LucidPushTokenRepository),
        new SystemClock(),
        (message, meta) => logger.warn(meta, message)
      )
    })
    this.app.container.singleton(UpdateAlertChannel, async (resolver) => {
      return new UpdateAlertChannel(
        await resolver.make(LucidAlertChannelSettings),
        new LucidAuditLogger()
      )
    })
    this.app.container.singleton(TestAlertChannel, async (resolver) => {
      return new TestAlertChannel(
        await resolver.make(LucidAlertChannelSettings),
        await resolver.make(LucidPushTokenRepository),
        await resolver.make(EmailSender),
        await resolver.make(SmsSender),
        await resolver.make(PushSender),
        { brand: mail.fromName }
      )
    })

    // ---- module e-mail du tableau de bord (expéditeurs, envoi, historique)
    const expediteurDefaut = { email: mail.fromEmail, name: mail.fromName }
    const annuaire = async (resolver: { make: <T>(c: new (...a: any[]) => T) => Promise<T> }) =>
      mail.provider === 'brevo'
        ? new BrevoSenderDirectory(await resolver.make(BrevoClient))
        : new ConfiguredSenderDirectory(expediteurDefaut)
    this.app.container.singleton(
      ListEmailSenders,
      async (resolver) => new ListEmailSenders(await annuaire(resolver), expediteurDefaut)
    )
    this.app.container.singleton(
      SendAdminEmail,
      async (resolver) =>
        new SendAdminEmail(
          await annuaire(resolver),
          await resolver.make(EmailSender),
          new LucidAuditLogger(),
          { brand: mail.fromName }
        )
    )
    this.app.container.singleton(
      ListEmailHistory,
      () => new ListEmailHistory(new LucidEmailHistoryReader())
    )

    // ---- échéances des souscriptions (migration 040) : rappels e-mail et fin automatique
    this.app.container.singleton(ProcessSubscriptionDeadlines, async (resolver) => {
      const c = sisbmConfig.subscriptions
      return new ProcessSubscriptionDeadlines(
        new LucidSubscriptionDeadlineRepository(),
        await resolver.make(EmailSender),
        new LucidAuditLogger(),
        new SystemClock(),
        { brand: mail.fromName, emails: Boolean(c.reminderEmails), timezone: c.timezone }
      )
    })

    // ---- répartiteur : le canal du message choisit l'expéditeur
    this.app.container.singleton(NotificationDispatcher, async (resolver) => {
      return new NotificationDispatcher(
        await resolver.make(SmsSender),
        await resolver.make(EmailSender)
      )
    })
  }

  /** Outbox — handlers enregistrés auprès de `node ace sisbm:outbox:dispatch`. */
  private registerOutbox() {
    const cfg = sisbmConfig.outbox
    this.app.container.singleton(IdentityNotifications, async (resolver) => {
      return new IdentityNotifications(
        new LucidUserAccountRepository(),
        await resolver.make(NotificationDispatcher),
        { brand: sisbmConfig.sms.brand }
      )
    })
    // E-mails automatiques : dossiers (client) et alertes critiques (équipe SISBM).
    this.app.container.singleton(IncidentNotifications, async (resolver) => {
      const n = sisbmConfig.notifications
      return new IncidentNotifications(
        new LucidNotificationContactReader(n.platformOrganizationCode),
        await resolver.make(EmailSender),
        {
          brand: sisbmConfig.mail.fromName,
          incidentEmails: Boolean(n.incidentEmails),
          criticalAlertEmails: Boolean(n.criticalAlertEmails),
          alertRecipients: n.alertRecipients,
        },
        {
          settings: await resolver.make(LucidAlertChannelSettings),
          sms: await resolver.make(SmsSender),
          push: await resolver.make(PushSender),
          tokens: await resolver.make(LucidPushTokenRepository),
        }
      )
    })
    // Moteur de règles : SMS / e-mail / push aux utilisateurs du client (migration 042).
    this.app.container.singleton(RuleNotifications, async (resolver) => {
      return new RuleNotifications(
        {
          reader: new LucidRuleNotificationReader(),
          sms: await resolver.make(SmsSender),
          email: await resolver.make(EmailSender),
          push: await resolver.make(PushSender),
          tokens: await resolver.make(LucidPushTokenRepository),
        },
        { brand: sisbmConfig.sms.brand }
      )
    })
    this.app.container.singleton(OutboxDispatcher, async (resolver) => {
      return new OutboxDispatcher(
        [
          await resolver.make(IdentityNotifications),
          await resolver.make(CommandFailureEvents),
          await resolver.make(IncidentNotifications),
          await resolver.make(RuleNotifications),
        ],
        {
          batchSize: cfg.batchSize,
          maxAttempts: cfg.maxAttempts,
          retryBaseSeconds: cfg.retryBaseSeconds,
          staleLockSeconds: cfg.staleLockSeconds,
        },
        `${hostname()}:${process.pid}`,
        (level, message, meta) => logger[level](meta, message)
      )
    })
  }

  /**
   * Événements → alertes → incidents. Une seule chaîne d'enregistrement
   * (`RecordEvents`) pour toutes les sources : trames du boîtier, plages
   * horaires, commandes, audit, connexions, surveillances périodiques.
   */
  private registerEvents() {
    const store = new LucidEventStore()
    const states = new LucidTrackerEventStateStore()
    this.app.container.singleton(RecordEvents, () => new RecordEvents(store, new SystemClock()))

    /**
     * Moteur de règles (migration 042) : les règles ACTIVES du client sont
     * appliquées après l'enregistrement des événements. Les coupures passent
     * par les cas d'usage d'immobilisation (CM-07, CM-09, interrupteur général).
     */
    const regles = sisbmConfig.rules
    this.app.container.singleton(ProcessRuleEngineCuts, async (r) => {
      return new ProcessRuleEngineCuts(
        new LucidRuleCutStore(),
        new UseCaseRuleEngineCommandIssuer(
          await r.make(RequestImmobilization),
          await r.make(DispatchEngineCommand),
          await r.make(CancelEngineCommand)
        ),
        new SystemClock()
      )
    })
    this.app.container.singleton(EvaluateRules, async (r) => {
      return new EvaluateRules(
        new LucidRuleEvaluationReader(),
        new LucidRuleExecutionStore(),
        await r.make(ProcessRuleEngineCuts),
        new SystemClock(),
        { maxEventAgeMinutes: regles.maxEventAgeMinutes, cutWaitMinutes: regles.cutWaitMinutes },
        (err, context) => logger.error({ err, ...context }, '[rules] règle non appliquée')
      )
    })

    this.app.container.singleton(DetectTrackerEvents, async (r) => {
      return new DetectTrackerEvents(
        states,
        new LucidGeofenceLocator(),
        await r.make(RecordEvents),
        DEFAULT_EVENT_THRESHOLDS,
        (err, deviceId) =>
          logger.error(
            { err, deviceId },
            '[events] détection impossible sur les trames du boîtier'
          ),
        // Moteur de règles : sans lui, aucune règle n'est appliquée aux trames.
        regles.enabled ? ((await r.make(EvaluateRules)) as never) : undefined
      )
    })
    this.app.container.singleton(ScanEventWatchdogs, async (r) => {
      return new ScanEventWatchdogs(
        new LucidWatchdogReader(),
        states,
        await r.make(RecordEvents),
        new SystemClock(),
        DEFAULT_EVENT_THRESHOLDS
      )
    })
    this.app.container.singleton(CommandFailureEvents, async (r) => {
      return new CommandFailureEvents(new LucidCommandContextReader(), await r.make(RecordEvents))
    })
    this.app.container.singleton(ScheduleViolationEvents, async (r) => {
      return new ScheduleViolationEvents(
        await r.make(RecordEvents),
        (err, vehicleId) =>
          logger.error({ err, vehicleId }, '[events] conduite hors horaires non enregistrée'),
        // Moteur de règles : règles « circulation hors horaire ».
        regles.enabled ? ((await r.make(EvaluateRules)) as never) : undefined
      )
    })
    this.app.container.singleton(LucidEventReader, () => new LucidEventReader())
    this.app.container.singleton(
      ListEvents,
      async (r) => new ListEvents(await r.make(LucidEventReader))
    )
    this.app.container.singleton(
      ListAlerts,
      async (r) => new ListAlerts(await r.make(LucidEventReader))
    )
    this.app.container.singleton(
      ChangeAlertStatus,
      async (r) => new ChangeAlertStatus(await r.make(LucidEventReader), new SystemClock())
    )
  }

  /**
   * Identité — création d'organisations et de comptes rattachés.
   * Appelé depuis `register()`.
   */
  private registerIdentity() {
    // Adaptateurs sans état : une instance partagée suffit.
    const organizations = new LucidOrganizationRepository()
    const users = new LucidUserAccountRepository()
    const roles = new LucidRoleCatalog()

    this.app.container.singleton(RoleAssignment, () => new RoleAssignment(roles))

    this.app.container.singleton(CreateOrganizationUser, async (resolver) => {
      return new CreateOrganizationUser(
        new LucidUnitOfWork(),
        organizations,
        users,
        await resolver.make(RoleAssignment),
        new AdonisPasswordHasher(),
        new UuidGenerator(),
        new LucidAuditLogger()
      )
    })

    // ---- rôles personnalisés (catalogue fermé, non-escalade, audit)
    const customRoles = new LucidCustomRoleRepository()
    this.app.container.singleton(
      CreateCustomRole,
      () =>
        new CreateCustomRole(
          new LucidUnitOfWork(),
          organizations,
          customRoles,
          new UuidGenerator(),
          new LucidAuditLogger()
        )
    )
    this.app.container.singleton(
      UpdateCustomRole,
      () => new UpdateCustomRole(new LucidUnitOfWork(), customRoles, new LucidAuditLogger())
    )
    this.app.container.singleton(
      DeleteCustomRole,
      () => new DeleteCustomRole(new LucidUnitOfWork(), customRoles, new LucidAuditLogger())
    )

    // ---- cycle de vie : suspension (événement → SMS par l'outbox)
    this.app.container.singleton(SuspendUserAccount, () => {
      return new SuspendUserAccount(new LucidUnitOfWork(), users, users, new LucidAuditLogger())
    })

    // ---- mot de passe oublié : OTP par SMS
    const otp = sisbmConfig.otp
    const otps = new LucidOtpRepository()
    const verifier = new OtpVerifier(otps, new HmacOtpCodeService(env.get('APP_KEY')), otp)

    this.app.container.singleton(RequestPasswordReset, async (resolver) => {
      return new RequestPasswordReset(
        new LucidUnitOfWork(),
        users,
        otps,
        new HmacOtpCodeService(env.get('APP_KEY')),
        await resolver.make(NotificationDispatcher),
        new SystemClock(),
        new UuidGenerator(),
        new LucidAuditLogger(),
        { policy: otp, brand: sisbmConfig.sms.brand }
      )
    })
    this.app.container.singleton(VerifyPasswordResetCode, () => {
      return new VerifyPasswordResetCode(new LucidUnitOfWork(), users, verifier, new SystemClock())
    })
    this.app.container.singleton(ResetPassword, () => {
      return new ResetPassword(
        new LucidUnitOfWork(),
        users,
        users,
        otps,
        verifier,
        new AdonisPasswordHasher(),
        new SystemClock(),
        new LucidAuditLogger()
      )
    })

    this.app.container.singleton(CreateOrganization, async (resolver) => {
      return new CreateOrganization(
        new LucidUnitOfWork(),
        organizations,
        users,
        roles,
        await resolver.make(RoleAssignment),
        new AdonisPasswordHasher(),
        new UuidGenerator(),
        new LucidAuditLogger()
      )
    })
  }

  async boot() {}
  async start() {}
  async ready() {}
  async shutdown() {}
}
