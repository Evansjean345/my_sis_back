import env from '#start/env'

/**
 * Configuration MÉTIER de la plateforme.
 *
 * Ces valeurs sont des paramètres de sécurité et d'exploitation, pas des
 * constantes de code. Les figer en dur dans un service les rendrait
 * invisibles à l'exploitation et intestables.
 *
 * Les seuils marqués (*) doivent être validés par SISBM avant mise en
 * production — cf. docs/01-modelisation §4.
 */
const sisbmConfig = {
  /** Filtrage qualité appliqué à chaque position reçue de Flespi. */
  ingestion: {
    maxHdop: env.get('INGEST_MAX_HDOP', 5),
    minSatellites: env.get('INGEST_MIN_SATELLITES', 4),
    /** Au-delà, la position est jugée physiquement impossible. */
    maxPlausibleSpeedKph: env.get('INGEST_MAX_PLAUSIBLE_SPEED_KPH', 250),
    /** Écart recorded_at / received_at signalant une trame de Store & Forward. */
    backlogThresholdSeconds: env.get('INGEST_BACKLOG_THRESHOLD_SECONDS', 300),
    /**
     * Trames traitées SIMULTANÉMENT, tous boîtiers confondus.
     *
     * Le traitement d'un message reste sérialisé PAR BOÎTIER (l'ordre des
     * positions conditionne la reconstitution des trajets), mais plusieurs
     * boîtiers — donc plusieurs organisations — avancent de front. Au-delà de
     * la taille du pool PostgreSQL (DB_POOL_MAX), on ne gagne plus rien : les
     * tâches attendraient une connexion.
     */
    concurrency: env.get('INGEST_CONCURRENCY', 4),
    /**
     * Profondeur de la file d'attente avant contre-pression. Atteinte, le
     * worker diffère ses acquittements : le broker retient la suite dans la
     * session persistante au lieu de gonfler la mémoire du process.
     */
    queueMaxLength: env.get('INGEST_QUEUE_MAX', 2000),
    /** Profondeur par boîtier : borne la rafale d'un seul tracker. */
    queueMaxPerDevice: env.get('INGEST_QUEUE_MAX_PER_DEVICE', 500),
  },

  /** Reconstitution des trajets. */
  trips: {
    idleTimeoutSeconds: env.get('TRIP_IDLE_TIMEOUT_SECONDS', 300),
    maxDurationHours: env.get('TRIP_MAX_DURATION_HOURS', 24),
    minDistanceMeters: env.get('TRIP_MIN_DISTANCE_M', 100),
  },

  /**
   * Immobilisation contrôlée — paramètres de sécurité.
   *
   * (*) safetySpeedKph : aucune coupure moteur au-dessus de ce seuil.
   * enabled reste à `false` tant que le test sur véhicule réel (Jalon 3)
   * n'a pas été validé par SISBM.
   */
  immobilization: {
    enabled: env.get('IMMOBILIZATION_ENABLED', true),
    safetySpeedKph: env.get('IMMOBILIZATION_SAFETY_SPEED_KPH', 5),
    commandTtlMinutes: env.get('IMMOBILIZATION_COMMAND_TTL_MINUTES', 15),
  },

  /**
   * Moteur de règles — exécution des règles (migration 042) : notifications
   * SMS / e-mail / push aux utilisateurs du client et coupure moteur.
   * `immobilization.enabled` reste l'interrupteur général des coupures.
   */
  rules: {
    /** `false` : les règles ne s'appliquent plus (configuration conservée). */
    enabled: env.get('RULE_ENGINE_ENABLED', true),
    /** Un événement plus ancien (rattrapage, trames en différé) ne déclenche aucune règle. */
    maxEventAgeMinutes: env.get('RULE_ENGINE_MAX_EVENT_AGE_MINUTES', 15),
    /** Attente de l'arrêt du véhicule avant d'abandonner une coupure demandée par une règle. */
    cutWaitMinutes: env.get('RULE_ENGINE_CUT_WAIT_MINUTES', 30),
  },

  /**
   * Immobilisation planifiée — moteur `node ace sisbm:schedules:enforce`.
   *
   * Le moteur passe par les cas d'usage d'immobilisation : `immobilization.enabled`
   * reste l'interrupteur général. `enabled` ci-dessous ne coupe QUE le moteur
   * planifié (les coupures manuelles restent possibles).
   */
  schedules: {
    enabled: env.get('SCHEDULE_ENFORCEMENT_ENABLED', true),
    /** Période d'un passage en mode `--watch`. */
    intervalSeconds: env.get('SCHEDULE_ENFORCE_INTERVAL_SECONDS', 60),
    /** Nouvelle tentative après un refus passager (véhicule en mouvement, pas de position…). */
    retryIntervalSeconds: env.get('SCHEDULE_ENFORCE_RETRY_SECONDS', 60),
    /** Nouvelle tentative après un refus durable ou un échec d'émission. */
    backoffSeconds: env.get('SCHEDULE_ENFORCE_BACKOFF_SECONDS', 900),
    /** Commandes moteur émises au plus par passage (limite REST flespi : 200/min en Free). */
    maxCommandsPerPass: env.get('SCHEDULE_ENFORCE_MAX_COMMANDS_PER_PASS', 50),
  },

  /**
   * Passerelle télématique flespi.
   *
   * `deviceType` accepte l'id numérique, le `name` ou le `title` flespi
   * (« Micodus MV730 ») : il est résolu DANS le protocole du canal, ce qui
   * interdit de créer un device d'un autre protocole que celui du canal.
   */
  /**
   * Géocodage inverse — serveur Nominatim AUTO-HÉBERGÉ (service Docker
   * `nominatim`, données OpenStreetMap de la Côte d'Ivoire). Ni flespi ni le
   * serveur public nominatim.openstreetmap.org (usage en flotte interdit).
   *
   * Sans NOMINATIM_URL, le géocodage est désactivé : `sisbm:geocode:addresses`
   * refuse de démarrer et `GET /geocoding/reverse` répond 503.
   */
  geocoding: {
    url: env.get('NOMINATIM_URL', ''),
    /** Langue des noms (paramètre `accept-language`). */
    language: env.get('NOMINATIM_LANGUAGE', 'fr'),
    timeoutMs: env.get('NOMINATIM_TIMEOUT_MS', 5000),
    /** Décimales de la clé de cache : 4 ≈ 11 m. */
    cachePrecision: env.get('GEOCODING_CACHE_PRECISION', 4),
    /** Durée de vie d'une adresse trouvée dans Redis (30 jours). */
    cacheTtlSeconds: env.get('GEOCODING_CACHE_TTL_SECONDS', 30 * 86_400),
    /** Période d'un passage de `sisbm:geocode:addresses --watch`. */
    intervalSeconds: env.get('GEOCODING_INTERVAL_SECONDS', 30),
    /** Cibles traitées au plus par type et par passage. */
    batchSize: env.get('GEOCODING_BATCH_SIZE', 200),
    /** Trajets et événements plus anciens ignorés (rattrapage de l'historique). */
    backfillDays: env.get('GEOCODING_BACKFILL_DAYS', 30),
    /** Dernière position : nouvelle adresse quand le véhicule a bougé de plus de… */
    refreshMeters: env.get('GEOCODING_REFRESH_METERS', 100),
    /** …et l'adresse affichée n'est plus montrée au-delà de cette distance. */
    displayMaxMeters: env.get('GEOCODING_DISPLAY_MAX_METERS', 250),
  },

  flespi: {
    token: env.get('FLESPI_TOKEN', ''),
    baseUrl: env.get('FLESPI_BASE_URL', 'https://flespi.io'),
    timeoutMs: env.get('FLESPI_TIMEOUT_MS', 10000),
    /** Canal micodus de la flotte (ex. 1442013). 0 = non configuré. */
    channelId: env.get('FLESPI_CHANNEL_ID', 0),
    /*
    Ajouter un nouveau protocole à la configuration
    */
    protocolName: env.get('FLESPI_PROTOCOL_NAME', 'micodus'),
    /*
    Ajouter un nouveau type de device
    */
    deviceType: env.get('FLESPI_DEVICE_TYPE', env.get('FLESPI_DEVICE_TYPE_ID', 'Micodus MV730')),
    /** Rétention des messages dans le device flespi, en secondes (défaut flespi : 1 an). */
    deviceMessagesTtl: env.get('FLESPI_DEVICE_MESSAGES_TTL', 31536000),

    /** Commandes mises en file : durée de vie et nombre d'essais de remise. */
    commandTtlSeconds: env.get('FLESPI_COMMAND_TTL_SECONDS', 3600),
    commandMaxAttempts: env.get('FLESPI_COMMAND_MAX_ATTEMPTS', 5),

    /**
     * Broker MQTT flespi. Authentification : username = jeton flespi,
     * mot de passe vide. Utiliser de préférence un jeton DÉDIÉ, restreint
     * par ACL aux topics `flespi/message/gw/devices/#` en lecture.
     */
    mqttHost: env.get('FLESPI_MQTT_HOST', 'mqtt.flespi.io'),
    mqttPort: env.get('FLESPI_MQTT_PORT', 8883),
    mqttTls: env.get('FLESPI_MQTT_TLS', true),
    mqttToken: env.get('FLESPI_MQTT_TOKEN', '') || env.get('FLESPI_TOKEN', ''),
    /** Identifiant STABLE : une session persistante est attachée au clientId. */
    clientId: env.get('FLESPI_MQTT_CLIENT_ID', 'sisbm-core'),
    topics: env
      .get('FLESPI_MQTT_TOPICS', 'flespi/message/gw/devices/+')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    /** Groupe de souscription partagée ($share/<groupe>/…) pour plusieurs workers. */
    shareGroup: env.get('FLESPI_MQTT_SHARE_GROUP', ''),
    /** Rétention de la session côté broker pendant une coupure, en secondes. */
    sessionExpirySeconds: env.get('FLESPI_MQTT_SESSION_EXPIRY', 86400),
    webhookSecret: env.get('FLESPI_WEBHOOK_SECRET', ''),
  },

  /**
   * Broker MQTT. Le TTL par message (MQTT 5) évite qu'une position périmée
   * soit rejouée : au-delà, elle ne prouve plus rien.
   */
  mqtt: {
    host: env.get('MQTT_HOST', '127.0.0.1'), //host en prod ubuntu
    port: env.get('MQTT_PORT', 1883),
    tls: env.get('MQTT_TLS', false),
    clientId: env.get('MQTT_CLIENT_ID', 'sisbm-ingest'),
    username: env.get('MQTT_USERNAME', ''),
    password: env.get('MQTT_PASSWORD', ''),
    topics: [env.get('MQTT_TOPIC_TELEMETRY', 'sisbm/telemetry/+/data')], //data
    qos: 1 as const,
    messageExpirySeconds: env.get('MQTT_MESSAGE_EXPIRY_SECONDS', 300),
    reconnectPeriodMs: env.get('MQTT_RECONNECT_PERIOD_MS', 2000),
    connectTimeoutMs: env.get('MQTT_CONNECT_TIMEOUT_MS', 10000),
    /** Plafond de la file interne — contre-pression. */
    maxInflightQueue: env.get('MQTT_MAX_INFLIGHT', 1000),
  },

  /**
   * SMS — service d'envoi unique (OTP, comptes, alertes à venir).
   *
   * `provider` : `twilio` en recette et en production ; `log` en
   * développement (le SMS est écrit dans la console, rien n'est envoyé —
   * interdit en production).
   * `enforceBalance` : chaque SMS débite `sms_balance` (crédits de la
   * plateforme) ; solde insuffisant = SMS refusé. Recharger par
   * `POST /api/v1/admin/sms/topup`.
   */
  sms: {
    provider: env.get('SMS_PROVIDER', 'log') as 'twilio' | 'log',
    brand: env.get('SMS_BRAND', 'SISBM CORE'),
    enforceBalance: env.get('SMS_ENFORCE_BALANCE', true),
    /** Indicatif ajouté à un numéro national saisi sans « + » (0161899990 → +2250161899990). */
    defaultDialCode: env.get('SMS_DEFAULT_DIAL_CODE', '225'),
  },

  /**
   * Notifications push (Expo, migration 041) : canal « push » des alertes.
   * `PUSH_PROVIDER=log` (défaut) écrit les notifications dans la console.
   */
  push: {
    provider: env.get('PUSH_PROVIDER', 'log') as 'expo' | 'log',
    baseUrl: env.get('EXPO_PUSH_BASE_URL', 'https://exp.host'),
    /** Facultatif : exigé si la sécurité push renforcée est active sur le projet Expo. */
    accessToken: env.get('EXPO_ACCESS_TOKEN', ''),
    timeoutMs: env.get('EXPO_PUSH_TIMEOUT_MS', 10_000),
  },

  /**
   * Twilio Programmable Messaging.
   *
   * Authentification par CLÉ D'API (`SK…` + secret) de préférence : révocable
   * seule, sans toucher à l'Auth Token du compte. L'Auth Token reste requis
   * pour VÉRIFIER la signature des webhooks (`X-Twilio-Signature`).
   */
  twilio: {
    accountSid: env.get('TWILIO_ACCOUNT_SID', ''),
    apiKeySid: env.get('TWILIO_API_KEY_SID', ''),
    apiKeySecret: env.get('TWILIO_API_KEY_SECRET', ''),
    authToken: env.get('TWILIO_AUTH_TOKEN', ''),
    baseUrl: env.get('TWILIO_BASE_URL', 'https://api.twilio.com'),
    timeoutMs: env.get('TWILIO_TIMEOUT_MS', 10000),
    /** Sender ID alphanumérique PRÉ-ENREGISTRÉ (Côte d'Ivoire), ou numéro E.164. */
    from: env.get('TWILIO_FROM', 'SISBM'),
    /** Prioritaire sur `from` s'il est renseigné. */
    messagingServiceSid: env.get('TWILIO_MESSAGING_SERVICE_SID', ''),
    /** URL PUBLIQUE exacte du webhook d'accusés de remise ; vide = pas d'accusés. */
    statusCallbackUrl: env.get('TWILIO_STATUS_CALLBACK_URL', ''),
  },

  /**
   * E-mails transactionnels — `brevo`, ou `log` (console, interdit en
   * production). L'expéditeur doit être VÉRIFIÉ dans Brevo.
   */
  mail: {
    provider: env.get('MAIL_PROVIDER', 'log') as 'brevo' | 'log',
    fromEmail: env.get('MAIL_FROM_EMAIL', 'no-reply@sisbm.ci'),
    fromName: env.get('MAIL_FROM_NAME', 'SISBM CORE'),
    replyTo: env.get('MAIL_REPLY_TO', ''),
  },

  /**
   * Notifications e-mail automatiques (outbox → Brevo), sans validation :
   *  - dossier ouvert, résolu ou clôturé → contact du client (`organizations.contact_email`)
   *    et déclarant quand il a laissé une adresse e-mail ;
   *  - alerte critique → `ALERT_EMAIL_RECIPIENTS` (liste séparée par des virgules),
   *    à défaut le contact de l'organisation plateforme.
   */
  notifications: {
    incidentEmails: env.get('NOTIFY_INCIDENT_EMAILS', true),
    criticalAlertEmails: env.get('NOTIFY_CRITICAL_ALERT_EMAILS', true),
    alertRecipients: env
      .get('ALERT_EMAIL_RECIPIENTS', '')
      .split(',')
      .map((e: string) => e.trim())
      .filter((e: string) => e.length > 0),
    /** Organisation plateforme : ses événements système n'écrivent pas « au client ». */
    platformOrganizationCode: env.get('PLATFORM_ORGANIZATION_CODE', 'sisbm'),
  },

  /**
   * Échéances des souscriptions — commande `node ace sisbm:subscriptions:deadlines`
   * (migration 040) : rappels J-30, J-7, J-1 puis fin automatique et avis de fin.
   */
  subscriptions: {
    /** `false` : plus de rappel ni d'avis de fin ; la fin automatique continue. */
    reminderEmails: env.get('SUBSCRIPTION_REMINDERS_ENABLED', true),
    /** Mode `--watch` : un passage toutes les N secondes (1 h par défaut). */
    watchIntervalSeconds: env.get('SUBSCRIPTION_DEADLINES_INTERVAL_SECONDS', 3600),
    /** Fuseau du « jour » de référence des échéances. */
    timezone: env.get('SUBSCRIPTION_TIMEZONE', 'Africa/Abidjan'),
  },

  /**
   * Cloudinary — photos des conducteurs, rangées dans le dossier `driver`.
   * Clé et secret dans `.env`, jamais commités (Cloudinary > Settings > API Keys).
   */
  cloudinary: {
    cloudName: env.get('CLOUDINARY_CLOUD_NAME', ''),
    apiKey: env.get('CLOUDINARY_API_KEY', ''),
    apiSecret: env.get('CLOUDINARY_API_SECRET', ''),
    driverFolder: env.get('CLOUDINARY_DRIVER_FOLDER', 'driver'),
  },

  /** API Brevo v3 — clé « API v3 » (`xkeysib-…`), jamais commitée. */
  brevo: {
    apiKey: env.get('BREVO_API_KEY', ''),
    baseUrl: env.get('BREVO_BASE_URL', 'https://api.brevo.com'),
    timeoutMs: env.get('BREVO_TIMEOUT_MS', 10000),
  },

  /** Codes à usage unique — cf. domain/identity/otp_policy.ts. */
  otp: {
    length: env.get('OTP_LENGTH', 6),
    ttlSeconds: env.get('OTP_TTL_SECONDS', 600),
    maxAttempts: env.get('OTP_MAX_ATTEMPTS', 5),
    resendCooldownSeconds: env.get('OTP_RESEND_COOLDOWN_SECONDS', 60),
    maxPerHour: env.get('OTP_MAX_PER_HOUR', 5),
  },

  /** Consommation de l'outbox — `node ace sisbm:outbox:dispatch --watch`. */
  outbox: {
    pollIntervalMs: env.get('OUTBOX_POLL_INTERVAL_MS', 2000),
    batchSize: env.get('OUTBOX_BATCH_SIZE', 50),
    maxAttempts: env.get('OUTBOX_MAX_ATTEMPTS', 8),
    retryBaseSeconds: env.get('OUTBOX_RETRY_BASE_SECONDS', 30),
    staleLockSeconds: env.get('OUTBOX_STALE_LOCK_SECONDS', 300),
  },

  /** Rétention — à confirmer avec le responsable conformité (ARTCI). */
  retention: {
    positionsMonths: env.get('RETENTION_POSITIONS_MONTHS', 24), //à definir sur 6mois
    ingestMessagesMonths: env.get('RETENTION_INGEST_MESSAGES_MONTHS', 1), //optimiser pour ne pas surcharger la base
    reportsDays: env.get('RETENTION_REPORTS_DAYS', 7), //ok
  },
}

export default sisbmConfig
