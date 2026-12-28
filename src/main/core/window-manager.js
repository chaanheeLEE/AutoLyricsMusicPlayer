const { app, BrowserWindow, Menu } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const settingsManager = require("../helpers/settings-manager");
const { IPC_CHANNELS } = require("../ipc/channels");

let mainWindow = null;
let floatingWindow = null;
let creatingFloatingPromise = null;

function hardenWebContents(webContents, allowedHtmlPath) {
  const allowedUrl = new URL(pathToFileURL(path.resolve(allowedHtmlPath)).href);
  const allowedTarget = `${allowedUrl.origin}${allowedUrl.pathname}`;

  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", (event, targetUrl) => {
    try {
      const parsed = new URL(targetUrl);
      if (`${parsed.origin}${parsed.pathname}` !== allowedTarget) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });
}

function getMainWindow() {
  return mainWindow;
}

function setMainWindow(win) {
  mainWindow = win;
}

function getFloatingWindow() {
  return floatingWindow;
}

function setFloatingWindow(win) {
  floatingWindow = win;
}

function applyVisualsToFloating(settings) {
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    floatingWindow.webContents.send(IPC_CHANNELS.FLOATING_APPLY_VISUALS, {
      fontSize: settings.floatingFontSize,
      opacity: settings.floatingOpacity,
      bgColor: settings.floatingBgColor,
      fontColor: settings.floatingFontColor,
      align: settings.floatingAlign,
      controlsPosition: settings.floatingControlsPosition || "bottom-left",
      lyricsFontPreset: settings.lyricsFontPreset || "default",
      lyricsFontCustom: settings.lyricsFontCustom || "",
      fontPreset: settings.floatingFontPreset || "default",
      fontCustom: settings.floatingFontCustom || "",
    });
  }
}

function createMainWindow() {
  Menu.setApplicationMenu(null);
  
  const iconPath = path.join(__dirname, "../../assets/icon.png");

  const isDevMode = !app.isPackaged && process.argv.includes("--dev");
  const mainHtmlPath = path.join(__dirname, "../../renderer/index.html");
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 700,
    minWidth: 940,
    minHeight: 620,
    title: "ALP — Auto Lyrics Player",
    icon: iconPath,
    backgroundColor: "#1b1b21",
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, "../preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: isDevMode ? ["--alp-dev"] : []
    }
  });

  hardenWebContents(mainWindow.webContents, mainHtmlPath);
  mainWindow.loadFile(mainHtmlPath);

  if (isDevMode) {
    mainWindow.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown") return;

      const key = input.key.toLowerCase();
      const isDevToolsKey =
        input.key === "F12" ||
        ((input.control || input.meta) && input.shift && key === "i");
      const isReloadKey =
        input.key === "F5" ||
        ((input.control || input.meta) && !input.shift && !input.alt && key === "r");

      if (isDevToolsKey) {
        event.preventDefault();
        mainWindow.webContents.toggleDevTools();
      } else if (isReloadKey) {
        event.preventDefault();
        mainWindow.webContents.reload();
      }
    });
  }

  mainWindow.on("maximize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, true);
    }
  });

  mainWindow.on("unmaximize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, false);
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      floatingWindow.close();
    }
  });
}

async function createFloatingWindow() {
  if (floatingWindow && !floatingWindow.isDestroyed()) {
    return floatingWindow;
  }
  if (creatingFloatingPromise) {
    return creatingFloatingPromise;
  }

  creatingFloatingPromise = (async () => {
    const savedBounds = await settingsManager.loadFloatingBounds();
    if (floatingWindow && !floatingWindow.isDestroyed()) {
      return floatingWindow;
    }

    const win = new BrowserWindow({
      width: savedBounds?.width ?? 620,
      height: savedBounds?.height ?? 170,
      x: savedBounds?.x,
      y: savedBounds?.y,
      minWidth: 360,
      minHeight: 120,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      title: "Floating Lyrics",
      backgroundColor: "#00000000",
      webPreferences: {
        preload: path.join(__dirname, "../preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    floatingWindow = win;

    win.setAlwaysOnTop(true, "screen-saver");

    const floatingHtmlPath = path.join(__dirname, "../../renderer/floating.html");
    hardenWebContents(win.webContents, floatingHtmlPath);
    win.loadFile(floatingHtmlPath);

    win.webContents.on("did-finish-load", async () => {
      const settings = await settingsManager.loadSettings();
      applyVisualsToFloating(settings);
    });

    let boundsTimer = null;
    function scheduleBoundsSave() {
      clearTimeout(boundsTimer);
      boundsTimer = setTimeout(() => {
        if (!win.isDestroyed()) {
          settingsManager.saveFloatingBounds(win.getBounds()).catch(() => {});
        }
      }, 400);
    }
    win.on("moved", scheduleBoundsSave);
    win.on("resized", scheduleBoundsSave);

    win.on("closed", () => {
      clearTimeout(boundsTimer);
      if (floatingWindow === win) {
        floatingWindow = null;
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.FLOATING_CLOSED);
      }
    });

    return win;
  })().finally(() => {
    creatingFloatingPromise = null;
  });

  return creatingFloatingPromise;
}

module.exports = {
  getMainWindow,
  setMainWindow,
  getFloatingWindow,
  setFloatingWindow,
  applyVisualsToFloating,
  createMainWindow,
  createFloatingWindow
};
