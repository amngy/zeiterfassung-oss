# Datenschutzerklärung: Zeiterfassung

> **ENTWURF: rechtlich prüfen lassen.** Dieses Dokument ist eine technische
> Vorlage und ersetzt keine Rechtsberatung. Bitte vor Verwendung durch eine
> fachkundige Stelle (Datenschutzbeauftragte:r, Fachanwält:in) prüfen und an die
> tatsächlichen Verhältnisse des Betriebs anpassen. Platzhalter in `[eckigen
> Klammern]` ausfüllen.

## 1. Verantwortlicher

[Firmenname], [Anschrift], [E-Mail], [Telefon].
[Ggf. Datenschutzbeauftragte:r: Name, Kontakt.]

## 2. Zweck der Verarbeitung

Diese Anwendung dient der **Erfassung und Verwaltung der Arbeitszeiten** der
Beschäftigten sowie der Verwaltung von **Urlaub und Abwesenheiten**. Erfasst und
verarbeitet werden insbesondere:

- Stammdaten: Name, dienstliche E-Mail-Adresse, Rolle, Eintritts-/Austrittsdatum,
  Bundesland (für Feiertage), Personalnummer der Lohnabrechnung (für den Export an
  die Lohnbuchhaltung), Beschäftigungsmerkmale (z. B. Minijob, leitende
  Funktion), ggf. Geburtsdatum (zur Anwendung des Jugendarbeitsschutzes) und
  Status der Schwerbehinderung (für den gesetzlichen Zusatzurlaub). [Nur falls
  genutzt:] eine PIN zum Stempeln am Terminal, nur als nicht umkehrbarer Hash
  gespeichert.
- [Nur falls Single Sign-on eingerichtet:] Verknüpfung mit dem Konto beim
  Anmeldeanbieter: Anbieter, dessen Kennung für die Person (nicht die E-Mail-Adresse
  als Schlüssel), die E-Mail-Adresse zum Zeitpunkt der Verknüpfung sowie Zeitpunkte
  der Verknüpfung und der letzten Anmeldung.
- Arbeitszeitdaten: Beginn, Ende und Dauer von Arbeits- und Pausenzeiten,
  Korrekturen und deren Begründungen; [Nur falls genutzt:] Buchungen im
  Arbeitszeitkonto (z. B. Auszahlung oder Verfall von Stunden) mit Begründung; je Stempelung der Erfassungsweg
  (z. B. Browser, QR-Code oder PIN am Terminal, dann mit der Bezeichnung des
  Terminals, z. B. „Eingang“). [Nur falls aktiviert:] zusätzlich der grob erkannte
  Gerätetyp (z. B. „iPhone · Safari“), ohne eindeutige Gerätekennung und ohne
  Standort.
- Abwesenheiten: Urlaub und Krankheitszeiten (inkl. Vorliegen einer AU-
  Bescheinigung als Ja/Nein-Kennzeichen, **keine Diagnosedaten**) sowie
  Sonderurlaub, Fortbildung, Dienstreise, Bildungsurlaub, Ehrenamt / Behörde,
  Freizeitausgleich, unbezahlter Urlaub, Elternzeit, Mutterschutz, „Kind krank“
  (§ 45 SGB V) und Pflege (PflegeZG), jeweils nur Art und
  Zeitraum.
- Kalender-Abo und lesende Schnittstelle: Name und Zeitraum genehmigter
  Abwesenheiten ganzer Tage als „abwesend“ [falls eingeschaltet: Urlaub als
  „Urlaub“], ohne Art, Notiz, AU-Vermerk und Stunden. Dafür werden geheime
  Zugangs-Token nur als nicht umkehrbarer Hash gespeichert, mit Zeitpunkt der
  Anlage und letzten Nutzung.
