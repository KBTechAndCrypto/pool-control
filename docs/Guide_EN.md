# Pool Control – Guide

Small Stratum V1 proxy: every miner gets a fixed port on the server, and you choose the pool behind it in the web UI.

## 1. Install

Download the ZIP of the newest release from GitHub and unpack it. Pool Control needs a computer that is **always on**: when it is off, the miner can only use its own fallback pool.

### Docker (Linux)

```
cd docker
docker compose up -d
```

To change the port of the web page, copy `env.example` to `.env` and edit it.

### CasaOS / Portainer

1. Copy the `app` folder to `/DATA/AppData/poolcontrol/app` with the CasaOS file manager. **All** files must be in it.
2. In Portainer: **Stacks → + Add stack**, name `poolcontrol`, **Web editor**, paste `casaos/docker-compose.yml`, **Deploy the stack**.

### Linux without Docker

Needs Node.js 18 or newer. As a service that also starts after a reboot:

```
sudo bash linux/install.sh
```

Settings are in `/etc/poolcontrol.env`, data in `/var/lib/poolcontrol`. Just trying it: `bash linux/start.sh` (stop with Ctrl+C).

### Windows

Install Node.js (LTS) from https://nodejs.org, then double-click `windows\start.bat` and keep the window open. If the firewall asks, allow **private networks**. Automatic start: `windows\autostart-on.bat`. The PC must not go to sleep.

### Umbrel

There is no package yet.

## 2. Set up

1. Open `http://<server-IP>:18091`
2. **+ Pool**: enter address, port and wallet, **Test**, **Save**
3. **+ Miner**: name and port (e.g. `3341`), save
4. Choose pool and backup pool for the miner

**Search** finds miners in the home network (AxeOS). **Add** creates one with name and IP filled in, **Use IP** adds the IP to existing entries. The search only reads and changes nothing on the miner.

**IP LAN / IP Wi-Fi** are optional, only for display and for matching in Miner Control. Mining is matched by port, so it works over both addresses. Which IP is LAN or Wi-Fi is a guess, please check it.

## 3. Point the miner to the proxy (once)

Note the old pool settings first. Then set host to the server IP, port to `3341`, user to `bitaxe` (no wallet, the proxy inserts the one of the selected pool). Set the fallback to a real pool directly, not through the server, with your real wallet. If AxeOS still reports "You don't have a share in the mining reward", turn off **Share Warning** for this pool in the pool settings. Save and restart once.

## 4. Schedule (optional)

Open a card, **Schedule**:

- **By time of day:** e.g. another pool from 22:00 to 06:00, also on certain weekdays only. Outside, the normal pool runs.
- **In rotation:** e.g. 6 hours pool A, 18 hours pool B, then again. A restart does not change it.

A pool chosen by hand holds until the next scheduled change. If the scheduled pool fails, the backup pool takes over. If the backup pool is the scheduled one, the normal pool takes over.

## 5. Password (optional)

**⚙ Settings → Password**. Without login the page can still be viewed, also by Miner Control. Wallets are then shortened, pool passwords are hidden, and changes ask for the password.

There is a logout button at the top. You are logged out automatically after 15 minutes, 1 hour (default), 1 day or 30 days without a click or key press. A page that is only open does not count as activity.

Forgotten? Delete `data/auth.json` and restart Pool Control. `UI_PASSWORD` in the stack or service settings wins and then cannot be changed in the web page. The connection in the home network is not encrypted, so use a password only for Pool Control.

## 6. Good to know

- **Language and colours:** **DE / EN** and **⚙ Settings** at the top. Both apply to the current device only.
- **Switching:** the proxy briefly drops the connection and the miner reconnects by itself. No restart.
- **Outage:** the backup pool takes over. After three successful checks, one per minute, it returns to the main pool. If both are down, the proxy disconnects so the miner's own fallback can take over.
- **Wallet:** mining always goes to the wallet stored with the pool. Some pools accept any login, so check on the pool's website.
- **Security:** never forward port 18091 or the miner ports in your router.
- **Hashrate:** estimated from shares, so it fluctuates. For scrypt pools set the pool's algorithm to **Scrypt**, otherwise it is wrong.
- **Logs:** `docker logs poolcontrol`, in Portainer under Containers, as a service with `journalctl -u poolcontrol`
- **Update:** replace the whole `app` folder and restart (as a service: run `linux/install.sh` again). Your data is in `data/config.json`, as a service in `/var/lib/poolcontrol`. The file holds your wallets and pool passwords, so do not share it.
