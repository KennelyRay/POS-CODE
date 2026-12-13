// Errors from the desktop app's main process arrive as
// "Error invoking remote method '<name>': Error: <message>"; this keeps just the message.
export const ipcErrorMessage = (error: unknown): string => {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
};