- [Falls E-Mail-Versand eingerichtet ist:] E-Mail-Benachrichtigungen an Ihre
  dienstliche Adresse: Link zum Festlegen oder Zurücksetzen des Passworts (nur als
  nicht umkehrbarer Hash gespeichert, einmal verwendbar, 60 Minuten bzw. 7 Tage
  gültig), Entscheidung über Urlaubs- und Korrekturanträge (mit Zeitraum und ggf.
  Anmerkung der Verwaltung) und das Hinweisschreiben zum Resturlaub als PDF.
  Angaben zu Krankheit werden nie per E-Mail versendet.
- Protokolldaten zu Änderungen (Wer, Wann, Was, Alt→Neu, Grund).

Es findet **keine** biometrische Erfassung, **keine** Standortverfolgung und
**keine** Leistungsbewertung statt. [Nur falls aktiviert:] Der Gerätetyp dient
ausschließlich der Plausibilitätsprüfung einzelner Stempelungen, etwa ob ein
Arbeitsende am Arbeitsplatz oder auf einem Mobilgerät erfasst wurde, und wird
nicht zu Profilen ausgewertet. [Bei Betriebsrat: Grundlage ist die
Betriebsvereinbarung vom …]

## 3. Rechtsgrundlagen

- **§ 26 Abs. 1 BDSG** i. V. m. **Art. 6 Abs. 1 lit. b/f DSGVO**: Verarbeitung
  zur Durchführung des Beschäftigungsverhältnisses bzw. berechtigtes Interesse an
  einer ordnungsgemäßen Arbeitszeiterfassung.
- **Art. 6 Abs. 1 lit. c DSGVO**: Erfüllung rechtlicher Pflichten
  (Arbeitszeitaufzeichnungspflicht; ArbZG, MiLoG § 17, Nachweis- und
  Aufbewahrungspflichten).
- Die Verarbeitung beruht **nicht auf Einwilligung**, da diese im
  Beschäftigungsverhältnis regelmäßig nicht freiwillig ist.

## 4. Empfänger

Zugriff haben ausschließlich berechtigte Personen: Beschäftigte auf **ihre
eigenen** Daten, Administrator:innen (z. B. Personalverwaltung) auf alle Daten im
erforderlichen Umfang. Eine Übermittlung an Dritte erfolgt nur, soweit gesetzlich
vorgeschrieben (z. B. an Finanzbehörden, Zoll, Sozialversicherungsträger) oder
zur Lohnabrechnung erforderlich. Wer das Kalender-Abo einrichtet, ruft den Kalender
über den eigenen Kalenderdienst (z. B. Microsoft, Google) ab; dieser speichert ihn
dort. Er enthält nur Name, Zeitraum und „abwesend“ [Team-Kalender für Beschäftigte
nur, wenn eingeschaltet; sonst nur eigene Abwesenheiten, für die Verwaltung das
Team]. Gesundheitsbezogene Arten sind darin nicht erkennbar. [Falls E-Mail-Versand
eingerichtet ist:] E-Mails werden über den E-Mail-Dienst (SMTP-Anbieter oder Microsoft 365) [Anbieter, Sitz, Auftragsverarbeitungsvertrag
nach Art. 28 DSGVO] versendet, der dabei Adresse, Betreff und Inhalt der Nachricht
verarbeitet. **Es werden keine Drittdienste für Analyse,
Tracking oder externe Schriftarten/CDNs eingebunden.**

[Nur falls Single Sign-on eingerichtet:] Die Anmeldung erfolgt über den
Anmeldedienst Ihrer Organisation (z. B. Microsoft Entra ID, Google oder ein eigener
OIDC-Anbieter). Dieser erfährt, dass Sie sich an der Zeiterfassung anmelden, und
stellt der Anwendung Kennung, E-Mail-Adresse und Namen bereit. Er erhält keine
Arbeitszeitdaten. Die Anwendung nutzt seine Dienste nur zur Anmeldung; mit dem
Anbieter sind die Verantwortlichkeit und ggf. ein Auftragsverarbeitungsvertrag
bzw. Drittlandgarantien zu klären.

