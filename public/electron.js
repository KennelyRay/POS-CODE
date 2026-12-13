const { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const isDev = !app.isPackaged;

let mainWindow;

function createWindow() {
  // Determine the correct icon path
  let iconPath;
  if (isDev) {
    // In development, use the SVG from public folder
    iconPath = path.join(__dirname, 'app-icon.svg');
  } else {
    // In production, try to use the platform-specific icon
    if (process.platform === 'win32') {
      iconPath = path.join(process.resourcesPath, 'assets', 'icon.png');
    } else if (process.platform === 'darwin') {
      iconPath = path.join(process.resourcesPath, 'assets', 'icon.icns');
    } else {
      iconPath = path.join(process.resourcesPath, 'assets', 'icon.png');
    }
    
    // Fallback to SVG if platform-specific icon doesn't exist
    const fs = require('fs');
    if (!fs.existsSync(iconPath)) {
      iconPath = path.join(__dirname, 'app-icon.svg');
    }
  }

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: iconPath,
    title: 'Ken-dal Store POS System',
    webPreferences: {
      preload: __dirname + '/preload.js',
      contextIsolation: true,
      nodeIntegration: false,
      enableRemoteModule: false,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webSecurity: true,
      sandbox: false,
    },
  });

  const indexPath = path.resolve(__dirname, '../build/index.html');
  console.log('Loading index.html from:', indexPath);
  
  // Load URL with error handling for content decoding issues
  const loadMainWindow = async () => {
    try {
      if (isDev) {
        console.log('Loading development server at http://localhost:3000');
        await mainWindow.loadURL('http://localhost:3000');
      } else {
        console.log('Loading production build from:', indexPath);
        await mainWindow.loadURL(`file://${indexPath}`);
      }
    } catch (error) {
      console.error('Failed to load main window:', error.message);
      
      if (isDev && error.message.includes('ERR_CONTENT_DECODING_FAILED')) {
        console.log('Detected content decoding error, trying to reload...');
        
        // Wait a moment and try again
        setTimeout(async () => {
          try {
            await mainWindow.reload();
            console.log('Successfully reloaded after content decoding error');
          } catch (reloadError) {
            console.error('Reload also failed:', reloadError.message);
            // Fallback to production build if available
            try {
              await mainWindow.loadURL(`file://${indexPath}`);
              console.log('Fallback to production build successful');
            } catch (fallbackError) {
              console.error('All loading methods failed:', fallbackError.message);
            }
          }
        }, 2000);
      }
    }
  };
  
  loadMainWindow();
}

// Thermal Printer IPC Handlers

// What each exit code of xp58_direct_usb.py means for the cashier
const PRINTER_MESSAGES = {
  1: 'Printing stopped partway. Check the paper and the printer, then try again.',
  2: 'Printer not found. Check that it is switched on and its USB cable is plugged in.',
  3: 'Could not connect to the printer over USB. Unplug it, plug it back in, and try again.',
  4: 'The print data was invalid, so nothing was printed.',
};
const NO_PYTHON_MESSAGE = 'Printing needs Python with PyUSB, which is not set up on this computer. Run install_python_deps.bat, then try again.';
// Codes that mean this Python could not run the script at all (nothing was sent to the printer),
// so the next Python is tried: 5 = no PyUSB, 9009 = Windows' "Python was not found" stub.
const TRY_ANOTHER_PYTHON = new Set([5, 9009]);

