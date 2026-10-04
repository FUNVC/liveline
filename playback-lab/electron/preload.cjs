const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("labElectron", {
  listDisplays: () => ipcRenderer.invoke("lab:list-displays"),
  openOutput: (role, displayId, url) => ipcRenderer.invoke("lab:open-output", role, displayId, url),
  closeOutputs: () => ipcRenderer.invoke("lab:close-outputs"),
});
