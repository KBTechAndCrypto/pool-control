# >_ Pool Control
### Switch pools with one click

**A small Stratum proxy for home miners.** Every miner gets its own port on your server. Which pool is behind it, you choose in the browser. The miner reconnects by itself, without a restart and without opening its settings again.

German and English, four colour themes, no external libraries, no account, no cloud.

![Overview](docs/images/live.png)

> 🇩🇪 Deutsche Kurzbeschreibung weiter unten, ausführliche Anleitung in [`docs/Anleitung_DE.md`](docs/Anleitung_DE.md).

## Features

- **Switch pools from a dropdown**, for each miner separately.
- **Backup pool** per miner: takes over when the main pool fails, and goes back once the main pool is stable again.
- **Schedule** per miner: by time of day and weekday, or in rotation (e.g. 6 hours pool A, 18 hours pool B).
- **Wallets are stored once per pool.** The proxy inserts the right login when you switch.
- **Test button** checks a pool before you use it.
- **Search** finds AxeOS miners in your home network. It only reads.
- **SHA-256 and Scrypt** pools, with TLS if the pool offers it.
- **Optional password**: the page stays viewable, changes need a login. Wallets are shortened without login.
- **No fee**: nothing is taken from your hashrate, your shares go only to the pools you enter.
- **Works with [Miner Control](https://github.com/KBTechAndCrypto/miner-control)** (optional), which then shows the real pool behind each miner.

## Screenshots

**Switch the pool**

![Switch the pool](docs/images/switch.png)

| Schedule: in rotation | Schedule: by time of day |
|---|---|
| ![Rotation](docs/images/schedule-rotation.png) | ![Time of day](docs/images/schedule-time.png) |

| Settings | Phone (demo data) |
|---|---|
| ![Settings](docs/images/settings.png) | ![Phone](docs/images/mobile.png) |

**Changes need a login, if you set a password**

![Login](docs/images/login.png)

**Colour themes** (demo data)

![Themes](docs/images/themes.png)

## How it works

```
Miner  -->  Pool Control (port 3341)  -->  the pool you chose
                                      -->  backup pool, if it fails
```

You set the miner to your server **once**. After that you only use Pool Control.

## Quick start

Download the newest release ZIP (or *Code → Download ZIP*) and unpack it. Use a computer that is always on.

| Running on | How |
|---|---|
| **Docker** (Linux) | `cd docker && docker compose up -d` |
| **CasaOS / Portainer** | copy the `app` folder to `/DATA/AppData/poolcontrol/app`, paste `casaos/docker-compose.yml` into a new stack |
| **Linux** without Docker | `bash linux/start.sh`, or as a service: `sudo bash linux/install.sh` |
| **Windows** | install Node.js 18+, double-click `windows\start.bat` |
| **Umbrel** | no package yet, see below |

Then:

1. Open `http://<server-ip>:18091`
2. **+ Pool**: address, port and wallet, **Test**, **Save**
3. **+ Miner**: name and port, e.g. `3341`
4. In the miner, set the Stratum host to your server's IP and the port to `3341`
5. Keep a **real pool as fallback in the miner itself**, with your own wallet, in case the server is off

Full guide: [`docs/Guide_EN.md`](docs/Guide_EN.md) · [`docs/Anleitung_DE.md`](docs/Anleitung_DE.md)

## Umbrel

I don't have an Umbrel, so there is no package and nothing is tested there. If you run one and would like to test, please open an issue.

## Security

- Use it only in your home network or inside a VPN. **Never** forward port 18091 or the miner ports in your router.
- Connections from outside private networks are refused.
- Without a password, anyone in your home network can change the pools. Set one under **⚙ Settings**.
- The page uses plain HTTP, so use a password only for Pool Control.
- `data/config.json` holds your wallets and pool passwords. Do not share it.

## Tested and not tested

- **On real hardware:** CasaOS / Portainer with a Bitaxe and a LuckyAxe B401, including switching pools by hand and by schedule.
- **Tested only with simulated miners and pools:** the takeover by the backup pool.
- **Start tested:** Docker Compose, `linux/start.sh`, Node.js 18 and 22.
- **Not tested:** the systemd service on a real system, Windows, macOS.
- Stratum V2 is not supported.

Feedback is welcome.

---

## 🇩🇪 Kurz auf Deutsch

**Pool Control** ist ein kleiner Stratum-Proxy für Miner zu Hause. Jeder Miner bekommt einen festen Port auf deinem Server, den Pool dahinter wählst du im Browser. Der Miner verbindet sich selbst neu, ohne Neustart. Dazu gibt es Ersatzpool, Zeitplan (nach Uhrzeit oder im Turnus), Suche im Heimnetz und ein optionales Passwort. Es läuft mit Docker, CasaOS/Portainer, Linux und Windows.

- Anleitung: [`docs/Anleitung_DE.md`](docs/Anleitung_DE.md)
- Trag im Miner selbst immer einen echten Pool als Fallback ein, falls der Server aus ist.
- Nur im Heimnetz oder per VPN nutzen, nie Ports im Router freigeben.

## Support

Pool Control is free and stays free. If it is useful to you and you want to say thanks, a small tip is welcome – no obligation:

| BTC | BCH |
|:---:|:---:|
| <img src="docs/images/donate-btc.png" width="160" alt="BTC donation QR code"> | <img src="docs/images/donate-bch.png" width="160" alt="BCH donation QR code"> |
| `bc1q34jw68wwt20qkn09swl23wa6amhma6jekuxk48` | `bitcoincash:qz9x4xc0089v2g9f2l78n2kgftumdjqtmyeuyms2wm` |

⭐ A star on GitHub or feedback in the Issues helps too!

## License

Copyright (C) 2026 Pool Control contributors

This program is free software: you can redistribute it and/or modify it under the terms of the **GNU General Public License** as published by the Free Software Foundation, either **version 3** of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but **without any warranty**. See [`LICENSE`](LICENSE).

Not affiliated with Bitaxe, AxeOS or any mining pool.
