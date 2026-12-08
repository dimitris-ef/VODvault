<p align="center">
  <img src="assets/icon.png" alt="VOD Vault logo" width="128" height="128" />
</p>

<h1 align="center">VOD Vault</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue" alt="License: PolyForm Noncommercial 1.0.0" /></a>
</p>

A desktop app for **Windows and Linux** for downloading, auto-scanning and managing Twitch VODs.

VOD Vault is **source-available**: free for personal and noncommercial use. Commercial use needs permission (see [License & commercial use](#license--commercial-use)).

VOD Vault puts a friendly interface on top of tools you already trust: **yt-dlp** finds the VOD streams and **ffmpeg** saves them as `.mp4` files. Everything runs locally on your PC. There are no accounts, no API keys and no telemetry.

> **Screenshots:** _coming soon_
>
> <!-- Add screenshots here, e.g. ![Downloads tab](docs/screenshot-downloads.png) -->

## Features

| Tab | What you can do |
|---|---|
| **Downloads** | Paste an `.m3u8` link or a `twitch.tv/videos/…` link. **✂ Only part…** downloads just a time range. The queue shows live progress, speed, time left and estimated size, with cancel and retry. |
| **Library** | Thumbnails, length, size and date for every video. Search (bookmark notes too), filter by channel, sort, watch in the app, rename (the file on disk too), show in your file manager, delete (to the Recycle Bin / Trash). **Import folder** adds videos that are already in your download folder. |
| **Player** | Built-in player with **bookmarks**: pause on a moment, type a note, press **＋** or the **B** key. Click a bookmark to jump back to it. |
| **Channels** | Add channels and choose how often they are checked (every 15 min to every 24 h). New VODs can be downloaded automatically or just announced with a notification. Optional filters: minimum length and title keywords. **"Expires in X days"** warns you before Twitch deletes a VOD you haven't saved. |
| **Settings** | Download folder, parallel downloads, disk guard, notifications, Twitch login for sub-only VODs, force-IPv4, and tool paths. |

Also:

- **Desktop window + system tray.** Closing the window keeps VOD Vault running in the tray so scans and downloads continue (can be turned off).
- **Disk guard.** New downloads wait when free space is low and resume on their own; running downloads stop before the drive fills up.
- **Desktop notifications** for finished or failed downloads and new VODs.
- **No re-encoding.** Streams are copied as-is, so downloads are fast and lossless.

## Requirements

- **Windows 10 or 11** (64-bit), or **Linux** (64-bit x86, e.g. Ubuntu, Debian, Fedora, Arch). macOS is untested.
- **ffmpeg** and **ffprobe**, on your `PATH`
- **yt-dlp**, on your `PATH`
- **Node.js 20 or newer**, only if you run from source

**Windows**, with [winget](https://learn.microsoft.com/windows/package-manager/winget/):

```powershell
winget install Gyan.FFmpeg
winget install yt-dlp.yt-dlp
winget install OpenJS.NodeJS.LTS   # only for running from source
```

**Linux** (Ubuntu/Debian shown; use your distro's package manager elsewhere):

```bash
sudo apt install ffmpeg
pipx install yt-dlp        # or: sudo apt install yt-dlp (distro versions are often outdated)
```

Open a **new** terminal afterwards and check that they are found:

```
ffmpeg -version
yt-dlp --version
```

If a tool is installed somewhere that is not on your `PATH`, you can set its full path in **Settings → Tools**.

## Download

All downloads are on the [latest release](https://github.com/dimitris-ef/VODvault/releases/latest) page.

| System | File |
|---|---|
| Windows | `VOD-Vault-Setup-<version>.exe` (installer) |
| Ubuntu / Debian | `vod-vault_<version>_amd64.deb` |
| Any Linux | `VOD-Vault-<version>-x86_64.AppImage` (no install needed) |

### Windows

1. Download `VOD-Vault-Setup-<version>.exe`.
2. Run it and follow the setup. It installs for your user only (no admin needed) and adds Start-menu and Desktop shortcuts.
3. Install ffmpeg and yt-dlp as shown above, if you haven't yet.

**"Windows protected your PC"?** The installer is not code-signed (signing certificates cost money), so Windows SmartScreen may warn about an unknown publisher. Click **More info → Run anyway**. If you'd rather not, run from source instead (below) or build the installer yourself.

To uninstall, use **Settings → Apps → Installed apps → VOD Vault**. Your library and settings stay in `%APPDATA%\VOD Vault\data` until you delete that folder. Downloaded videos are never removed by uninstalling.

### Linux

**Ubuntu / Debian (.deb):**

```bash
sudo apt install ./vod-vault_<version>_amd64.deb
```

VOD Vault then appears in your app menu. Uninstall with `sudo apt remove vod-vault`.

**AppImage (any distro):**

```bash
chmod +x VOD-Vault-<version>-x86_64.AppImage
./VOD-Vault-<version>-x86_64.AppImage
```

If the AppImage doesn't start, install FUSE 2 (`sudo apt install libfuse2t64` on Ubuntu 24.04+, `libfuse2` on older versions). On Ubuntu 24.04+ it may also need `--no-sandbox` because of AppArmor rules; the .deb sets this up for you, so prefer it on Ubuntu.

Linux notes:

- Your library and settings are stored in `~/.config/VOD Vault/data`.
- Notifications and the Trash work out of the box in the desktop app. In browser mode they use `notify-send` and `gio trash`, and the **Browse…** button uses `zenity` if installed (otherwise type the folder path).
- Many desktops (for example GNOME without an extension) don't show tray icons, so on Linux **closing the window quits the app** by default. You can turn on "keep running in the tray" in Settings if your desktop has a tray.

## Run from source

```powershell
git clone https://github.com/dimitris-ef/VODvault.git
cd VODvault
npm install
npm start
```

- `npm install` downloads Electron (the desktop window) and electron-builder (only used to build the installer). The app itself has no runtime dependencies.
- `npm start` opens VOD Vault in its own window.
- Windows only: `npm run shortcut` creates a **VOD Vault** icon on your Desktop. You can also double-click `Start VOD Vault.bat`.

To quit completely, right-click the tray icon and choose **Quit VOD Vault**.

### Build the installers yourself

```bash
npm run dist          # Windows installer, run on Windows
npm run dist:linux    # AppImage + .deb, run on Linux (or WSL)
```

Everything is written to the `dist` folder.

### Browser mode

You don't need Electron to use VOD Vault. Run the server on its own and use it in any browser:

```powershell
npm run browser
```

This starts the server and opens **http://127.0.0.1:8787**. Close the terminal window to stop it. To use another port, set the `PORT` environment variable first:

```powershell
$env:PORT = 8790; node server.js     # Windows PowerShell
```

```bash
PORT=8790 node server.js             # Linux
```

## Settings

| Setting | Default | Notes |
|---|---|---|
| Download folder | `Videos/VOD Vault` in your home folder | Each channel gets its own sub-folder. Change it any time; existing videos stay where they are. You can also pick a one-off folder with **Save to: … Change…** in the Downloads tab. |
| Downloads at the same time | 2 | 1 to 6 |
| Don't start new downloads below | 20 GB free | New downloads wait until space frees up. |
| Stop running downloads below | 2 GB free | Running downloads are stopped so the drive doesn't fill up. |
| Notifications | On | Finished / failed downloads, and new VODs on watched channels. |
| Twitch login | Off | Only needed for subscriber-only VODs. See below. |
| Recycle Bin / Trash on delete | On | Deleting a video sends the file to the Recycle Bin (Windows) or Trash (Linux) instead of removing it for good. |
| Keep running in the tray | On (Windows), Off (Linux) | Closing the window keeps scans and downloads going in the background. Desktop app only. |
| Force IPv4 | On | Fixes very slow lookups on networks with broken IPv6 to Twitch. |
| Tools | `ffmpeg`, `ffprobe`, `yt-dlp` | Command names or full paths. |

Files are saved as `<download folder>/<channel>/<channel> - <date> - <title>.mp4`. While downloading, the file is called `….part.mp4`; it is renamed when the download finishes.

Under the hood, each download runs:

```
ffmpeg -i <m3u8> -map 0:v:0 -map 0:a? -c copy -movflags +faststart out.mp4
```

### Subscriber-only VODs

Sub-only VODs need **your own** Twitch login, through a subscription you hold. In **Settings → Twitch login**, either pick the browser you are signed in to Twitch with (Firefox works best; Chrome/Edge may need to be closed), or point to an exported `cookies.txt` file. yt-dlp reads the cookies locally; VOD Vault never sends them anywhere else.

### Auto-download notes

- When you add a channel, the VODs that are already up are only **listed**, not downloaded. Tick **"Also grab VODs already up"** to download those too.
- A VOD that still looks live or is still processing is skipped and picked up on a later scan.
- Channels are scanned one at a time to stay gentle on Twitch.

## Where your data lives

- `data/db.json`: your library, queue, channels and settings
- `data/thumbs/`: video thumbnails

Where the `data/` folder is:

- **Installed app on Windows:** `%APPDATA%\VOD Vault\data`
- **Installed app on Linux:** `~/.config/VOD Vault/data`
- **Running from source:** inside the project folder (ignored by git)

Videos are stored in your download folder, not with the app data.

## Project layout

- `electron/main.js`: desktop window and tray icon
- `server.js`: local web server and API (127.0.0.1 only)
- `src/`: downloads, channel scanner, Twitch lookups (via yt-dlp), notifications, storage
- `public/`: the web interface (plain HTML/CSS/JS, no build step)
- `assets/`: app icons

## FAQ

**Does VOD Vault need a Twitch API key or account?**
No. It uses your installed yt-dlp to look up VODs. A Twitch login is only used for subscriber-only VODs, and only via your own browser cookies.

**A download says "Subscriber-only VOD".**
Set your browser login (or a `cookies.txt` file) in Settings. You must be subscribed to that channel yourself. You can also paste the VOD's `.m3u8` link directly.

**Lookups hang for minutes on "Getting stream…".**
Keep **Force IPv4** on. Some networks have broken IPv6 routes to Twitch.

**A download fails or Twitch changed something.**
Update yt-dlp first (`yt-dlp -U`, or `winget upgrade yt-dlp.yt-dlp`). Most Twitch-side breakages are fixed there.

**Can I use it from my phone or another PC?**
No. The server only listens on `127.0.0.1` on purpose, because its API can rename and delete files. See [SECURITY.md](SECURITY.md).

**How do I move my library to a new folder?**
Change the download folder in Settings for new downloads. Videos you already have stay in place. To move them too, delete them from the library with **Only remove from library, keep the file** ticked, move the files into the new folder, then click **Import folder** in the Library tab.

## Legal and disclaimer

- VOD Vault is an independent project. It is **not affiliated with, endorsed by, or sponsored by Twitch** or Amazon. "Twitch" is a trademark of its owner and is used here only to describe what the app works with.
- VOD Vault is meant for **personal archiving of content you have the right to access**, such as your own broadcasts or VODs you are allowed to save.
- You are responsible for how you use it. Respect **Twitch's Terms of Service** and the **rights of creators**. Do not re-upload, redistribute or monetize other people's content without their permission.
- **Subscriber-only VODs** require your own logged-in subscription, passed to yt-dlp through your own browser cookies.
- VOD Vault **does not bypass paywalls, DRM or access restrictions**. If you can't watch a VOD on Twitch, VOD Vault can't download it either.
- The software is provided "as is", without warranty of any kind. See the license for details.

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License & commercial use

VOD Vault is released under the [PolyForm Noncommercial License 1.0.0](LICENSE). It is source-available, not "open source" in the OSI sense, because commercial use is not included.

- **Free** for personal, hobby, educational and non-profit use. You may use it, change it and share it for those purposes.
- **Commercial use needs written permission from the author.** That includes use by businesses, in paid websites or services, and bundling it in paid products. To ask, open a GitHub issue or contact [`dimitris-ef`](https://github.com/dimitris-ef).
- **Keep the notice.** Every copy, changed or not, must include the license terms (or their URL) and the `Required Notice:` copyright line at the top of [LICENSE](LICENSE).
