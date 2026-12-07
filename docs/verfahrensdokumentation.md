# Verfahrensdokumentation: Zeiterfassung (GoBD)

> **ENTWURF: rechtlich prüfen lassen.** Beschreibt, wie das System Arbeitszeiten
> erfasst, korrigiert, schützt und für die Lohnabrechnung exportiert. Dient als
> Grundlage einer GoBD-Verfahrensdokumentation und ist an den Betrieb anzupassen.

## 1. Zweck und Geltungsbereich

Das System erfasst die Arbeitszeiten der Beschäftigten **tagesaktuell** und
verwaltet Abwesenheiten. Es erfüllt die Pflicht zur Aufzeichnung der Arbeitszeit
(EuGH C-55/18; BAG 1 ABR 22/21) und ist auf **Revisions- und
Manipulationssicherheit** ausgelegt.

## 2. Rollen und Berechtigungen

- **Mitarbeiter:in:** erfasst eigene Zeiten (Stempeln/Pausen), sieht
  ausschließlich eigene Daten, stellt Korrekturanträge, sieht die
  Änderungshistorie der eigenen Einträge.
- **Administrator:in:** verwaltet Konten und Arbeitszeitmodelle, sieht alle
  Daten, genehmigt/lehnt Korrektur- und Urlaubsanträge, nimmt (versionierte und
  protokollierte) Korrekturen vor, verwaltet Parameter und Exporte.

Zugriff ist serverseitig rollenbasiert abgesichert; bei jedem schreibenden
Vorgang wird das Konto erneut gegen die Datenbank geprüft.

**Vier-Augen-Prinzip bei eigenen Anträgen.** Über eigene Korrektur- und
Abwesenheitsanträge entscheidet eine Administratorin nicht selbst, solange es
mindestens eine weitere aktive Administration (mit eingerichteter
Zwei-Faktor-Anmeldung) gibt; das gilt auch für das direkte Eintragen eigener
Abwesenheiten. Ist sie die einzige, ist die Entscheidung möglich, sonst bliebe
der Antrag liegen, und das Protokoll kennzeichnet sie als „eigener Antrag,
keine zweite Verwaltung“.

## 3. Erfassung (Vollständigkeit, Tagesaktualität)

Zeiten werden als **Arbeits-** und **Pausenintervalle** mit absoluten Zeitstempeln
erfasst (Zeitzone Europe/Berlin für Tagesgrenzen). Das System erkennt **Lücken
aktiv**: offene Einträge (eingestempelt, nie ausgestempelt), Arbeitstage ganz ohne
Eintrag und unplausibel lange offene Schichten werden gekennzeichnet und müssen
über den regulären Korrekturweg aufgelöst werden; es wird **niemals automatisch
ein Ende geraten oder still geschlossen**.

Gestempelt wird im Browser oder per **QR-Code an einem Terminal** (z. B. Tablet
am Eingang): Das Terminal zeigt einen Code, der alle 30 Sekunden wechselt und
serverseitig signiert ist; er wird höchstens 90 Sekunden lang angenommen. Die
Mitarbeitenden scannen ihn mit dem eigenen, angemeldeten Handy. Der Zeitpunkt
stammt in jedem Fall von der Serveruhr. Eine QR-Stempelung ist ein Hinweis auf
Anwesenheit, kein Beweis: ein laufend weitergeleitetes Foto des Codes lässt sich
technisch nicht ausschließen. Terminals werden von der Administration
gekoppelt und deaktiviert (protokolliert).

Für Beschäftigte ohne Smartphone kann je Terminal das **Stempeln mit PIN**
eingeschaltet werden: Name antippen, sechsstellige PIN eingeben. Die PIN
vergibt die Administration (zufällig erzeugt, nur einmal angezeigt, nur als
Hash gespeichert); Vergabe, Entfernen und das Ein-/Ausschalten am Terminal
werden protokolliert. Nach 5 falschen PINs ist das Konto, nach 20 falschen PINs
binnen 15 Minuten das Terminal für 15 Minuten für die PIN-Eingabe gesperrt.
Solche Stempelungen tragen den Erfassungsweg „Terminal“ mit dessen
Bezeichnung. Eine PIN beweist nicht, wer am Gerät stand: Wer sie kennt, kann
für die Person stempeln; deshalb ist sie nur so vertraulich wie ein Passwort zu
behandeln.

### 3.1 Pausenautomatik

