# Security

## How VOD Vault is exposed

- The built-in web server listens on **127.0.0.1 only** (default port 8787). It is not reachable from other devices on your network.
- Requests whose `Host` header is not `127.0.0.1` or `localhost` are rejected, which blocks DNS-rebinding attacks from web pages.
- API writes from any other website origin are rejected.
- VOD Vault has no accounts, no API keys and no telemetry. Twitch access goes through your own installed `yt-dlp`. If you enable "Twitch login", yt-dlp reads your browser's cookies or a `cookies.txt` file locally; VOD Vault does not send them anywhere else.

Do not expose the port to a network (for example with port forwarding or a reverse proxy). The API has no authentication and can read, rename and delete files in your library.

## Reporting a vulnerability

Please report security issues through GitHub: use **Security → Report a vulnerability** (private advisory) on the repository if it is enabled, otherwise open an issue **without** exploit details and ask for a private contact.

Please include the affected version, steps to reproduce, and the impact you expect. We will try to respond within a reasonable time.
