import type { CreditStatementData } from '../utils/creditStatement';
import type { UpdateFile } from '../utils/appUpdates';
import type { ImportedPictures } from '../utils/productPictures';

export {};

interface Printer {
  type: string;
  name: string;
  connection: string;
  manufacturer: string;
  product: string;
  isDefault: boolean;
  vendor_id?: string;
  product_id?: string;
}

interface ReceiptData {
  id: string;
  date: string;
  items: Array<{
    name: string;
    quantity: number;
    price: number;
  }>;
  total: number;
  customerMoney?: number;
  change?: number;
  storeName?: string;
  storeAddress?: string;
  qrData?: string;
}

declare global {
  interface Window {
    electronAPI: {
      // Printer management
      getPrinters: () => Promise<Printer[]>;
      
      // Receipt printing
      printReceipt: (receiptData: ReceiptData, printerName?: string) => Promise<boolean>;
      printCreditStatement: (statementData: CreditStatementData, printerName?: string) => Promise<boolean>;

      // Test printing
      testPrint: (printerName?: string) => Promise<boolean>;
      
      // Cash drawer
      openCashDrawer: (printerName?: string) => Promise<boolean>;

      // Automatic backups (Documents\POS Backups)
      saveAutoBackup: (json: string, name: string) => Promise<{ path: string }>;
      saveAutoBackupSync: (json: string, name: string) => { ok: true; path: string } | { ok: false; message: string };
      getBackupFolder: () => Promise<string>;
      openBackupFolder: () => Promise<void>;

      // Updates from an installer file (e.g. on a USB drive)
      getAppVersion: () => Promise<string>;
      /** null when the dialog is cancelled. */
      chooseUpdateFile: () => Promise<UpdateFile | null>;
      /** Closes the app once the installer is running; the app opens again when it's done. */
      installUpdateFile: (filePath: string) => Promise<void>;

      // Product pictures, copied into the app's own folder
      /** null when the dialog is cancelled. */
      importPicturesFolder: () => Promise<ImportedPictures | null>;
      /** The copied picture's file name, or null when the dialog is cancelled. */
      chooseProductPicture: () => Promise<string | null>;
      clearProductPictures: () => Promise<void>;
    };
  }
}
