const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  listDisplays: () => ipcRenderer.invoke("desktop:list-displays"),
  openOutput: (role, displayId) => ipcRenderer.invoke("desktop:open-output", role, displayId),
  chooseFolder: () => ipcRenderer.invoke("desktop:choose-folder"),
  closeOutputs: () => ipcRenderer.invoke("desktop:close-outputs"),
  onOutputEvent: (listener) => {
    const handler = (_event, outputEvent) => listener(outputEvent);
    ipcRenderer.on("desktop:output-event", handler);
    return () => ipcRenderer.removeListener("desktop:output-event", handler);
  },
});
