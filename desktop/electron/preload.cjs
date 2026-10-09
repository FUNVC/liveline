const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  listDisplays: () => ipcRenderer.invoke("desktop:list-displays"),
  openOutput: (role, displayId) => ipcRenderer.invoke("desktop:open-output", role, displayId),
  chooseSaveZip: (defaultName) => ipcRenderer.invoke("desktop:choose-save-zip", defaultName),
  chooseZip: () => ipcRenderer.invoke("desktop:choose-zip"),
  closeOutputs: () => ipcRenderer.invoke("desktop:close-outputs"),
  aiManaged: () => ipcRenderer.invoke("desktop:ai-managed"),
  aiSetup: () => ipcRenderer.invoke("desktop:ai-setup"),
  onAiSetupProgress: (listener) => {
    const handler = (_event, progress) => listener(progress);
    ipcRenderer.on("desktop:ai-setup-progress", handler);
    return () => ipcRenderer.removeListener("desktop:ai-setup-progress", handler);
  },
  dmxOpen: () => ipcRenderer.invoke("desktop:dmx-open"),
  dmxClose: () => ipcRenderer.invoke("desktop:dmx-close"),
  dmxFrame: (frame) => ipcRenderer.send("desktop:dmx-frame", frame),
  onDmxError: (listener) => {
    const handler = (_event, message) => listener(message);
    ipcRenderer.on("desktop:dmx-error", handler);
    return () => ipcRenderer.removeListener("desktop:dmx-error", handler);
  },
  onOutputEvent: (listener) => {
    const handler = (_event, outputEvent) => listener(outputEvent);
    ipcRenderer.on("desktop:output-event", handler);
    return () => ipcRenderer.removeListener("desktop:output-event", handler);
  },
  onServerRestart: (listener) => {
    const handler = () => listener();
    ipcRenderer.on("desktop:server-restart", handler);
    return () => ipcRenderer.removeListener("desktop:server-restart", handler);
  },
  onFreeze: (listener) => {
    const handler = () => listener();
    ipcRenderer.on("desktop:freeze", handler);
    return () => ipcRenderer.removeListener("desktop:freeze", handler);
  },
});