Für Pausen gilt eine Ausnahme von der Regel „nichts ergänzen", weil das Unterlassen
hier zur *Über*erfassung führt: eine begonnene und nie beendete Pause ließ sich nicht
messen und blieb deshalb ganz unberücksichtigt, und ein Tag ganz ohne Pausenbuchung
wurde in voller Länge als Arbeitszeit gewertet. In beiden Fällen wurde nicht
gearbeitete Zeit vergütet.

Ist die **Pausenautomatik** aktiviert (Einstellungen → Pausenautomatik), setzt das
System deshalb eine Pause an:

- **Nie beendete Pause:** Sie wird mit der konfigurierten festen Länge gewertet,
  aber erst, wenn die zugehörige Arbeitssitzung beendet ist oder als vergessenes
  Ausstempeln gilt. Solange die Sitzung läuft, bleibt die Pause unangetastet.
- **Keine Pause erfasst:** Überschreitet die Arbeitszeit die Pausenschwelle des
  Regelprofils (§4 ArbZG), wird die fehlende Pausenzeit abgezogen, **gleitend**:
  höchstens so viel, wie die Schwelle überschritten ist. Nach §2 Abs. 1 ArbZG
  ist Arbeitszeit die Zeit *ohne* Pausen; ein Abzug, der den Tag unter die
  Schwelle drückt, ab der die Pause geschuldet ist, hätte in §4 keine Grundlage.
  Beispiele: 6:05 h → 6:00 h, ab 6:30 h volle 30 Minuten; 9:40 h → 9:00 h, ab
  9:45 h volle 45 Minuten. Der Abzug wird je **Schicht** ermittelt, damit auch
  eine über Mitternacht laufende Schicht erfasst wird. Ein automatischer Abzug
  beweist nicht, dass eine Pause genommen wurde (BAG 12.02.2025, 5 AZR 51/24),
  und nimmt deshalb nicht mehr, als §4 trägt.
- **Ausdrücklich ohne Pause:** Ist für eine Schicht bestätigt, dass ohne Pause
  gearbeitet wurde (genehmigte Korrektur mit der Angabe „keine Pause gemacht“
  oder Eintrag der Administration ohne Pause), wird für diese Schicht **nichts**
  abgezogen: Die tatsächlich geleistete Zeit ist aufzuzeichnen (§16 Abs. 2
  ArbZG). Der Verstoß gegen §4 bleibt als Hinweis sichtbar.

Maßgeblich für die Revisionssicherheit: **Die erfassten Stempelzeiten werden dadurch
nicht verändert.** Es wird kein Datensatz angelegt, geändert oder geschlossen; der
Abzug entsteht ausschließlich bei der Berechnung, wird in Zeitnachweis und Export
getrennt ausgewiesen und erzeugt am betroffenen Tag einen Hinweis („Pause automatisch
angesetzt" bzw. „Pause nie beendet") mit der Aufforderung zur Korrektur. Die
Pausenautomatik ist damit eine Absicherung gegen zu hohe Zeitgutschriften, **kein
Ersatz für die nach §16(2) ArbZG geforderte Aufzeichnung der tatsächlichen Zeiten**.
Sie ist abschaltbar; ohne sie wird ausschließlich erfasste Pausenzeit abgezogen.

Einstellungen, die bestimmen, wie Zeiten **bewertet** werden, Pausenautomatik,
Regelprofil, Jugendregelprofil und die Ausnahme einzelner Konten vom
Pausenabzug, sind **ab einem Datum wirksam** („gilt ab“). Eine Änderung wirkt
ab dem gewählten Tag; frühere Tage behalten die Regeln, mit denen sie bewertet
wurden, sodass ausgewertete und abgerechnete Monate sich nicht nachträglich
verändern. Eine noch nicht wirksame Änderung kann zurückgenommen werden. Jede
Fassung wird mit „gilt ab“ protokolliert.

