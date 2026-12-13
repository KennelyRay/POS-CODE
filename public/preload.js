const { contextBridge, ipcRenderer } = require('electron');

// Thermal printing electron API
contextBridge.exposeInMainWorld('electronAPI', {
  // Printer management
  getPrinters: () => ipcRenderer.invoke('get-printers'),
  
  // Receipt printing
  printReceipt: (receiptData, printerName) => ipcRenderer.invoke('print-receipt', receiptData, printerName),
  printCreditStatement: (statementData, printerName) => ipcRenderer.invoke('print-credit-statement', statementData, printerName),
  
  // Test printing
  testPrint: (printerName) => ipcRenderer.invoke('test-print', printerName),
  
  // Cash drawer
  openCashDrawer: (printerName) => ipcRenderer.invoke('open-cash-drawer', printerName),

  // Automatic backups
  saveAutoBackup: (json, name) => ipcRenderer.invoke('save-auto-backup', json, name),
  saveAutoBackupSync: (json, name) => ipcRenderer.sendSync('save-auto-backup-sync', json, name),
  getBackupFolder: () => ipcRenderer.invoke('get-backup-folder'),
  openBackupFolder: () => ipcRenderer.invoke('open-backup-folder'),

  // Updates from an installer file (e.g. on a USB drive)
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  chooseUpdateFile: () => ipcRenderer.invoke('choose-update-file'),
  installUpdateFile: (filePath) => ipcRenderer.invoke('install-update-file', filePath),

  // Product pictures
  importPicturesFolder: () => ipcRenderer.invoke('import-pictures-folder'),
  chooseProductPicture: () => ipcRenderer.invoke('choose-product-picture'),
  clearProductPictures: () => ipcRenderer.invoke('clear-product-pictures'),
});
