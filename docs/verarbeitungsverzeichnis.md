# Verzeichnis von Verarbeitungstätigkeiten: Arbeitszeiterfassung (Art. 30 DSGVO)

> **ENTWURF: rechtlich prüfen lassen.** Vorlage für den Eintrag „Arbeitszeit-
> erfassung" im Verarbeitungsverzeichnis des Verantwortlichen. Platzhalter `[…]`
> ausfüllen.

| Feld | Angabe |
|---|---|
| **Bezeichnung der Verarbeitung** | Arbeitszeiterfassung und Abwesenheitsverwaltung |
| **Verantwortlicher** | [Firmenname], [Anschrift], [Kontakt] |
| **Datenschutzbeauftragte:r** | [Name/Kontakt, falls bestellt] |
| **Zwecke** | Erfassung/Abrechnung der Arbeitszeit, Überstunden-/Gleitzeitkonto, Urlaubs- und Krankheitsverwaltung, Einhaltung von ArbZG/MiLoG, Lohnvorbereitung; [falls aktiviert:] Plausibilitätsprüfung einzelner Stempelungen anhand des Gerätetyps |
| **Rechtsgrundlagen** | § 26 Abs. 1 BDSG; Art. 6 Abs. 1 lit. b, c, f DSGVO |
| **Kategorien betroffener Personen** | Beschäftigte (inkl. Minijobber:innen, ggf. Minderjährige); Administrator:innen |
| **Kategorien personenbezogener Daten** | Stammdaten (Name, dienstl. E-Mail, Rolle, Beschäftigungszeitraum, Arbeitszeitmodell, Bundesland); Arbeits-/Pausenzeiten; je Stempelung Erfassungsweg (ggf. mit Bezeichnung des Terminals), [falls aktiviert:] grob erkannter Gerätetyp (ohne Gerätekennung, ohne Standort); Korrekturen mit Begründung; Urlaubs- und Krankheitszeiten (AU als Ja/Nein); Protokolldaten; Kalender-Abo und Schnittstelle: Name und Zeitraum genehmigter Abwesenheiten als „abwesend“ (optional „Urlaub“), ohne Art, Notiz, AU-Vermerk, Stunden; Zugangs-Token (nur als Hash) mit Anlage- und Nutzungszeitpunkt |
| **Besondere Kategorien (Art. 9)** | Grundsätzlich **keine**. Hinweis auf Schwerbehinderung wird ausschließlich als Status für den gesetzlichen Zusatzurlaub geführt; Krankheit ohne Diagnosedaten. Die Abwesenheitsarten „Mutterschutz“ (lässt auf eine Schwangerschaft schließen), „Kind krank“ und „Pflege“ (Pflege eines Angehörigen) sind gesundheitsbezogen und werden nur als Art und Zeitraum geführt, sichtbar für die Person selbst und die Verwaltung (Rechtsgrundlage Art. 9 Abs. 2 lit. b DSGVO i. V. m. § 26 Abs. 3 BDSG). Im Kalender-Abo und in der Schnittstelle erscheint jede Abwesenheit nur als „abwesend“, ohne Art, damit lassen sich diese Arten dort nicht erkennen; benennt die Verwaltung Urlaub als „Urlaub“, lässt sich aus „abwesend“ schließen, dass es kein Urlaub ist (mit Datenschutzbeauftragter:m/Betriebsrat abzustimmen). Keine biometrischen Daten. |
| **Kategorien von Empfängern** | Interne Personalverwaltung; bei gesetzlicher Pflicht: Finanzbehörden, Zoll (MiLoG), Sozialversicherungsträger; Lohnabrechnung [intern/extern: …]; Kalender-Abo: der Kalenderdienst, in dem Beschäftigte die Adresse abonnieren (z. B. Microsoft, Google), Name und Zeitraum als „abwesend“ für Beschäftigte mit Team-Kalender (nur Verwaltung, oder auch alle Beschäftigten, wenn aktiviert) |
| **Drittlandübermittlung** | **Keine** durch die Anwendung. Daten verbleiben auf der selbst gehosteten Instanz (Hosting: [Railway / EU-Region / eigener Server, präzisieren]). Ausnahme: Das Kalender-Abo wird vom Kalenderdienst der Abonnierenden abgerufen und dort gespeichert; Sitz und Garantien dieses Dienstes sind vom Verantwortlichen zu prüfen [falls das Abo genutzt wird]. |
| **Löschfristen** | Nach Ablauf der Aufbewahrungsfristen (ArbZG/MiLoG ≥ 2 J.; Sozialversicherung ≈ 4 J.; lohn-/steuerrelevant bis ~10 J.); danach Löschung (Zeiten, Abwesenheiten, Anträge, Urlaubskonten, Protokoll) bzw. Anonymisierung der Konten Ausgeschiedener, ausgelöst durch die Verwaltung (Verwaltung → Aufbewahrung). Frist in der Anwendung konfigurierbar (Voreinstellung 4 J., mindestens 2), gerechnet ab Ende des Kalenderjahres. Gerätetyp der Stempelungen: keine Aufbewahrungspflicht, wird nach eigener Frist entfernt (Voreinstellung 3 Monate, einstellbar 1–24), ebenfalls über Verwaltung → Aufbewahrung. |
| **Technische und organisatorische Maßnahmen (Art. 32)** | HTTPS-Transportverschlüsselung; argon2id-Passwort-Hashing; Zwei-Faktor-Anmeldung (TOTP) Pflicht für Administrationskonten, freiwillig für alle anderen; rollenbasierte Zugriffskontrolle (Mandant:innen sehen nur eigene Daten); Loginsperre nach Fehlversuchen; manipulationssichere, fortlaufende Protokollierung (revisionssicher); Versionierung statt Überschreiben; Sicherheits-Header (CSP/HSTS); Datensparsamkeit (keine Standort-/Biometriedaten, keine Gerätekennung; Gerätetyp nur nach Aktivierung und ohne Version); regelmäßige Backups. |

---
*Stand: [Datum]. Bei Änderungen von Zwecken, Empfängern, Fristen oder TOM ist der
Eintrag fortzuschreiben.*