Einzelne Konten können zusätzlich **vom automatischen Abzug ausgenommen** werden
(Profil → „Kein automatischer Pausenabzug"). Vorgesehen ist das für Verträge mit
höchstens sechs Stunden Tagessoll: Für die geschuldete Arbeitszeit ist dort keine
Pause vorgeschrieben, ein gelegentliches Überschreiten der Schwelle würde aber den
vollen Abzug auslösen. Die Ausnahme betrifft ausschließlich den Abzug bei **fehlender**
Pausenbuchung. Eine begonnene und nie beendete Pause wird weiterhin angesetzt (sie
hat tatsächlich stattgefunden), und der §4-Hinweis bleibt bestehen: Wer tatsächlich
über sechs Stunden arbeitet, benötigt eine Pause und muss sie nachtragen. Die
Ausnahme gilt ab einem Datum (siehe oben); Setzen und Entfernen werden
protokolliert.

## 4. Unveränderbarkeit und Korrekturen (Revisionssicherheit)

- Ein erfasster Zeitwert wird **nie überschrieben**, weder von Beschäftigten noch
  von der Administration.
- Eine Korrektur erzeugt eine **neue Version**, die auf das Original verweist; das
  Original wird als „ersetzt" markiert, aber nicht gelöscht.
- Korrekturen laufen über ein **Antrags-/Genehmigungsverfahren**. Ob
  Eigenkorrekturen erlaubt sind und ob sie genehmigt werden müssen, ist
  konfigurierbar (Voreinstellung: Genehmigung erforderlich).
- Beschäftigte beantragen Korrekturen immer als **Arbeitszeit** (Beginn und
  Ende); eine Pause wird nicht als eigener Zeitraum „gebucht“. Sie müssen
  zwingend angeben, **ob in dieser Zeit eine Pause gemacht wurde**, und wenn
  ja, wann. Eine korrigierte Schicht ohne Aussage zur Pause wäre kein
  vollständiger Nachweis: die Prüfung nach §4 ArbZG würde das Fehlen sonst als
  „keine Pause" auslegen, ohne dass das jemand erklärt hat. Die Angabe wird am
  Antrag gespeichert und der genehmigenden Stelle zusammen mit dem bisherigen
  Stand angezeigt (vorher → nachher, jeweils mit den Pausen). Mit der
  Genehmigung wird sie übernommen: angegebene Pausen
  als erfasste Pausen, „keine Pause gemacht“ als Kennzeichen der Schicht (dann
  kein automatischer Abzug, siehe 3.1); zuvor erfasste Pausen innerhalb der
  korrigierten Schicht werden als ersetzt markiert (nicht gelöscht). Die Art
  eines bestehenden Eintrags (Arbeit/Pause) lässt sich über einen Antrag nicht
  ändern.
- Die **Administration kann einen Zeitwert zusätzlich unmittelbar richtigstellen**
  („Alle Zeiten" → „Einzelne Zeiten korrigieren"), also ohne Antrag der betroffenen
  Person und unabhängig von der Rückwirkungssperre, die für Beschäftigte gilt. Das
  ist der Weg für Werte, die nachweislich falsch erfasst wurden und die sonst
  niemand mehr berichtigen könnte (z. B. ein durch vergessenes Ausstempeln über
  Mitternacht laufender Eintrag oder ein fehlerhafter Sammelnachtrag). Die
  Unveränderbarkeit bleibt dabei vollständig gewahrt: auch dieser Eingriff
  überschreibt nichts, sondern erzeugt eine neue Version, verlangt zwingend eine
  Begründung und wird protokolliert.
- Die Administration kann einen Eintrag zusätzlich **aus der Wertung nehmen**
  („Entfernen"). Das ist kein Löschen: die Zeile wird wie bei einer Korrektur als
  *ersetzt* markiert, zählt nicht mehr in Nachweisen und Auswertungen, bleibt aber
  im Rohdatenexport mit Versionen und im Protokoll dauerhaft sichtbar. Der Weg ist notwendig für
  **Doppelerfassungen**, dieselbe Schicht mehrfach angelegt, denn solange
  mehrere Einträge dieselbe Zeit abdecken, lässt sich keiner von ihnen korrigieren,
  ohne dass die Zeit doppelt gewertet würde. Auch hier gilt Begründungspflicht.
- Unter „Einzelne Zeiten korrigieren" zeigt der **Verlauf** eines korrigierten
  Eintrags alle früheren Fassungen mit Zeiten, ursprünglichen Stempelungen
  (Erfassungsweg, ggf. Gerätetyp) sowie Zeitpunkt, Person und Grund der Änderung.
- Jede Erstellung/Korrektur/Entscheidung wird mit **Akteur, Zeitpunkt, Alt-Wert,
  Neu-Wert und Pflichtbegründung** in einem **append-only-Protokoll** festgehalten.
  Das Protokoll kennt keine Änderungsfunktion; gelöscht werden Einträge nur nach
  Ablauf der Aufbewahrungsfrist (Abschnitt 8), und auch das wird protokolliert.

## 5. Regelprüfungen (ArbZG)

Geprüft werden die konfigurierbaren Schwellen: werktägliche Höchstarbeitszeit
(§3), Mindestpausen einschließlich der Mindestdauer anrechenbarer Abschnitte von
15 Minuten (§4 Abs. 1 S. 2), Mindestruhezeit von 11 Stunden zwischen zwei
Schichten (§5), Sonn- und Feiertagsarbeit (§9) sowie das strengere Profil für
Minderjährige (JArbSchG), das je **Tag** anhand des an diesem Tag geltenden
Alters gewählt wird.

Bezugsgröße von §3 und §4 ist die **Schicht**, nicht der Kalendertag: eine
durchgehende Arbeitszeit von 18:00 bis 06:00 Uhr wird als eine Schicht von zwölf
Stunden bewertet und dem Tag ihres Beginns zugerechnet. §5 wird zwischen
aufeinanderfolgenden Schichten gemessen, also auch innerhalb eines Kalendertages.

Die Schwellen liegen im **Regelprofil** (Daten, nicht Code) und gelten ab einem
Datum (siehe 3.1). Eine geplante Reform des ArbZG (wöchentliche statt tägliche
Höchstarbeitszeit) ist nicht abgebildet, solange sie nicht beschlossen ist.

**Wirkung der Prüfungen.** Die Prüfungen sind dokumentierend, nicht
verhindernd: Sie kennzeichnen Sachverhalte als „Hinweis" und weisen sie in der
Anwendung und in den Exporten aus. Eine Erfassung wird dadurch **nicht** blockiert. Das ist bewusst so
gestaltet: Nach §16 Abs. 2 ArbZG ist die tatsächlich geleistete Arbeitszeit
aufzuzeichnen. Eine Software, die das Speichern regelwidriger Zeiten verweigert,
erzeugt eine Unter­erfassung und damit einen weiteren Verstoß. Die Einhaltung der
Höchstarbeitszeiten ist eine organisatorische Aufgabe des Arbeitgebers; die
Anwendung macht Abweichungen sichtbar und nachweisbar.

**Nicht automatisiert überwacht** wird der Ausgleichszeitraum nach §3 S. 2 ArbZG
(Durchschnitt von 8 Stunden werktäglich über sechs Kalendermonate bzw. 24
Wochen): Er erfolgt organisatorisch. Die Auswertungen zeigen dafür den
Wochenverlauf je Person (Ist, Saldo, Ist im Verhältnis zum Soll, Abwesenheit).

Für Konten mit dem Kennzeichen **Minijob** überwacht die Anwendung die
Aufzeichnungsfrist nach §17 Abs. 1 MiLoG: Beginn, Ende und Dauer müssen bis zum
Ablauf des siebten auf den Arbeitstag folgenden Kalendertages aufgezeichnet sein.
Maßgeblich ist, wann ein Eintrag erstmals mit Beginn und Ende vorlag (beim
Stempeln der Zeitpunkt des Ausstempelns, sonst der Zeitpunkt der Erfassung); eine
spätere Korrektur eines rechtzeitig erfassten Eintrags gilt nicht als verspätet.
Einträge ohne Ende und verspätet vervollständigte Einträge erscheinen unter
„Korrekturen“, in „Alle Zeiten“ und im Monatsbericht (PDF/CSV). Für die in §2a
SchwarzArbG genannten Branchen gilt dieselbe Frist; sie werden über dasselbe
Kennzeichen erfasst.

## 6. Urlaub und Abwesenheiten

Urlaubsanträge durchlaufen eine Genehmigung; die Anzahl verbrauchter Arbeitstage
wird mit derselben Logik wie die Sollzeit berechnet (Feiertage/Teilzeit/halbe
Tage einheitlich). Ein Urlaub über den Jahreswechsel belastet jedes Jahr nur mit
seinen eigenen Tagen. Krankheit wird getrennt geführt und mindert den Urlaub
nicht. **§ 9 BUrlG** (Krankheit im Urlaub): Sobald die Arbeitsunfähigkeits­
bescheinigung vermerkt ist („AU liegt vor“, ein Klick), werden die
überschneidenden Urlaubstage automatisch gutgeschrieben; ohne AU nicht.

**Nachträgliche Anträge.** Urlaub und andere Abwesenheiten für vergangene Tage
können mit Pflichtbegründung beantragt werden; sie sind als „nachträglich“
gekennzeichnet und werden wie jeder Antrag genehmigt oder abgelehnt. Urlaub
wird regelmäßig im Voraus erteilt; ob ein zurückliegender Tag nachträglich als
Urlaub gelten soll, ist eine Entscheidung der Administration. Übersteigt ein
Antrag das verfügbare Urlaubskonto, wird gewarnt; gesperrt wird nicht.

**Urlaubskonto je Jahr.** Der Jahresurlaub wird am Personenprofil **so
eingetragen, wie er im Vertrag steht, bezogen auf eine 5-Tage-Woche**; die
Anwendung rechnet ihn auf die tatsächlich vereinbarten Arbeitstage um (z. B. 30
Tage → 24 Tage bei einer 4-Tage-Woche), bei einem Wechsel des
Arbeitszeitmodells im Jahr anteilig je Zeitraum (BAG 9 AZR 53/14). Gesetzlicher
Mindesturlaub (§3 BUrlG), Zusatzurlaub bei Schwerbehinderung (§208 SGB IX),
Jugendliche (§19 JArbSchG) und Zwölftelung bei Ein- und Austritt (§5 BUrlG)
werden berücksichtigt. Alles, was ein einzelnes Jahr darüber hinaus verändert,
ist eine **Buchung** für dieses Jahr mit Pflichtbegründung: Übertrag aus dem
Vorjahr, zusätzliche Tage (z. B. Kulanz), Kürzung (z. B. Elternzeit, §17 BEEG),
Abgeltung bei Austritt (§7 Abs. 4 BUrlG), Verfall und Korrektur. Buchungen
werden nicht geändert oder gelöscht, sondern durch eine Gegenbuchung storniert.

**Hinweispflicht und Verfall.** Urlaub verfällt nur, wenn die Person
rechtzeitig, konkret und für das jeweilige Jahr auf ihren Resturlaub und den
Verfall hingewiesen wurde (EuGH C-684/16; BAG 9 AZR 541/15). Die Anwendung
erzeugt dafür je Person und Jahr ein **Hinweisschreiben (PDF)** mit den offenen
Tagen und dem Stichtag und vermerkt, wann es erteilt wurde. Der
**Jahresabschluss** (ab dem 1. Januar, unter Abwesenheiten) friert den
Anspruch des Vorjahres ein und bucht den Rest als Übertrag; verfallen lässt
er nichts. Ein Verfall wird nach dem Stichtag je Person gebucht, und nur
dort, wo der Hinweis dokumentiert ist. Ein erneuter Jahresabschluss ersetzt den
zuvor gebuchten Übertrag per Gegenbuchung.

Neben Urlaub und Krankheit gibt es weitere Abwesenheitsarten, die wie Urlaub
beantragt und genehmigt werden; nur Urlaub belastet das Urlaubskonto:

| Art | Wirkung im Zeitkonto |
|---|---|
| Sonderurlaub (§616 BGB), Fortbildung, Dienstreise, Bildungsurlaub (z. B. AWbG NRW), Ehrenamt / Behörde | Gutschrift wie Urlaub (Sollzeit wird ausgeglichen) |
| Freizeitausgleich | keine Gutschrift, das Tagessoll wird aus dem Überstundensaldo genommen |
| unbezahlter Urlaub, Elternzeit, Mutterschutz, „Kind krank“ (§ 45 SGB V), Pflege (§2 PflegeZG) | die Sollzeit entfällt anteilig (wie an einem Feiertag); keine Gutschrift, keine Minusstunden |

Sonderurlaub, Ehrenamt / Behörde und Fortbildung können auch **stundenweise**
an einem Tag eingetragen werden (z. B. ein unaufschiebbarer Arzt- oder
Behördentermin, §616 BGB); gutgeschrieben werden dann diese Stunden, höchstens
bis zum Tagessoll.

Überschneiden sich zwei Abwesenheiten, entscheidet Elternzeit/Mutterschutz/
unbezahlter Urlaub vor Krankheit und Krankheit vor allen übrigen Arten.
„Kind krank“-Tage werden je Kalenderjahr gezählt und angezeigt; eine gesetzliche
Höchstzahl wird nicht erzwungen.

### 6.1 Bewertung im Zeitkonto

Ein **Feiertag senkt** die Sollzeit: An ihm ist keine Arbeit geschuldet.
Genehmigter Urlaub und erfasste Krankheit (und die übrigen bezahlten Arten, siehe
Tabelle oben) werden dagegen **gutgeschrieben**: Die
Sollzeit des Tages bleibt bestehen und wird bis zu ihrer Höhe als Abwesenheitszeit
ausgeglichen (Entgeltfortzahlung, §11 BUrlG / §3 EFZG). Damit weist der Monat
weiterhin die vertragliche Sollzeit aus, die Gutschrift erscheint als eigene Größe
in Zeitnachweis und Export, und es gilt durchgängig

> **Saldo = Ist + Abwesenheit − Soll**

Ein halber Urlaubstag schreibt das halbe Tagessoll gut, also genau den Anteil, der
auch dem Urlaubskonto belastet wurde. Wurde an einem Abwesenheitstag gearbeitet,
wird nur die Differenz bis zum Soll ergänzt; darüber hinausgehende Arbeitszeit
bleibt Mehrarbeit. Nur **genehmigte** Abwesenheiten werden gutgeschrieben; ein
beantragter, noch nicht genehmigter Urlaub wirkt sich nicht aus.

### 6.2 Nachträgliche Korrektur durch die Administration

Eine Abwesenheit ist, anders als ein Stempelzeitpunkt, keine Messung, sondern
eine **Entscheidung**. Ändern sich die zugrunde liegenden Tatsachen (ein Urlaub
wird durch eine Erkrankung verkürzt, ein Zeitraum wurde unter der falschen Art
erfasst), ist die Entscheidung selbst zu ändern. Die Administration kann daher
Zeitraum, Art (Urlaub ↔ Krankheit), halbe Tage, AU-Vermerk und Notiz einer bereits
erfassten Abwesenheit korrigieren oder den Eintrag **stornieren**.

Verfahrenssichernd gilt dabei:

- Stornierte Einträge werden **nicht gelöscht**, sondern als „storniert"
  gekennzeichnet; sie zählen nicht mehr, bleiben aber nachvollziehbar.
- Die verbrauchten Arbeitstage werden aus dem korrigierten Zeitraum **neu
  berechnet**, einschließlich aller noch wirksamen §9-Gutschriften. Diese werden
  aus den Zeiträumen abgeleitet und nicht fortgeschrieben, damit das Urlaubskonto
  unabhängig von der Reihenfolge der Korrekturen korrekt bleibt.
- Eine **Begründung ist Pflicht**. Sie wird am Eintrag vermerkt und zusammen mit
  Zeitpunkt, handelnder Person sowie Vorher-/Nachher-Stand in das unveränderbare
  Protokoll geschrieben.
- Zeiterfassungsdaten (Stempelzeiten) sind davon nicht berührt; sie bleiben
  ausschließlich über den Korrekturweg aus Abschnitt 4 änderbar.

### 6.3 Arbeitszeitkonto

Für Beschäftigte, bei denen es eingerichtet ist, führt die Anwendung ein
**Arbeitszeitkonto**: den täglichen Saldo aus 6.1, aufsummiert ab dem 1. des
gewählten Startmonats, zuzüglich **Buchungen**. Der Stand wird bei jedem Abruf
aus den gespeicherten Zeiten berechnet und nicht fortgeschrieben; eine
Korrektur an einem alten Tag wirkt sich deshalb sofort aus.

- **Buchungsarten:** Anfangssaldo (z. B. Übertrag aus einem früheren Verfahren),
  Auszahlung und Verfall / Kappung (mindern das Konto stets), Korrektur (mit
  Vorzeichen). Jede Buchung trägt Datum, Stunden, eine **Pflichtbegründung**
  und die buchende Person und wird protokolliert.
- **Freizeitausgleich** wird nicht gebucht, sondern als Abwesenheit
  „Freizeitausgleich“ erfasst: Der Tag schreibt nichts gut, seine Sollzeit
  mindert das Konto von selbst.
- **Unveränderbarkeit:** Buchungen werden weder geändert noch gelöscht. Eine
  falsche Buchung wird **storniert**, durch eine Gegenbuchung mit dem Datum des
  Stornos, die auf die ursprüngliche verweist. Bereits ausgewertete Monate
  bleiben so unverändert.
- **Grenzen:** Unter Einstellungen lassen sich eine Ober- und eine Untergrenze
  festlegen. Ein Konto außerhalb wird markiert; gebucht wird **nichts
  automatisch**, denn ob Stunden ausgezahlt werden oder verfallen, regeln
  Arbeitsvertrag, Tarifvertrag oder Betriebsvereinbarung.
- **Monatsexport:** PDF und CSV enthalten Übertrag aus dem Vormonat, Saldo des
  Monats, die Buchungen des Monats und den Stand am Monatsende (im laufenden
  Monat: Stand heute).
- **Löschung nach Aufbewahrungsfrist** (Abschnitt 8): Bevor alte Aufzeichnungen
  gelöscht werden, wird der Kontostand am letzten gelöschten Tag als
  **Saldovortrag** zum 1. Januar des ersten aufbewahrten Jahres gebucht; das
  Konto beginnt dort neu, frühere Buchungen entfallen.

### 6.4 Kalender-Abo und lesende Schnittstelle

Genehmigte Abwesenheiten ganzer Tage können als Kalender-Abo (iCal, geheimer
Link unter „Mein Konto“) und über eine lesende Schnittstelle
(`GET /api/v1/absences`, Bearer-Token der Administration) abgerufen werden.
Inhalt je Eintrag ausschließlich Name, Zeitraum und „abwesend“ (optional
„Urlaub“, Voreinstellung aus); Art, Notiz, AU-Vermerk, Stunden und Status
werden nie ausgegeben, stundenweise Abwesenheiten fehlen. Aufeinanderfolgende
Einträge einer Person mit gleicher Bezeichnung werden zusammengefasst.

Zugriff: Token werden nur als Hash gespeichert und einmal angezeigt. Der
Umfang wird bei jedem Abruf bestimmt: das Konto muss aktiv sein;
Administrator:innen (mit eingerichteter Zwei-Faktor-Anmeldung) erhalten das
Team, Beschäftigte nur ihre eigenen Abwesenheiten, bei eingeschalteter
Einstellung das Team. API-Token gelten nur, solange ihr Inhaber aktive
Administration ist. Anlage, Erneuerung und Entfernen von Token sowie beide
Einstellungen werden protokolliert. Das Kalender-Abo verlässt die Anwendung
(Kalenderdienst der Abonnierenden), das ist im Verarbeitungsverzeichnis zu
berücksichtigen.

### 6.5 E-Mail-Versand

Optional, eingeschaltet durch `SMTP_URL` (oder `MAIL_GRAPH_*` für Microsoft 365),
`MAIL_FROM` und `AUTH_URL` oder durch eine
Administration unter Einstellungen → E-Mail (dann mit gültiger `AUTH_URL`; gesetzte
Umgebungsvariablen haben Vorrang). Das SMTP-Passwort bzw. das Geheimnis für Microsoft 365 (Graph) wird dabei verschlüsselt in
der Datenbank gespeichert und nie angezeigt; Änderungen werden im Protokoll vermerkt
(`settings.mail`, ohne Passwort und Geheimnis; `settings.mail.test` für Testmails) und den anderen
Administrator:innen per Mail mitgeteilt. Versendet werden:
Einladung neuer Konten und Link zum Zurücksetzen des Passworts (einmal
verwendbar, 7 Tage bzw. 60 Minuten gültig, nur als Hash gespeichert),
Mitteilung über die Entscheidung zu Urlaubs- und Korrekturanträgen (mit
Anmerkung der Verwaltung) und das Hinweisschreiben zum Resturlaub als PDF.
Abwesenheiten wegen Krankheit lösen keine Mail aus. Der Versand erfolgt erst
nach dem Speichern der Änderung; ein Fehler des Mailservers wird nur protokolliert
und blockiert nichts. Einladung, Zurücksetzen und Setzen des Passworts über den
Link werden im Protokoll vermerkt (`user.invite.sent`, `user.invite.accepted`,
`user.password.reset.request`, `user.password.reset.self`). Der E-Mail-Dienstleister (SMTP-Anbieter oder Microsoft 365)
ist im Verarbeitungsverzeichnis als Auftragsverarbeiter zu führen.

## 7. Export zur Lohnabrechnung

Pro Mitarbeiter:in und Monat stehen ein **PDF** (zahlungsbereiter Nachweis) und
eine **CSV** (deutsches Format: Semikolon, Dezimalkomma, UTF-8) zur Verfügung,
zusätzlich eine **Rohdaten-CSV** der einzelnen Erfassungen (auch
Zoll-/MiLoG-tauglich, in deutscher Sprache). Die Variante „mit Versionen“
enthält auch alle durch Korrekturen ersetzten oder aus der Wertung genommenen
Fassungen (Status „ersetzt“). Die Exporte werden über
zugriffsgeschützte Endpunkte ausschließlich von Administrator:innen erzeugt.

## 8. Aufbewahrung, Datenschutz, Sicherung

Aufbewahrung gemäß gesetzlicher Fristen (siehe Datenschutzerklärung /
Verarbeitungsverzeichnis). Die Frist (Einstellungen, mindestens 2 Jahre) läuft
ab dem Ende des Kalenderjahres. Unter Verwaltung → Aufbewahrung zeigt die
Anwendung, wie viele Datensätze vor dem Stichtag liegen, und löscht sie nach
Bestätigung (Eingabe „LÖSCHEN“) in einem Vorgang: Zeiteinträge samt
Stempelereignissen, Korrekturanträge, Abwesenheiten, Urlaubskonten der Jahre vor
dem Stichtag (Jahresabschlüsse, Buchungen, Hinweisschreiben) und
Protokolleinträge. Deaktivierte Konten mit Austrittsdatum vor dem Stichtag
werden anonymisiert. Lohnrelevante Unterlagen haben eigene, längere Fristen
(Lohnkonto 6 Jahre, §41 EStG; Buchungsbelege 8 Jahre, §147 AO seit 2025),
maßgeblich sind die Exporte in der Lohnbuchhaltung. Unabhängig davon wird der Gerätetyp von Stempelungen nach
einer eigenen, kürzeren Frist entfernt (Einstellungen → Stempeln,
Voreinstellung 3 Monate); Zeitpunkt und Erfassungsweg bleiben. Arbeitszeitmodelle, Feiertage und die datierten Fassungen der Einstellungen bleiben. Der Vorgang wird
mit Stichtag und Anzahl je Art protokolliert, ohne Inhalte. In älteren
Sicherungen bleiben gelöschte Daten bis zu deren Rotation erhalten. Datensparsamkeit (keine Biometrie, kein Standort,
keine Gerätekennung), HTTPS, argon2id-Hashing, Loginsperre, Sicherheits-Header.

Konten mit Verwaltungsrechten brauchen eine Zwei-Faktor-Anmeldung (Code aus
einer Authenticator-App, TOTP nach RFC 6238); bis sie eingerichtet ist, wirkt
das Konto wie ein Mitarbeitendenkonto und sieht keine Daten anderer. Jeder Code
gilt einmal; nach fünf falschen Codes ist die Anmeldung 15 Minuten gesperrt.
Für verlorene Handys gibt es zehn einmalige Wiederherstellungscodes. Sind auch
diese weg, setzt ein anderes Administrationskonto die Zwei-Faktor-Anmeldung
zurück, für das letzte Administrationskonto das Skript
`prisma/reset-two-factor.ts` (Zugriff auf den Server nötig). Einrichten,
Abschalten, Zurücksetzen und die Anmeldung mit einem Wiederherstellungscode
werden protokolliert.

Jede Stempelung wird zusätzlich als Stempelereignis mit Zeitpunkt und
Erfassungsweg (z. B. Browser) gespeichert. Ist in den Einstellungen „Gerätetyp
beim Stempeln erfassen“ aktiviert (Voreinstellung: aus), kommt der grob
erkannte Gerätetyp hinzu (z. B. „iPhone · Safari“). Er dient der
Plausibilitätsprüfung und ist nur in der Administrationsansicht „Alle Zeiten“
sichtbar, nicht in den Exporten zur Lohnabrechnung. Vor der Aktivierung ist
der Betriebsrat zu beteiligen (§ 87 Abs. 1 Nr. 6 BetrVG).

Endet ein Arbeitstag mit einem Ausstempeln über den Webzugang und liegt der Tag
mehr als die eingestellten Minuten (Voreinstellung 60, 0 = aus) über dem Soll,
erscheint er unter „Korrekturen“ zur Prüfung. Der Hinweis wird bei jedem Aufruf
aus den gespeicherten Zeiten berechnet; gespeichert wird nur die Bestätigung
„geprüft“ (wer, wann) samt Protokolleintrag. Die Zeiten selbst bleiben
unverändert, und die betroffene Person sieht den Status in ihren Zeiten. Auch
hierfür gilt § 87 Abs. 1 Nr. 6 BetrVG. Sicherung
über die verwaltete Datenbank zzgl. regelmäßiger `pg_dump`-Kopien (siehe README).

## 9. Änderungen an dieser Dokumentation

Diese Verfahrensdokumentation ist bei wesentlichen Änderungen des Systems
(Erfassung, Korrekturwege, Exporte, Aufbewahrung) fortzuschreiben.

---
*Stand: [Datum]. Verantwortlich: [Name/Funktion].*