// Runs xp58_direct_usb.py with args, trying each Python install in turn until one can run it.
// Resolves with the script's output. Rejects with a message for the cashier.
// Only a Python that couldn't start is retried; a print failure never is, so a slip can't print twice.
function runPrinterScript(args, label) {
  return new Promise((resolve, reject) => {
    // Try multiple Python paths for better compatibility
    const pythonPaths = isDev
      ? ['python', 'python3', 'py']
      : ['python', 'python3', 'py', 'C:\\\\Python313\\\\python.exe', 'C:\\\\Python312\\\\python.exe', 'C:\\\\Python311\\\\python.exe'];

    const scriptPath = isDev ? 'xp58_direct_usb.py' : path.join(process.resourcesPath, 'xp58_direct_usb.py');

    let currentPythonIndex = 0;

    const tryNextPython = () => {
      if (currentPythonIndex >= pythonPaths.length) {
        console.error(`No working Python found for ${label}`);
        reject(new Error(NO_PYTHON_MESSAGE));
        return;
      }

      const pythonPath = pythonPaths[currentPythonIndex];
      console.log(`Trying Python for ${label}: ${pythonPath}`);

      const pythonProcess = spawn(pythonPath, [scriptPath, ...args], {
        cwd: isDev ? process.cwd() : process.resourcesPath
      });

      let output = '';
      let errorOutput = '';

      pythonProcess.stdout.on('data', (data) => {
        output += data.toString();
      });

      pythonProcess.stderr.on('data', (data) => {
        errorOutput += data.toString();
      });

      pythonProcess.on('close', (code) => {
        if (code === 0) {
          resolve(output);
        } else if (code === null || TRY_ANOTHER_PYTHON.has(code)) {
          console.error(`Python ${pythonPath} could not run the ${label} (code ${code}):`, errorOutput);
          currentPythonIndex++;
          tryNextPython();
        } else {
          console.error(`Direct USB ${label} failed with code ${code}:`, errorOutput);
          reject(new Error(PRINTER_MESSAGES[code] || `Printing failed (code ${code}). Check the printer, then try again.`));
        }
      });

      // Spawn errors (e.g. this Python isn't installed) fire before or instead of 'close'
      pythonProcess.on('error', (error) => {
        console.error(`Python ${pythonPath} spawn error:`, error);
        pythonProcess.removeAllListeners('close');
        currentPythonIndex++;
        tryNextPython();
      });
    };

    tryNextPython();
  });
}

ipcMain.handle('get-printers', async () => {
  console.log('Getting Direct USB printers...');
  const output = await runPrinterScript(['list'], 'printer list');
  const printers = JSON.parse(output);
  console.log(`Found Direct USB printers: ${printers.length}`);
  return printers;
});

// Note: Direct USB doesn't need the printer name parameter
ipcMain.handle('print-receipt', async (event, receiptData, printerName = null) => {
  console.log('Printing receipt directly to XP-58 via USB:', receiptData.id);
  await runPrinterScript(['print', '--data', JSON.stringify(receiptData)], 'printing');
  console.log('Receipt printed successfully via Direct USB');
  return { success: true, message: 'Receipt printed successfully' };
});

ipcMain.handle('print-credit-statement', async (event, statementData, printerName = null) => {
  console.log('Printing credit statement directly to XP-58 via USB:', statementData.customerName);
  await runPrinterScript(['credit', '--data', JSON.stringify(statementData)], 'credit statement');
  console.log('Credit statement printed successfully via Direct USB');
  return { success: true, message: 'Credit statement printed successfully' };
});

ipcMain.handle('test-print', async (event, printerName = null) => {
  console.log('Testing Direct USB printer...');
  await runPrinterScript(['test'], 'test print');
  console.log('Direct USB test print completed successfully');
  return { success: true, message: 'Test print completed successfully' };
});

ipcMain.handle('open-cash-drawer', async (event, printerName = null) => {
  console.log('Opening cash drawer via thermal printer...');
  await runPrinterScript(['drawer'], 'cash drawer');
  console.log('Cash drawer opened successfully');
  return true;
});

// ---------- Automatic backups ----------
// The app saves its data to Documents\POS Backups: one file per day, rewritten through the day,
// plus a snapshot taken just before a restore or erase. The newest 30 days are kept.

const BACKUP_KEEP_DAYS = 30;
const backupFolder = () => path.join(app.getPath('documents'), 'POS Backups');
// Day files are pos-backup-2026-12-13.json; snapshots add the time and why, e.g. -142501-before-restore
const BACKUP_NAME = /^(\d{4}-\d{2}-\d{2})(-\d{6}-before-(?:restore|erase))?$/;

