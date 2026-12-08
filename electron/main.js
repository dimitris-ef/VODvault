// VOD Vault desktop app: runs the same server inside Electron and shows it in its own window.
import { app, BrowserWindow, Tray, Menu, Notification, dialog, nativeImage, shell } from 'electron';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const ICON = path.join(ROOT, 'assets', 'icon.png');
const TRAY_ICON = path.join(ROOT, 'assets', 'tray.png');

let win = null;
let tray = null;
let quitting = false;
let trayHintShown = false;

app.setName('VOD Vault');
// Optional separate profile, e.g. to test a build next to an installed copy.
if (process.env.VOD_VAULT_PROFILE) app.setPath('userData', path.resolve(process.env.VOD_VAULT_PROFILE));
// The installed app's own folder is read-only, so keep the library and settings in %APPDATA%\VOD Vault\data.
if (app.isPackaged && !process.env.VV_DATA_DIR) process.env.VV_DATA_DIR = path.join(app.getPath('userData'), 'data');

// Second click on the desktop icon just brings the open window forward.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.setAppUserModelId('com.vodvault.app');
  start();
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1300,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    title: 'VOD Vault',
    icon: ICON,
    backgroundColor: '#0e0e12',
    // One dark bar: the app header acts as the title bar, with the window buttons drawn on top of it.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0e0e12', symbolColor: '#ececf1', height: 55 },
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.removeMenu();
  win.loadURL(globalThis.vvAppUrl);
  win.once('ready-to-show', () => win.show());

  // Twitch links etc. open in your normal browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(globalThis.vvAppUrl)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });

  win.on('close', (e) => {
    if (quitting || !globalThis.vvDb?.settings.closeToTray) return;
    e.preventDefault();
    win.hide();
    if (!trayHintShown) {
      trayHintShown = true;
      tray?.displayBalloon?.({
        iconType: 'info',
        title: 'VOD Vault is still running',
        content: 'Channel scans and downloads keep going. Right-click the tray icon to quit.',
      });
    }
  });
  win.on('closed', () => (win = null));
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(TRAY_ICON));
  tray.setToolTip('VOD Vault');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open VOD Vault', click: showWindow },
      { type: 'separator' },
      { label: 'Quit VOD Vault', click: () => { quitting = true; app.quit(); } },
    ]),
  );
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
}

async function start() {
  // Lets the server open native dialogs owned by our window.
  globalThis.vvHost = {
    async pickFolder(defaultPath, title = 'Choose a folder') {
      const r = await dialog.showOpenDialog(win ?? undefined, {
        title,
        defaultPath,
        properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
      });
      return r.canceled ? null : r.filePaths[0];
    },
    trash: (file) => shell.trashItem(file),
    showItem: (file) => shell.showItemInFolder(file),
    openPath: (dir) => shell.openPath(dir),
    notify(title, body) {
      if (Notification.isSupported()) new Notification({ title, body, icon: ICON }).show();
    },
  };

  const server = await import('../server.js');
  const { db } = await import('../src/store.js');
  globalThis.vvDb = db;
  globalThis.vvAppUrl = server.APP_URL;

  await app.whenReady();
  try {
    await server.startServer();
  } catch (e) {
    dialog.showErrorBox('VOD Vault could not start', e.message);
    app.exit(1);
    return;
  }
  createTray();
  createWindow();

  app.on('before-quit', () => {
    quitting = true;
    server.shutdown();
  });
  app.on('window-all-closed', () => {
    if (!db.settings.closeToTray) app.quit();
  });
}
