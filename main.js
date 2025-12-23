const {
  app,
  BrowserWindow,
  screen,
  nativeImage,
  session,
  ipcMain,
  net,
  globalShortcut,
} = require("electron");
const dbus = require("dbus-next");
const fs = require("fs");
const path = require("path");
const cheerio = require("cheerio");

let win;
let lastNotif = null; // { appName, summary, body }
let lastNotifTime = null; // epoch timestamp
let discordLoginWin;
const DISCORD_PARTITION = "persist:discord";

ipcMain.handle("discord-fetch", async (_, u) => {
  const url = u.replace(/&amp;/g, "&");
  console.log(url);
  const discordSession = session.fromPartition("persist:discord");

  async function fetch(url) {
    return new Promise((resolve, reject) => {
      const request = net.request({ url, session: discordSession });

      request.setHeader(
        "User-Agent",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
      );

      const chunks = [];

      request.on("response", (response) => {
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          resolve({
            status: response.statusCode,
            headers: response.headers,
            buffer: Buffer.concat(chunks),
          });
        });
      });

      request.on("error", reject);
      request.end();
    });
  }

  try {
    const first = await fetch(url);

    if (first.status !== 200) {
      return;
    }

    const contentType = first.headers["content-type"] ?? "";
    if (contentType.startsWith("image/")) {
      return `data:${contentType};base64,${first.buffer.toString("base64")}`;
    }

    if (!contentType.includes("text/html")) {
      return;
    }

    const html = first.buffer.toString("utf8");
    const $ = cheerio.load(html);

    const ogImage =
      $('meta[property="og:image"]').attr("content") ||
      $('meta[name="og:image"]').attr("content");
    const twitterImage = $('meta[name="twitter:image"]').attr("content");

    const imageUrl = ogImage || twitterImage;
    if (!imageUrl) {
      return;
    }

    const image = await fetch(imageUrl);

    if (image.status !== 200) {
      return;
    }

    if (!image.headers["content-type"]?.startsWith("image/")) {
      return;
    }

    return `data:${
      image.headers["content-type"]
    };base64,${image.buffer.toString("base64")}`;
  } catch (err) {
    return;
  }
});

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width,
    height,
    x: 0,
    y: 0,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    type: "notification", // So GNOME treats it specially!
    resizable: false,
    minimizable: false,
    maximizable: false,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      webSecurity: false,
    },
  });

  win.setIgnoreMouseEvents(true, { forward: true }); // Allow clicks to pass through
  win.loadFile("index.html");
}

function imageDataToDataUri(imageDataHint) {
  try {
    const imageData = imageDataHint.value;
    const [width, height, rowstride, hasAlpha, bitsPerSample, channels, data] =
      imageData;

    if (bitsPerSample !== 8 || channels !== (hasAlpha ? 4 : 3)) return null;
    const bitmap = Buffer.alloc(width * height * 4);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const srcIdx = y * rowstride + x * channels;
        const dstIdx = (y * width + x) * 4;

        // BGR(A) for some reason, no clue why lmfao
        const b = data[srcIdx];
        const g = data[srcIdx + 1];
        const r = data[srcIdx + 2];
        const a = hasAlpha ? data[srcIdx + 3] : 255;

        bitmap[dstIdx] = r;
        bitmap[dstIdx + 1] = g;
        bitmap[dstIdx + 2] = b;
        bitmap[dstIdx + 3] = a;
      }
    }

    const img = nativeImage.createFromBitmap(bitmap, {
      width,
      height,
    });
    // Electron is so nice for adding this function lol

    return img.toDataURL();
  } catch (err) {
    notify("Failed to parse icon data", err.message, "error");
    return null;
  }
}

function loadIconFromPath(iconPath) {
  try {
    if (!fs.existsSync(iconPath)) return null;
    const buffer = fs.readFileSync(iconPath);
    const ext = path.extname(iconPath).slice(1);
    return `data:image/${ext};base64,${buffer.toString("base64")}`; // B64 data URI,,, drools
  } catch {
    return null;
  }
}