function writeAutoBackup(json, name) {
  if (typeof json !== 'string' || !BACKUP_NAME.test(name)) throw new Error('Invalid backup');
  const folder = backupFolder();
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `pos-backup-${name}.json`);
  // Write then rename, so a crash mid-write never leaves a half-written backup
  fs.writeFileSync(`${file}.tmp`, json);
  fs.renameSync(`${file}.tmp`, file);

  const days = new Map();
  for (const entry of fs.readdirSync(folder)) {
    const match = /^pos-backup-(.+)\.json$/.exec(entry);
    const parts = match && BACKUP_NAME.exec(match[1]);
    if (parts) days.set(parts[1], [...(days.get(parts[1]) || []), entry]);
  }
  const expired = [...days.keys()].sort().reverse().slice(BACKUP_KEEP_DAYS);
  for (const day of expired) for (const entry of days.get(day)) fs.unlinkSync(path.join(folder, entry));
  return { path: file };
}

ipcMain.handle('save-auto-backup', (event, json, name) => writeAutoBackup(json, name));

// Used while the window closes, when an async reply might never arrive
ipcMain.on('save-auto-backup-sync', (event, json, name) => {
  try {
    event.returnValue = { ok: true, ...writeAutoBackup(json, name) };
  } catch (error) {
    console.error('Final automatic backup failed:', error);
    event.returnValue = { ok: false, message: error.message };
  }
});

ipcMain.handle('get-backup-folder', () => backupFolder());

ipcMain.handle('open-backup-folder', async () => {
  fs.mkdirSync(backupFolder(), { recursive: true });
  const error = await shell.openPath(backupFolder());
  if (error) throw new Error(error);
});

// ---------- Updates from a file ----------
// The store PC has no internet, so a new version comes on a USB drive: the installer the
// build makes (Ken-dal-Store-POS-Setup-<version>.exe). The app checks it's a newer version,
// copies it off the drive, installs it silently, and opens again. App data is kept.

const INSTALLER_NAME = /^Ken-dal-Store-POS-Setup-(\d+)\.(\d+)\.(\d+)\.exe$/i;

const compareVersions = (a, b) => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

/** Checks a chosen file. Returns { path, version } or { error } with a message for the cashier. */
function inspectInstaller(filePath) {
  const match = INSTALLER_NAME.exec(path.basename(filePath));
  if (!match) {
    return { error: 'That isn’t a Ken-dal POS installer. Pick the file named Ken-dal-Store-POS-Setup-<version>.exe.' };
  }
  const version = match.slice(1).map(Number);
  const installed = app.getVersion().split('.').map(Number);
  const name = version.join('.');
  if (compareVersions(version, installed) <= 0) {
    return { error: `That installer is version ${name}, and version ${app.getVersion()} is already installed. Pick a newer one.` };
  }
  return { path: filePath, version: name };
}

ipcMain.handle('get-app-version', () => app.getVersion());

ipcMain.handle('choose-update-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose the new version’s installer',
    buttonLabel: 'Choose',
    filters: [{ name: 'Ken-dal POS installer', extensions: ['exe'] }],
    properties: ['openFile'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return inspectInstaller(result.filePaths[0]);
});

