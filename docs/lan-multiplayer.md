# LAN-Multiplayer

Beta. Für das eigene Netzwerk, über das Internet siehe [internet-multiplayer.md](internet-multiplayer.md). Stand 22.12.2026.

## Spielen

1. Auf Mac und iPad im Heimnetz `http://<host-ip>:5300` öffnen.
2. Im Hauptmenü **LAN Multiplayer** wählen. Jedes Gerät bekommt einen Platz in der Lobby.
3. Teams, Volk und Farbe am eigenen Platz einstellen, mit **+ Add AI player** KI-Gegner dazunehmen. Karte, Regeln, Spieltempo und KI-Gegner stellt nur der Lobby-Besitzer ein (der erste Spieler).
4. **Start Game** (Lobby-Besitzer) startet für alle.

Im Spiel gilt: Pause (Knopf oder Taste P) hält das Spiel für alle an, fortsetzen darf nur, wer pausiert hat, oder der Lobby-Besitzer. Chat: **Enter** oder der Knopf unten links öffnet das Eingabefeld, Enter schickt ab, Esc schließt. Nachrichten stehen unten links mit Name und Uhrzeit und verblassen nach zwei Minuten, bei offenem Chat ist der ganze Verlauf zu sehen. In der Lobby ist derselbe Chat immer offen unter dem Formular, schreiben dürfen alle, und das Gespräch geht im Spiel weiter. Im Pausenmenü gibt es Chat, Aufgeben, **Back to Lobby** (beendet die Partie für alle) und **Leave**. Der Host speichert jede Minute und beim Beenden, dazu gibt es **Save Game (on the host)** im Pausenmenü. Spielstände lädt der Besitzer in der Lobby. Cheats gibt es im Netzwerkspiel nicht.

Verliert ein Gerät die Verbindung (iPad gesperrt, WLAN weg), pausiert das Spiel mit „Waiting for …“. Das Gerät kommt über **LAN Multiplayer** wieder auf seinen Platz. Hat das Gerät seinen Speicher verloren (anderer Browser, privates Fenster), bietet die Lobby **Play as …** für den freien Platz an.

### Einzelspieler

Auch Einzelspieler-Partien speichert der Host jede Minute mit, zusätzlich zum Browser. Vergisst ein Browser seine Daten (Kinder-Browser, privates Fenster), bietet das Hauptmenü nach dem Neuladen trotzdem **Continue** an, und zwar die letzte Partie von einem Browser gleicher Art. **Load Game** listet die letzten 20 Partien aller Geräte im Netz. Die Dateien liegen unter `saves/solo/`. Über den Internet-Port gibt es das nicht.

## Aufbau

- Der Server (`server/server.ts`) rechnet die Partie, die Browser zeigen nur an und schicken Befehle. Grund: Safari und Chrome rechnen Gleitkomma-Mathematik nicht garantiert gleich, deshalb kein Lockstep.
- Pro Tick (10× pro Sekunde mal Spieltempo) gehen nur geänderte Felder raus, komprimiert und höchstens etwa 10 Updates pro Sekunde.
- Der Server prüft jeden Befehl: Spieler kommt aus der Verbindung, Argumente werden auf Typ und Kartenbereich geprüft, fremde Einheiten und Gebäude werden ignoriert.

## Betrieb auf einem NAS oder Heimserver

| | |
|---|---|
| Ordner | z. B. `/volume1/docker/kingdoms-lan` |
| Container / Image | `kingdoms-lan` / `age-of-ai-kingdoms-lan:latest` |
| Port | 5300 |
| Health | `http://<host-ip>:5300/healthz` liefert `ok` |

Aktualisieren vom Mac aus (Repo-Ordner, gewünschter Stand ausgecheckt):

```bash
git archive --format=tar.gz -o /tmp/kingdoms.tgz HEAD
ssh <user>@<host> 'cat > /volume1/docker/kingdoms-lan/src.tgz' < /tmp/kingdoms.tgz
ssh <user>@<host> 'cd /volume1/docker/kingdoms-lan && tar -xzf src.tgz && rm src.tgz && docker compose up -d --build'
```

Tablets und Handys testen: `npm run build && npm run check:devices` prüft auf nachgebildeten iPads, Android-Tablets und Handys (hoch und quer), ob der Chat mit eingeblendeter Bildschirmtastatur bedienbar ist. `npm run check:lobby` spielt den Lobby-Chat mit zwei Browsern durch. `npm run check:android` prüft die Bedienung in echtem Chrome mit echter Bildschirmtastatur auf einem Android-Emulator oder angeschlossenen Gerät. `npm run check:autosave` prüft das Speichern im Einzelspieler. Alles läuft bei jedem Pull Request automatisch.

Lokal ohne Docker: `npm run build && npm run host` (Port 5300).

## Tests

- `npm run check:mp`: Server mit zwei WebSocket-Clients ohne Browser (Lobby, Teams, Befehle, Fremdbefehle, Zustandsgleichheit, Pause, Wiedereinstieg, kaputte Nachrichten).
- `scripts/mp-browsercheck.mjs`: Mac (Chromium) und iPad (WebKit) spielen gemeinsam gegen eine KI. Braucht Playwright, das nicht im Projekt steckt. Skript in einen Ordner mit installiertem Playwright kopieren und dort mit der Adresse des Hosts aufrufen.
- `node --import tsx scripts/simtest.ts 12 arabia 42` ergibt für den Einzelspieler dieselben Werte wie vor dem Umbau.

## Bekannt

- WebKit meldet gelegentlich „Mismatch between texture format and sampler type“. Das passiert auch im Einzelspieler mit dem Originalcode.
- Die Seite läuft über `http`, deshalb gibt es im Netzwerkspiel keinen Offline-Modus (Service Worker braucht HTTPS). Für das Spielen im Heimnetz spielt das keine Rolle.
- Über das Internet spielen: [internet-multiplayer.md](internet-multiplayer.md).
- Nicht enthalten: Tribut, Kartenpings.
