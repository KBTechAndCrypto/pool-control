# Pool Control – Anleitung

Kleiner Stratum-V1-Proxy: Jeder Miner bekommt einen festen Port auf dem Server, den Pool dahinter wählst du in der Oberfläche.

## 1. Installieren

ZIP der neuesten Version von GitHub laden und entpacken. Pool Control braucht einen Rechner, der **immer läuft**: Steht er, mint der Miner nur noch über seinen eigenen Fallback-Pool.

### Docker (Linux)

```
cd docker
docker compose up -d
```

Port der Oberfläche ändern: `env.example` nach `.env` kopieren und anpassen.

### CasaOS / Portainer

1. Den Ordner `app` mit dem CasaOS-Dateimanager nach `/DATA/AppData/poolcontrol/app` kopieren. Es müssen **alle** Dateien drin sein.
2. In Portainer: **Stacks → + Add stack**, Name `poolcontrol`, **Web editor**, Inhalt von `casaos/docker-compose.yml` einfügen, **Deploy the stack**.

### Linux ohne Docker

Node.js 18 oder neuer wird gebraucht. Als Dienst, der nach jedem Neustart läuft:

```
sudo bash linux/install.sh
```

Einstellungen stehen in `/etc/poolcontrol.env`, Daten in `/var/lib/poolcontrol`. Nur ausprobieren: `bash linux/start.sh` (Ende mit Strg+C).

### Windows

Node.js (LTS) von https://nodejs.org installieren, dann `windows\start.bat` doppelklicken und das Fenster offen lassen. Fragt die Firewall, für **private Netzwerke** erlauben. Automatisch starten: `windows\autostart-on.bat`. Der PC darf nicht in den Ruhezustand gehen.

### Umbrel

Dafür gibt es noch kein Paket.

## 2. Einrichten

1. `http://<Server-IP>:18091` öffnen
2. **+ Pool**: Adresse, Port und Wallet eintragen, **Testen**, **Speichern**
3. **+ Miner**: Name `Bitaxe`, Port `3341`, **Speichern**
4. Beim Miner Pool und Ersatzpool wählen

**Suchen** findet Miner im Heimnetz (AxeOS). **Anlegen** füllt Name und IP aus, **IP übernehmen** trägt sie bei vorhandenen Minern nach. Die Suche liest nur, am Miner ändert sie nichts.

**IP LAN / IP WLAN** sind optional und dienen nur der Anzeige und der Zuordnung in Miner Control. Zugeordnet wird das Mining über den Port, es läuft also über beide Adressen. Ob eine IP zu LAN oder WLAN gehört, ist geschätzt: bitte kurz prüfen.

## 3. Miner umstellen (einmalig)

In AxeOS die bisherigen Pool-Daten notieren, dann:

| Feld | Wert |
|---|---|
| Stratum Host | die IP deines Servers |
| Stratum Port | `3341` |
| Stratum User | `bitaxe` oder ein anderer Name (keine Wallet, der Proxy setzt die des gewählten Pools ein) |
| Fallback | ein echter Pool direkt, nicht über den Server, mit deiner echten Wallet |

Falls AxeOS trotzdem „You don't have a share in the mining reward“ meldet: in den Pool-Einstellungen **Share Warning** für diesen Pool ausschalten.

Speichern und einmal neu starten. Ab jetzt wechselst du nur noch per Dropdown.

## 4. Zeitplan (optional)

Karte aufklappen, **Zeitplan**:

- **Nach Uhrzeit:** z. B. 22:00 bis 06:00 ein anderer Pool, auch nur an bestimmten Wochentagen. Außerhalb läuft der normale Pool.
- **Im Turnus:** z. B. 6 Stunden Pool A, 18 Stunden Pool B, dann von vorn. Ein Neustart ändert daran nichts.

Wählst du den Pool von Hand, gilt das bis zum nächsten Zeitwechsel. Fällt der geplante Pool aus, springt der Ersatzpool ein. Ist der Ersatzpool gerade selbst der geplante, übernimmt der normale Pool.

## 5. Passwort (optional)

**⚙ Einstellungen → Passwort**. Ohne Anmeldung bleibt die Seite lesbar, auch für Miner Control. Wallets erscheinen dann nur gekürzt, Pool-Passwörter gar nicht, und Änderungen fragen nach dem Passwort.

Oben gibt es einen Knopf zum Abmelden. Automatisch abgemeldet wirst du nach 15 Minuten, 1 Stunde (Standard), 1 Tag oder 30 Tagen ohne Klick oder Eingabe. Eine nur offene Seite zählt nicht als Aktivität.

Vergessen? `data/auth.json` löschen und Pool Control neu starten. `UI_PASSWORD` in den Einstellungen des Stacks oder Dienstes hat Vorrang und lässt sich dann nicht in der Oberfläche ändern. Die Verbindung im Heimnetz ist nicht verschlüsselt, nimm deshalb ein eigenes Passwort nur für Pool Control.

## 6. Gut zu wissen

- **Sprache und Farben:** oben auf **DE / EN** und **⚙ Einstellungen**. Beides gilt nur für das jeweilige Gerät.
- **Poolwechsel:** Der Proxy trennt kurz die Verbindung, der Miner verbindet sich selbst neu. Kein Neustart.
- **Ausfall:** Erst springt der Ersatzpool ein. Nach drei erfolgreichen Prüfungen im Minutentakt geht es zurück zum Hauptpool. Sind beide weg, trennt der Proxy, damit der Fallback im Miner greifen kann.
- **Wallet:** Gemint wird immer auf die Wallet, die beim Pool eingetragen ist. Der Test hilft, aber manche Pools nehmen jede Eingabe an. Deshalb beim Pool nachsehen.
- **Sicherheit:** Port 18091 und die Miner-Ports nie im Router freigeben.
- **Hashrate:** Die Anzeige wird aus Shares geschätzt und schwankt. Bei Scrypt-Pools muss beim Pool der Algorithmus **Scrypt** gewählt sein, sonst stimmt sie nicht.
- **Logs:** `docker logs poolcontrol`, in Portainer unter Containers, als Dienst mit `journalctl -u poolcontrol`
- **Update:** den kompletten Ordner `app` ersetzen und neu starten (als Dienst: `linux/install.sh` noch einmal ausführen). Deine Daten liegen in `data/config.json`, als Dienst in `/var/lib/poolcontrol`. Die Datei enthält deine Wallets und Pool-Passwörter, gib sie nicht weiter.
