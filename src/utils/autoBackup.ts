// Automatic backups to Documents\POS Backups (desktop app only). Each day has one file,
// rewritten while the app runs so it ends the day holding that day's last state.
// The files are the same format as Settings › Download backup, so Restore reads them.

import { useEffect, useRef } from 'react';
import { buildBackup } from './backup';
import { ipcErrorMessage } from './ipcError';

const SAVE_EVERY_MS = 10 * 60 * 1000;
const LAST_AUTO_BACKUP_KEY = 'pos_last_auto_backup_at';

const pad = (value: number) => String(value).padStart(2, '0');
const dayName = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const timeName = (date: Date) => `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

export const autoBackupAvailable = () => Boolean(window.electronAPI?.saveAutoBackup);

export const getLastAutoBackupAt = (): Date | null => {
  const raw = localStorage.getItem(LAST_AUTO_BACKUP_KEY);
  return raw ? new Date(raw) : null;
};

// The day and data last written this session, so an unchanged state isn't written again
let lastSaved = '';

const snapshot = () => {
  const backup = buildBackup();
  const name = dayName(new Date());
  return { json: JSON.stringify(backup), name, signature: `${name}|${JSON.stringify(backup.data)}` };
};

const recordSaved = (signature: string) => {
  lastSaved = signature;
  localStorage.setItem(LAST_AUTO_BACKUP_KEY, new Date().toISOString());
};

/** Writes today's backup if anything changed since the last one. Rejects with a readable message. */
export const saveAutoBackup = async (): Promise<void> => {
  const { json, name, signature } = snapshot();
  if (signature === lastSaved) return;
  try {
    await window.electronAPI.saveAutoBackup(json, name);
  } catch (error) {
    throw new Error(ipcErrorMessage(error));
  }
  recordSaved(signature);
};

/** Keeps a separate copy of the current data before a restore or erase replaces it. */
export const saveSnapshotBefore = async (reason: 'restore' | 'erase'): Promise<void> => {
  if (!autoBackupAvailable()) return;
  const now = new Date();
  try {
    await window.electronAPI.saveAutoBackup(JSON.stringify(buildBackup()), `${dayName(now)}-${timeName(now)}-before-${reason}`);
  } catch (error) {
    throw new Error(ipcErrorMessage(error));
  }
};

/** Saves on start, every 10 minutes, and as the window closes. Reports the first failure only. */
export const useAutoBackup = (onError: (message: string) => void) => {
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!autoBackupAvailable()) return;
    let warned = false;
    const save = () =>
      saveAutoBackup().catch((error: Error) => {
        console.error('Automatic backup failed:', error);
        if (!warned) {
          warned = true;
          onErrorRef.current(error.message);
        }
      });

    // A blocking save, because the window may be gone before an async one finishes
    const saveOnClose = () => {
      const { json, name, signature } = snapshot();
      if (signature === lastSaved) return;
      const result = window.electronAPI.saveAutoBackupSync(json, name);
      if (result.ok) recordSaved(signature);
    };

    save();
    const timer = window.setInterval(save, SAVE_EVERY_MS);
    window.addEventListener('beforeunload', saveOnClose);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('beforeunload', saveOnClose);
      // Signing out leaves this screen while the app keeps running
      save();
    };
  }, []);
};
