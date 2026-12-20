# LAN-Multiplayer

Stand 20.12.2026, Branch `multiplayer`.

## Spielen

1. Auf Mac und iPad im Heimnetz `http://192.168.2.166:5300` öffnen (oder `http://nas.local:5300`).
2. Im Hauptmenü **LAN Multiplayer** wählen. Jedes Gerät bekommt einen Platz in der Lobby.
3. Teams, Volk und Farbe am eigenen Platz einstellen, mit **+ Add AI player** KI-Gegner dazunehmen. Karte, Regeln und Spieltempo darf jeder ändern.
4. **Start Game** startet für alle.

Im Spiel gilt: Pause (Knopf oder Taste P) hält das Spiel für alle an. Im Pausenmenü gibt es Chat, Aufgeben, **Back to Lobby** (beendet die Partie für alle) und **Leave**. Speichern und Cheats gibt es im Netzwerkspiel nicht.

Verliert ein Gerät die Verbindung (iPad gesperrt, WLAN weg), pausiert das Spiel mit „Waiting for …“. Das Gerät kommt über **LAN Multiplayer** wieder auf seinen Platz. Hat das Gerät seinen Speicher verloren (anderer Browser, privates Fenster), bietet die Lobby **Play as …** für den freien Platz an.

## Aufbau

- Der Server (`server/server.ts`) rechnet die Partie, die Browser zeigen nur an und schicken Befehle. Grund: Safari und Chrome rechnen Gleitkomma-Mathematik nicht garantiert gleich, deshalb kein Lockstep.
- Pro Tick (10× pro Sekunde mal Spieltempo) gehen nur geänderte Felder raus, etwa 5 KB pro Tick.
- Der Server prüft jeden Befehl: Spieler kommt aus der Verbindung, Argumente werden auf Typ und Kartenbereich geprüft, fremde Einheiten und Gebäude werden ignoriert.

## Betrieb auf dem NAS

| | |
|---|---|
| Ordner | `/volume2/docker/kingdoms-lan` |
| Container / Image | `kingdoms-lan` / `age-of-ai-kingdoms-lan:latest` |
| Port | 5300 |
| Health | `http://192.168.2.166:5300/healthz` liefert `ok` |

Aktualisieren vom Mac aus (Repo-Ordner, gewünschter Stand ausgecheckt):

```bash
git archive --format=tar.gz -o /tmp/kingdoms.tgz HEAD
ssh joe@nas.local -p 22 -i ~/.ssh/id_rsa 'cat > /volume2/docker/kingdoms-lan/src.tgz' < /tmp/kingdoms.tgz
ssh joe@nas.local -p 22 -i ~/.ssh/id_rsa 'cd /volume2/docker/kingdoms-lan && tar -xzf src.tgz && rm src.tgz && docker compose up -d --build'
```

Lokal ohne Docker: `npm run build && npm run host` (Port 5300).

## Tests

- `npm run check:mp`: Server mit zwei WebSocket-Clients ohne Browser (Lobby, Teams, Befehle, Fremdbefehle, Zustandsgleichheit, Pause, Wiedereinstieg, kaputte Nachrichten).
- `scripts/mp-browsercheck.mjs`: Mac (Chromium) und iPad (WebKit) spielen gemeinsam gegen eine KI. Braucht Playwright, das nicht im Projekt steckt. Skript in einen Ordner mit installiertem Playwright kopieren und dort mit der Adresse des Hosts aufrufen.
- `node --import tsx scripts/simtest.ts 12 arabia 42` ergibt für den Einzelspieler dieselben Werte wie vor dem Umbau.

## Bekannt

- WebKit meldet gelegentlich „Mismatch between texture format and sampler type“. Das passiert auch im Einzelspieler mit dem Originalcode.
- Die Seite läuft über `http`, deshalb gibt es im Netzwerkspiel keinen Offline-Modus (Service Worker braucht HTTPS). Für das Spielen im Heimnetz spielt das keine Rolle.
- Nicht enthalten: Spiel über das Internet, Speichern von Netzwerkpartien, Tribut, Kartenpings.