async function getIconFromHints(hints, appIcon, appName) {
  if (hints["image-path"]) {
    // Give me a nice file path please!
    const uri = loadIconFromPath(hints["image-path"]);
    if (uri) return uri;
  }

  if (hints["image-data"]) {
    // No path..? Heh you must have raw image data then! Right?
    return imageDataToDataUri(hints["image-data"]);
  }

  if (hints["desktop-entry"]) {
    // ...No? Pull icon from the app itself! ... hopefully it exists
    const desktopName = hints["desktop-entry"];
    const iconPaths = [
      `/usr/share/icons/hicolor/48x48/apps/${desktopName}.png`,
      `/usr/share/pixmaps/${desktopName}.png`,
    ];
    for (const p of iconPaths) {
      const uri = loadIconFromPath(p);
      if (uri) return uri;
    }
  }

  if (appIcon && appIcon.length > 0) {
    // Last resort... WE NEED ICONS PEOPLE!!
    const uri = loadIconFromPath(appIcon);
    if (uri) return uri;
  }

  return null;
  // Fine, fuck you, default icon it is.
}

app.whenReady().then(async () => {
  createWindow();

  win.once("ready-to-show", () => {
    const ok1 = globalShortcut.register("Alt+N", () => {
      notify("Alt + N pressed", "Quitting app...", "error");
      setTimeout(() => app.quit(), 3000);
    });

    const ok2 = globalShortcut.register("Alt+M", () => {
      notify("Alt + M pressed", "Restarting app...", "error");
      setTimeout(() => {
        win.close();
        createWindow();
        setTimeout(() => {
          notify("App restarted", "The app has been restarted successfully.");
        }, 1000);
      }, 3000);
    });

    const ok3 = globalShortcut.register("Alt+L", () => {
      notify("Notification Test", "Hello!! This is a test message!");
    });

    console.log("Shortcut registered?", ok1, ok2, ok3);
  });

  const discordSession = session.fromPartition(DISCORD_PARTITION);

  // Open login window if not logged in
  const cookies = await discordSession.cookies.get({
    domain: ".discord.com",
  });

  if (cookies.length === 0) {
    createDiscordLoginWindow();
  }

  const bus = dbus.sessionBus();

  // DBus bullshit jumpscare!!
  await bus.call(
    new dbus.Message({
      destination: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus.Monitoring",
      member: "BecomeMonitor",
      signature: "asu",
      body: [
        [
          "type='method_call',interface='org.freedesktop.Notifications',member='Notify'",
        ],
        0,
      ],
    })
  );

  bus.on("message", async (msg) => {
    // Read notifications! This feels kinda spywarey, surprised GNOME allows this lowk
    if (
      msg.type === dbus.MessageType.METHOD_CALL &&
      msg.interface === "org.freedesktop.Notifications" &&
      msg.member === "Notify"
    ) {
      const [
        appName,
        replacesId,
        appIcon,
        summary,
        body,
        actions,
        hints,
        expireTimeout,
      ] = msg.body;

      const isDifferent =
        !lastNotif ||
        lastNotif.appName !== appName ||
        lastNotif.summary !== summary ||
        lastNotif.body !== body;

      const isCooldownPassed =
        !lastNotifTime || Date.now() - lastNotifTime > 500;

      if (isDifferent || isCooldownPassed) {
        // Simple deduplication / spam prevention
        lastNotif = { appName, summary, body };
        lastNotifTime = Date.now();

        const iconDataUri = await getIconFromHints(hints, appIcon, appName);

        win.webContents.send("notify", {
          appName,
          summary,
          body,
          appIcon: iconDataUri,
        });
      }
    }
  });

  console.log("Notification listener running");
});

// Keep the window fullscreen on resize... Hey there was a better way to do this!
screen.on("display-metrics-changed", () => {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  win.setBounds({ x: 0, y: 0, width, height });
});

session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
  details.requestHeaders["User-Agent"] =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

  delete details.requestHeaders["Referer"];
  delete details.requestHeaders["Origin"];

  const headers = details.responseHeaders;

  headers["access-control-allow-origin"] = ["*"];
  headers["access-control-allow-headers"] = ["*"];

  callback({ requestHeaders: details.requestHeaders });
});

function createDiscordLoginWindow() {
  if (discordLoginWin) return;

  discordLoginWin = new BrowserWindow({
    width: 1000,
    height: 700,
    title: "Login to Discord",
    webPreferences: {
      partition: DISCORD_PARTITION, // 🔑 persistent session
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  discordLoginWin.loadURL("https://discord.com/login");

  discordLoginWin.on("closed", () => {
    discordLoginWin = null;
  });
}

function notify(summary, body, type = "notif") {
  win.webContents.send("notify", {
    appName: "Aka Notifs",
    summary,
    body,
    type,
  });
}

app.on("will-quit", () => {
  // Always unregister shortcuts
  globalShortcut.unregisterAll();
});

process.on("uncaughtException", (err) => {
  notify("App crash", err.message, "error");

  setTimeout(() => {
    app.exit(1);
  }, 7400);
});
