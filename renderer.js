const { ipcRenderer } = require("electron");

ipcRenderer.on("notify", async (_, notif) => {
  const type = notif.type ?? "notif"; // default

  const notifDiv = document.createElement("div");
  notifDiv.className = "notif";

  // --- header / app info ---
  const app = document.createElement("div");
  app.className = "info";

  const now = new Date();
  const hours = now.getHours() % 12 || 12;
  const minutes = now.getMinutes().toString().padStart(2, "0");
  const ampm = now.getHours() >= 12 ? "PM" : "AM";
  const formattedTime = `${hours}:${minutes} ${ampm}`;

  app.innerText = `${notif.appName} • ${formattedTime}`;

  // --- icon ---
  const icon = document.createElement("img");
  icon.className = "icon";

  icon.src =
    notif.appIcon ?? (type === "error" ? "media/error.png" : "media/info.png");

  // --- title ---
  const title = document.createElement("div");
  title.className = "title";
  title.innerText = notif.summary;

  // --- body ---
  const body = document.createElement("div");
  body.className = "body";

  const text = notif.body?.trim() || "";
  const looksLikeUrl =
    type === "notif" && text.startsWith("http") && !text.includes(" ");

  if (looksLikeUrl) {
    const img = new Image();

    img.onload = () => {
      img.className = "notif-image";
      body.innerHTML = "";
      body.appendChild(img);
    };

    img.onerror = () => {
      body.innerHTML = text;
    };

    try {
      const dataUrl = await ipcRenderer.invoke("discord-fetch", text);
      img.src = dataUrl;
    } catch {
      body.innerHTML = text;
    }
  } else {
    body.innerHTML = notif.body;
  }

  // --- assemble ---
  notifDiv.appendChild(icon);
  notifDiv.appendChild(app);
  notifDiv.appendChild(title);
  notifDiv.appendChild(body);

  // --- sound ---
  if (type === "error") {
    new Audio("media/error.wav").play();
  }

  // --- lifetime ---
  addNotification(notifDiv);
});

const notifContainer = document.getElementById("notifications");

function addNotification(notifDiv) {
  notifContainer.appendChild(notifDiv);

  const notifs = Array.from(notifContainer.children);

  // Position each notification from the bottom
  let offset = 0;
  for (let i = notifs.length - 1; i >= 0; i--) {
    const n = notifs[i];
    n.style.bottom = `${offset}px`;
    offset += n.offsetHeight + 5; // spacing
  }

  // Animate opacity and slight bottom rise
  requestAnimationFrame(() => {
    notifDiv.style.opacity = "1";
  });

  // Auto-remove
  const remove = () => {
    notifDiv.style.opacity = "0";
    setTimeout(() => {
      notifDiv.remove();
      // Recalculate positions
      let offset2 = 0;
      const remaining = Array.from(notifContainer.children);
      for (let i = remaining.length - 1; i >= 0; i--) {
        const n = remaining[i];
        n.style.bottom = `${offset2}px`;
        offset2 += n.offsetHeight + 5;
      }
    }, 250);
  };

  setTimeout(remove, 7000);
  notifDiv.onclick = remove;
}
