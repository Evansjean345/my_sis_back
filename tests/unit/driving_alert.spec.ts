import { test } from '@japa/runner'
import { EmailTemplates } from '#domain/notification/email_templates'
import {
  criticiteLabel,
  formaterDateFr,
  natureOf,
  profilsPourEmail,
  ruleAlertPush,
  ruleAlertSms,
  scheduleSummary,
  zoneParameter,
  type DrivingAlertFacts,
} from '#domain/notification/rule_alert_message'

/**
 * =========================================================================
 *  ALERTE DE CONDUITE — modèles e-mail et SMS (exemples du cahier)
 * =========================================================================
 */

const isGsm7 = (s: string) => /^[\x20-\x7Eàèéùìò\n]*$/.test(s)

const VITESSE: DrivingAlertFacts = {
  brand: 'SISBM CORE',
  reference: 'AL-2026-0412',
  ruleName: 'Vitesse poids lourds',
  severityLabel: criticiteLabel('critical'),
  nature: natureOf('overspeed', 'Vitesse de conduite'),
  profiles: [{ kind: 'vitesse', name: 'Poids lourd', parameter: '90 km/h' }],
  organizationName: 'Transports Koné',
  vehicleRegistration: 'AA-386-KA',
  driverName: 'Koné Ibrahim',
  // 23:12 à Abidjan (UTC+0)
  occurredAt: '2026-12-12T23:12:40Z',
  address: 'Boulevard Lagunaire, Plateau, Abidjan',
  location: { lat: 5.32, lng: -4.02 },
}

test.group('Alerte de conduite — SMS', () => {
  test('vitesse : exemple du cahier, mot pour mot', ({ assert }) => {
    assert.equal(
      ruleAlertSms(VITESSE),
      'SISBM CORE - ALERTE - AL-2026-0412 Excès de vitesse Poids lourd (90 km/h) AA-386-KA Koné Ibrahim; 12/12/2026 à 23:12'
    )
  })

  test('zone et horaires', ({ assert }) => {
    const zone = ruleAlertSms({
      ...VITESSE,
      nature: natureOf('geofence_exit', ''),
      profiles: [
        {
          kind: 'zone',
          name: 'Zone Plateau',
          parameter: zoneParameter({ shapeType: 'circle', radiusM: 2000 }),
        },
      ],
    })
    assert.include(zone, 'Sortie de zone Zone Plateau (rayon 2 km) AA-386-KA')

    const horaire = ruleAlertSms({
      ...VITESSE,
      nature: natureOf('schedule_violation', ''),
      profiles: [
        {
          kind: 'horaire',
          name: 'Horaires bureau',
          parameter: scheduleSummary(
            [1, 2, 3, 4, 5].map((d) => ({ dayOfWeek: d, start: '08:00:00', end: '18:00:00' }))
          ),
        },
      ],
    })
    assert.include(horaire, 'Utilisation hors horaires Horaires bureau (Lun-Ven 08:00-18:00)')
  })

  test('GSM-7 et 300 caractères au plus, dégradation progressive', ({ assert }) => {
    const long = ruleAlertSms({
      ...VITESSE,
      driverName: 'Écoulé Ôlivier Ça',
      profiles: [
        { kind: 'zone', name: 'Z'.repeat(150), parameter: 'rayon 2 km' },
        { kind: 'vitesse', name: 'V'.repeat(140), parameter: '90 km/h' },
      ],
    })
    assert.isTrue(isGsm7(long))
    assert.isAtMost(long.length, 300)
    assert.include(long, 'AL-2026-0412')
    assert.include(long, '; 12/12/2026 à 23:12')
    // Accents hors GSM-7 ramenés à la lettre de base, sans perdre de lettre.
    assert.include(ruleAlertSms({ ...VITESSE, driverName: 'Écoulé Ôlivier' }), 'Ecoulé Olivier')
  })

  test('sans conducteur ni profil : les champs vides disparaissent', ({ assert }) => {
    assert.equal(
      ruleAlertSms({ ...VITESSE, driverName: null, profiles: [] }),
      'SISBM CORE - ALERTE - AL-2026-0412 Excès de vitesse AA-386-KA; 12/12/2026 à 23:12'
    )
  })
})

