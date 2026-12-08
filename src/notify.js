import { spawn } from 'node:child_process';
import { db } from './store.js';

// Windows toast via PowerShell. Text is passed through env vars and XML-escaped, never spliced into the script.
const SCRIPT = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$t = [System.Security.SecurityElement]::Escape($env:VV_TITLE)
$b = [System.Security.SecurityElement]::Escape($env:VV_BODY)
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>")
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
$id = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show($toast)
`;

export function notify(title, body = '', { force = false } = {}) {
  if (!force && !db.settings.notifications) return;
  console.log(`[notify] ${title} — ${body}`);
  if (process.platform !== 'win32') return notifyOther(String(title).slice(0, 200), String(body).slice(0, 300));
  try {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
      windowsHide: true,
      env: { ...process.env, VV_TITLE: String(title).slice(0, 200), VV_BODY: String(body).slice(0, 300) },
      stdio: 'ignore',
    });
    p.on('error', () => {});
  } catch {
    /* notifications are best-effort */
  }
}

// Linux/macOS: the desktop app shows native notifications; browser mode uses notify-send (libnotify) if installed.
function notifyOther(title, body) {
  try {
    if (globalThis.vvHost?.notify) return globalThis.vvHost.notify(title, body);
    if (process.platform !== 'linux') return;
    const p = spawn('notify-send', ['--app-name=VOD Vault', title, body], { stdio: 'ignore' });
    p.on('error', () => {});
  } catch {
    /* notifications are best-effort */
  }
}
