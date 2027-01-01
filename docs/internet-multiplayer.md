# Multiplayer über das Internet

Beta. Stand 22.12.2026. Der LAN-Betrieb ([lan-multiplayer.md](lan-multiplayer.md)) bleibt unverändert, der Internet-Port ist ohne Einstellung aus.

## Spielen

1. Der Lobby-Besitzer klickt in der Lobby auf **Create invite code** und schickt Freunden den Link (**Copy link**) oder den Code.
2. Freunde öffnen den Link, geben ihren Namen ein und klicken auf **Join**.
3. Der Code gilt 2 Stunden. **New code** macht den alten sofort ungültig, **Turn off** schaltet ihn ab. Wer schon sitzt, bleibt drin und kommt nach einem Verbindungsabbruch ohne Code zurück.
4. Mit ✕ entfernt der Besitzer einen Gast, im laufenden Spiel über das Pausenmenü. Dessen Volk gibt auf, die Partie läuft weiter, der Code wechselt.

Pro Server läuft eine Partie, wie im LAN.

### Feste Links

Für Freunde, die immer wieder mitspielen: `GUEST_CODE` ist ein Einladungscode, der nicht abläuft und sich nicht ändert. Mit Namen im Link geht es ohne Zwischenschritt in die Lobby:

- Gast: `https://play.example.org/#join=<GUEST_CODE>&name=Ben`
- Besitzer: `https://play.example.org/#join=<HOST_KEY>&name=Anna`

Der Gast wird nie Besitzer, auch wenn er zuerst da ist. Hat ein Browser seine Gerätekennung vergessen, bekommt der Spieler unter demselben Namen seinen freien Platz zurück. Ein entfernter Gast kommt mit dem festen Link wieder herein, aussperren geht nur mit einem neuen `GUEST_CODE`. Codes gehören in `.env`, nicht ins Repo.

## Zwei Ports

| Port | Für | Zugang |
|---|---|---|
| `PORT` (5300) | eigenes Netz | offen, **nie ins Internet freigeben** |
| `INTERNET_PORT` (z. B. 5301) | Internet, hinter HTTPS | Einladungscode oder Host-Schlüssel |

Beide führen in dieselbe Lobby. Ein Besitzer im LAN kann also Freunde von außen einladen.

| Variable | Bedeutung |
|---|---|
| `LAN_BIND` | Adresse, auf der der offene LAN-Port hört. `127.0.0.1` auf einem reinen Internet-Server, dann erreichen ihn auch andere Container nicht |
| `INTERNET_PORT` | schaltet den Internet-Port ein |
| `PUBLIC_URL` | öffentliche Adresse, `https://…`. Steht im Einladungslink, Verbindungen von anderen Webseiten werden abgelehnt |
| `HOST_KEY` | Schlüssel des Besitzers, wenn er selbst von außen kommt. Im Feld „Invite code“ eingeben. Mindestens 16 Zeichen |
| `GUEST_CODE` | fester Einladungscode für Gäste, siehe „Feste Links“. Mindestens 16 Zeichen, nicht der Host-Schlüssel. Ohne Angabe aus |
| `TRUST_PROXY=1` | Adresse des Besuchers aus `X-Forwarded-For` nehmen. Nur setzen, wenn der Port ausschließlich über den eigenen Proxy erreichbar ist, sonst lässt sich die Sperre umgehen |

## Auf einem Server mit Domain

Voraussetzung: Docker, eine Domain, die auf den Server zeigt, Ports 80 und 443 offen.

```bash
echo "DOMAIN=play.example.org" > .env
echo "HOST_KEY=$(openssl rand -hex 24)" >> .env
chmod 600 .env
docker compose -f docker-compose.internet.yml up -d --build
```

Caddy holt das Zertifikat selbst. Danach `https://play.example.org` öffnen, **Internet Multiplayer** wählen, Host-Schlüssel eingeben, Code erzeugen.

Läuft schon ein Reverse Proxy: nur den Dienst `kingdoms` nehmen, Port als `127.0.0.1:5301:5301` veröffentlichen und den Proxy darauf zeigen lassen (WebSocket-Upgrade für `/mp` erlauben, `X-Forwarded-For` setzen).

**Ohne HTTPS nicht betreiben.** Codes, Host-Schlüssel und Gerätekennungen gingen sonst lesbar durchs Netz.

## Was geschützt ist

- Code: 12 Zeichen aus dem Zufallsgenerator des Systems (60 Bit), steht im Link hinter `#` und landet damit nicht in Server-Logs.
- 10 falsche Codes je Adresse, dann 10 Minuten Sperre (IPv6 je /64). Gilt auch für den Host-Schlüssel.
- Ohne Code gibt der Server nur die Spielseite und die Protokollversion heraus, nichts über Lobby, Spieler oder Partie.
- Gäste werden nie Besitzer. Regeln, KI, Start, Laden, Speichern, Beenden für alle und Einladungen bleiben beim Besitzer. Gespeicherte Partien sehen sie nicht. Ihren eigenen Platz (Name, Volk, Team, Farbe) stellen sie selbst ein, Pause geht wie im LAN.
- Höchstens 60 Verbindungen, 12 je Adresse. Wer sich nicht in 10 Sekunden ausweist oder den Server mit Nachrichten flutet, fliegt raus.

## Grenzen

- Der Code ist der Schlüssel: Wer den Link weitergibt, lässt andere herein.
- Jeder Mitspieler bekommt den ganzen Spielstand, der Nebel wird erst im Browser gezeichnet. Mit einem veränderten Browser könnte jemand die ganze Karte sehen.
- Fällt ein Mitspieler aus, wartet die Partie auf ihn, bis er zurück ist oder der Besitzer ihn entfernt.
- Gegen große Überlastungsangriffe (DDoS) schützt der Server nicht.

## Test

`npm run check:mp` enthält `scripts/invitetest.ts` (Codes, Sperren, Rechte, Entfernen, Ablauf).