test.group('Alerte de conduite — e-mail', () => {
  test('toutes les lignes du modèle, dans l’ordre', ({ assert }) => {
    const rendu = EmailTemplates.ruleTriggered({ ...VITESSE, engineCut: false })
    const attendu = [
      'SISBM CORE – ALERTE DE CONDUITE',
      "· Nom de l'alerte : Vitesse poids lourds",
      '· Référence : AL-2026-0412',
      '· Niveau de criticité : Critique',
      "· Nature de l'événement : Excès de vitesse",
      '· Profil concerné : Contrôle de vitesse : Poids lourd (90 km/h)',
      '· Client : Transports Koné',
      '· Immatriculation : AA-386-KA',
      '· Conducteur : Koné Ibrahim',
      '· Date et heure : 12/12/2026 à 23:12',
      '· Localisation : Boulevard Lagunaire, Plateau, Abidjan',
    ]
    let position = -1
    for (const ligne of attendu) {
      const i = rendu.text.indexOf(ligne)
      assert.isAbove(i, position, ligne)
      position = i
    }
    assert.include(rendu.text, 'openstreetmap.org')
    assert.include(rendu.subject, 'AL-2026-0412')
    assert.include(rendu.html, 'Voir sur la carte')
    assert.include(rendu.html, 'Contrôle de vitesse : Poids lourd (90 km/h)')
  })

  test('zone et horaires : libellé de la fonctionnalité', ({ assert }) => {
    assert.equal(
      profilsPourEmail([{ kind: 'zone', name: 'Zone Plateau', parameter: 'rayon 2 km' }]),
      'Zone géographique : Zone Plateau (rayon 2 km)'
    )
    assert.equal(
      profilsPourEmail([
        { kind: 'horaire', name: 'Horaires bureau', parameter: 'Lun-Ven 08:00-18:00' },
      ]),
      'Gestion horaire : Horaires bureau (Lun-Ven 08:00-18:00)'
    )
  })

  test('champs absents : « Non renseigné », coordonnées sans adresse', ({ assert }) => {
    const rendu = EmailTemplates.ruleTriggered({
      ...VITESSE,
      driverName: null,
      address: null,
      engineCut: true,
    })
    assert.include(rendu.text, '· Conducteur : Non renseigné')
    assert.include(rendu.text, '· Localisation : 5.32000, -4.02000')
    assert.include(rendu.text, 'coupure du moteur')
  })
})

test.group('Alerte de conduite — briques', () => {
  test('date JJ/MM/AAAA à HH:mm, heure d’Abidjan', ({ assert }) => {
    assert.equal(formaterDateFr('2026-01-05T07:03:00Z'), '05/01/2026 à 07:03')
  })

  test('résumé des créneaux d’un calendrier', ({ assert }) => {
    assert.equal(
      scheduleSummary([
        ...[1, 2, 3, 4, 5].map((d) => ({ dayOfWeek: d, start: '08:00', end: '18:00' })),
        { dayOfWeek: 6, start: '08:00', end: '12:00' },
      ]),
      'Lun-Ven 08:00-18:00, Sam 08:00-12:00'
    )
    assert.equal(
      scheduleSummary([
        { dayOfWeek: 1, start: '08:00', end: '12:00' },
        { dayOfWeek: 3, start: '08:00', end: '12:00' },
      ]),
      'Lun 08:00-12:00, Mer 08:00-12:00'
    )
    assert.isNull(scheduleSummary([]))
  })

  test('paramètre de zone', ({ assert }) => {
    assert.equal(zoneParameter({ shapeType: 'circle', radiusM: 2500 }), 'rayon 2,5 km')
    assert.equal(zoneParameter({ shapeType: 'circle', radiusM: 450 }), 'rayon 450 m')
    assert.isNull(zoneParameter({ shapeType: 'polygon', radiusM: null }))
  })

  test('push : la référence ouvre le titre', ({ assert }) => {
    const push = ruleAlertPush(VITESSE)
    assert.equal(push.title, 'AL-2026-0412 — Excès de vitesse · AA-386-KA')
    assert.include(push.body, 'Poids lourd (90 km/h)')
  })
})
