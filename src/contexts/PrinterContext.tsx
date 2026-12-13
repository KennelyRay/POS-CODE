import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import type { CreditStatementData } from '../utils/creditStatement';
import { ipcErrorMessage } from '../utils/ipcError';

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

interface PrinterContextType {
  printers: Printer[];
  selectedPrinter: string | null;
  isLoading: boolean;
  setSelectedPrinter: (printerName: string | null) => void;
  refreshPrinters: () => Promise<void>;
  printReceipt: (receiptData: any) => Promise<PrintResult>;
  printCreditStatement: (statementData: CreditStatementData) => Promise<PrintResult>;
  testPrint: () => Promise<PrintResult>;
  openCashDrawer: () => Promise<PrintResult>;
}

/** The outcome of a print or drawer job; `message` says what went wrong, ready to show the cashier. */
export type PrintResult = { ok: true } | { ok: false; message: string };

const NOT_IN_DESKTOP_APP = 'Printing only works in the desktop app.';

// The main process rejects with a message written for the cashier
const printFailure = (error: unknown): PrintResult => ({
  ok: false,
  message: ipcErrorMessage(error) || 'Printing failed. Check the printer, then try again.',
});

const runJob = async (label: string, job: (() => Promise<unknown>) | undefined): Promise<PrintResult> => {
  if (!job) return { ok: false, message: NOT_IN_DESKTOP_APP };
  try {
    await job();
    return { ok: true };
  } catch (error) {
    console.error(`Error with ${label}:`, error);
    return printFailure(error);
  }
};

const PrinterContext = createContext<PrinterContextType | null>(null);

export const usePrinter = (): PrinterContextType => {
  const context = useContext(PrinterContext);
  if (!context) {
    throw new Error('usePrinter must be used within a PrinterProvider');
  }
  return context;
};

interface PrinterProviderProps {
  children: ReactNode;
}

export const PrinterProvider: React.FC<PrinterProviderProps> = ({ children }) => {
  const [printers, setPrinters] = useState<Printer[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Load saved printer selection from localStorage
  useEffect(() => {
    const savedPrinter = localStorage.getItem('selectedPrinter');
    if (savedPrinter) {
      setSelectedPrinter(savedPrinter);
    }
  }, []);

  // Save printer selection to localStorage
  useEffect(() => {
    if (selectedPrinter) {
      localStorage.setItem('selectedPrinter', selectedPrinter);
    } else {
      localStorage.removeItem('selectedPrinter');
    }
  }, [selectedPrinter]);

  const refreshPrinters = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      if (window.electronAPI && window.electronAPI.getPrinters) {
        const detectedPrinters = await window.electronAPI.getPrinters();
        setPrinters(detectedPrinters);
        
        // Auto-select default printer if none selected
        if (!selectedPrinter && detectedPrinters.length > 0) {
          const defaultPrinter = detectedPrinters.find(p => p.isDefault) || detectedPrinters[0];
          setSelectedPrinter(defaultPrinter.name);
        }
        
        // Check if selected printer is still available
        if (selectedPrinter && !detectedPrinters.some(p => p.name === selectedPrinter)) {
          const newDefault = detectedPrinters.find(p => p.isDefault) || detectedPrinters[0];
          setSelectedPrinter(newDefault?.name || null);
        }
      }
    } catch (error) {
      console.error('Error refreshing printers:', error);
      setPrinters([]);
    } finally {
      setIsLoading(false);
    }
  }, [selectedPrinter]);

  // Load printers on mount
  useEffect(() => {
    refreshPrinters();
  }, [refreshPrinters]);

  const api = window.electronAPI;
  const printer = selectedPrinter || undefined;

  const printReceipt = (receiptData: any) =>
    runJob('receipt print', api?.printReceipt && (() => api.printReceipt(receiptData, printer)));

  const printCreditStatement = (statementData: CreditStatementData) =>
    runJob('credit statement print', api?.printCreditStatement && (() => api.printCreditStatement(statementData, printer)));

  const testPrint = () => runJob('test print', api?.testPrint && (() => api.testPrint(printer)));

  const openCashDrawer = () => runJob('cash drawer', api?.openCashDrawer && (() => api.openCashDrawer(printer)));

  const value: PrinterContextType = {
    printers,
    selectedPrinter,
    isLoading,
    setSelectedPrinter,
    refreshPrinters,
    printReceipt,
    printCreditStatement,
    testPrint,
    openCashDrawer,
  };

  return (
    <PrinterContext.Provider value={value}>
      {children}
    </PrinterContext.Provider>
  );
}; 