ipcMain.handle('install-update-file', (event, filePath) => {
  const checked = inspectInstaller(filePath);
  if (checked.error) throw new Error(checked.error);
  // Run it from this computer, so pulling out the USB drive can't break the install
  const copy = path.join(app.getPath('temp'), path.basename(filePath));
  fs.copyFileSync(filePath, copy);
  // Silent, keeps the shortcuts, and opens the app when done (the switches electron-updater uses).
  // The app only closes once the installer is running; if it can't start, the app stays open.
  return new Promise((resolve, reject) => {
    const installer = spawn(copy, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
    installer.on('error', (error) => {
      console.error('Update installer failed to start:', error);
      reject(new Error(`The installer couldn’t start: ${error.message}`));
    });
    installer.on('spawn', () => {
      installer.unref();
      resolve();
      setTimeout(() => app.quit(), 500);
    });
  });
});

// ---------- Product pictures ----------
// Pictures are copied into the app's own folder, so the USB drive they came from can be removed.
// The screen loads them as pos-picture://pic/<file name>; nothing outside that folder can be read.

const PICTURE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
const PICTURE_MAX_BYTES = 10 * 1024 * 1024;
const MANIFEST_MAX_BYTES = 5 * 1024 * 1024;
const picturesFolder = () => path.join(app.getPath('userData'), 'product-pictures');
const isPictureName = (name) =>
  typeof name === 'string' && name !== '' && path.basename(name) === name && PICTURE_EXTENSIONS.has(path.extname(name).toLowerCase());

protocol.registerSchemesAsPrivileged([{ scheme: 'pos-picture', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function servePictures() {
  protocol.handle('pos-picture', (request) => {
    let name;
    try {
      name = decodeURIComponent(new URL(request.url).pathname.slice(1));
    } catch {
      name = '';
    }
    if (!isPictureName(name)) return new Response('Not found', { status: 404 });
    const file = path.join(picturesFolder(), name);
    if (!fs.existsSync(file)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

// Copies every picture in a folder the user picks (and its manifest.csv, if there is one).
// A picture with the same file name as one already copied replaces it.
ipcMain.handle('import-pictures-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose the folder of product pictures',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const source = result.filePaths[0];
  const target = picturesFolder();
  fs.mkdirSync(target, { recursive: true });

  const files = [];
  let skipped = 0;
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!isPictureName(entry.name)) continue;
    const from = path.join(source, entry.name);
    try {
      if ((await fs.promises.stat(from)).size > PICTURE_MAX_BYTES) {
        skipped += 1;
        continue;
      }
      await fs.promises.copyFile(from, path.join(target, entry.name));
      files.push(entry.name);
    } catch (error) {
      console.error('Could not copy picture', entry.name, error);
      skipped += 1;
    }
  }

  let manifest = '';
  const manifestPath = path.join(source, 'manifest.csv');
  try {
    if (fs.existsSync(manifestPath) && fs.statSync(manifestPath).size <= MANIFEST_MAX_BYTES) {
      manifest = fs.readFileSync(manifestPath, 'utf8');
    }
  } catch (error) {
    console.error('Could not read manifest.csv', error);
  }
  return { folder: source, files, skipped, manifest };
});

// One picture for one product, picked by the user. It gets its own name so it never clashes.
ipcMain.handle('choose-product-picture', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a picture for this product',
    properties: ['openFile'],
    filters: [{ name: 'Pictures', extensions: [...PICTURE_EXTENSIONS].map((ext) => ext.slice(1)) }],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const from = result.filePaths[0];
  const ext = path.extname(from).toLowerCase();
  if (!PICTURE_EXTENSIONS.has(ext)) throw new Error('That file isn’t a picture.');
  if (fs.statSync(from).size > PICTURE_MAX_BYTES) throw new Error('That picture is over 10 MB. Pick a smaller one.');
  const name = `product-${Date.now()}-${Math.floor(Math.random() * 1e6)}${ext}`;
  fs.mkdirSync(picturesFolder(), { recursive: true });
  fs.copyFileSync(from, path.join(picturesFolder(), name));
  return name;
});

// Deletes every copied picture
ipcMain.handle('clear-product-pictures', () => {
  fs.rmSync(picturesFolder(), { recursive: true, force: true });
});

// Handle app quit
app.on('before-quit', () => {
  // Clear authentication state
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.executeJavaScript(`
      localStorage.removeItem('isAuthenticated');
    `);
  }
});

// Security: Prevent new window creation
app.on('web-contents-created', (event, contents) => {
  contents.on('new-window', (event, navigationUrl) => {
    // Prevent navigation to external URLs
    event.preventDefault();
  });
  
  contents.on('will-navigate', (event, navigationUrl) => {
    const parsedUrl = new URL(navigationUrl);
    
    if (parsedUrl.origin !== 'http://localhost:3000' && parsedUrl.origin !== 'file://') {
      // Prevent navigation to external URLs
      event.preventDefault();
    }
  });
});

// Security: Set app user model ID
if (process.platform === 'win32') {
  app.setAppUserModelId('com.kendalstore.pos');
}

app.whenReady().then(async () => {
  // Additional security configurations
  const { session } = require('electron');
  
  // Set secure defaults for session
  session.defaultSession.webSecurity = true;
  
  // Clear cache to fix ERR_CONTENT_DECODING_FAILED errors
  try {
    console.log('Clearing Electron cache to prevent content decoding errors...');
    await session.defaultSession.clearCache();
    await session.defaultSession.clearStorageData({
      storages: ['cache', 'filesystem']
    });
    console.log('Cache cleared successfully');
  } catch (error) {
    console.warn('Could not clear cache:', error.message);
  }
  
  servePictures();
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