## 5. Speicherdauer

Arbeitszeit- und abwesenheitsbezogene Daten werden für die Dauer der
gesetzlichen Aufbewahrungsfristen gespeichert. Mehrere Fristen überlagern sich:

- Arbeitszeitnachweise: **≥ 2 Jahre** (ArbZG § 16 Abs. 2), MiLoG-Aufzeichnungen
  ebenfalls ≥ 2 Jahre;
- sozialversicherungsrelevante Unterlagen: **≈ 4 Jahre**;
- lohn-/steuerrelevante Daten: ggf. bis zu **~10 Jahre**.

Die in der Anwendung hinterlegte Aufbewahrungsfrist ist konfigurierbar
(Voreinstellung: 4 Jahre, mindestens 2) und läuft ab dem Ende des
Kalenderjahres, in dem ein Datensatz entstanden ist. Nach Ablauf werden Zeiten,
Abwesenheiten, Anträge, Urlaubskonten (Jahresabschlüsse, Buchungen, Hinweisschreiben) und Protokolleinträge **gelöscht**; Konten
ausgeschiedener Beschäftigter werden **anonymisiert**. Die Löschung stößt die
Verwaltung an (Verwaltung → Aufbewahrung), sie läuft nicht automatisch.

Für den Gerätetyp einer Stempelung besteht keine Aufbewahrungspflicht. Er wird
nach einer eigenen, kürzeren Frist entfernt (Voreinstellung: 3 Monate,
einstellbar 1–24), ebenfalls über Verwaltung → Aufbewahrung; Zeitpunkt und
Erfassungsweg der Stempelung bleiben.

## 6. Rechte der betroffenen Personen

Betroffene haben das Recht auf **Auskunft** (Art. 15), **Berichtigung** (Art. 16),
**Löschung** (Art. 17, im Rahmen der Aufbewahrungspflichten),
**Einschränkung** (Art. 18), **Datenübertragbarkeit** (Art. 20) und **Widerspruch**
(Art. 21). Die Anwendung stellt hierfür Funktionen bereit (Datenexport pro Person,
Anonymisierung). Beschäftigte können die Änderungshistorie ihrer eigenen Einträge
jederzeit einsehen.

Zudem besteht ein **Beschwerderecht** bei einer Aufsichtsbehörde
([zuständige Landesdatenschutzbehörde eintragen]).

## 7. Datensicherheit

Übertragung ausschließlich verschlüsselt (HTTPS). Passwörter werden mit einem
modernen Verfahren (argon2id) gehasht. Konten mit Verwaltungsrechten melden
sich zusätzlich mit einem Code aus einer Authenticator-App an
(Zwei-Faktor-Anmeldung); für alle anderen ist sie freiwillig. Gespeichert werden
dafür der geheime Schlüssel der App-Verknüpfung und Prüfwerte (Hashes) der
Wiederherstellungscodes. [Nur falls Single Sign-on eingerichtet:] Die Anmeldung über den Anbieter ist nur für
von der Verwaltung angelegte Konten möglich; der Anbieter muss eine
Zwei-Faktor-Prüfung erzwingen. Zugriffe sind rollenbasiert beschränkt;
administrative und korrigierende Vorgänge werden manipulationssicher
protokolliert (revisionssichere, fortlaufende Protokollierung). Es gelten
geeignete technische und organisatorische Maßnahmen nach Art. 32 DSGVO.

## 8. Mitbestimmung

Sofern ein **Betriebsrat** besteht, unterliegt die Einführung und Anwendung
dieses Systems der Mitbestimmung nach § 87 Abs. 1 Nr. 6 BetrVG.

---
*Stand: [Datum]. Diese Erklärung ist anzupassen, sobald sich Zwecke, Empfänger
oder Fristen ändern.*
