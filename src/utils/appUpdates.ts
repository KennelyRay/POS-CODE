// Updating the desktop app from an installer file, since the store PC has no internet
// (public/electron.js checks the file and runs it).

import { useEffect, useState } from 'react';
import { ipcErrorMessage } from './ipcError';

/** A chosen installer: either one that can be installed, or why it can't. */
export type UpdateFile = { path: string; version: string } | { error: string };

export const updatesAvailable = () => Boolean(window.electronAPI?.chooseUpdateFile);

export const useAppVersion = (): string | null => {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    window.electronAPI?.getAppVersion?.().then(setVersion);
  }, []);
  return version;
};

export const chooseUpdateFile = async (): Promise<UpdateFile | null> => {
  try {
    return await window.electronAPI.chooseUpdateFile();
  } catch (error) {
    return { error: ipcErrorMessage(error) };
  }
};

/** Starts the installer, which closes the app; resolves with an error message if it couldn't start. */
export const installUpdateFile = async (filePath: string): Promise<string | null> => {
  try {
    await window.electronAPI.installUpdateFile(filePath);
    return null;
  } catch (error) {
    return ipcErrorMessage(error);
  }
};
