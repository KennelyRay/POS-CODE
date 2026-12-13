#!/usr/bin/env python3
"""
XP-58 Direct USB Printer - Pure PyUSB Implementation
Works with libusb-win32 driver when python-escpos fails
"""

import sys
import json
import argparse
from datetime import datetime
from typing import Dict, List, Any

try:
    import usb.core
    import usb.util
except ImportError:
    usb = None

# Exit codes; the app turns them into a message for the cashier (public/electron.js)
EXIT_OK = 0
EXIT_PRINT_FAILED = 1   # connected, but sending to the printer failed
EXIT_NOT_FOUND = 2      # no XP-58 on USB: switched off or unplugged
EXIT_USB_ERROR = 3      # found, but it couldn't be opened (driver or access problem)
EXIT_BAD_DATA = 4       # the app sent missing or invalid print data
EXIT_NO_PYUSB = 5       # this Python has no PyUSB; the app then tries another Python

# Characters per line on 58mm paper at normal size. Double width halves it.
LINE_WIDTH = 32
DEFAULT_STORE_NAME = 'Ken-dal Store'
DEFAULT_STORE_ADDRESS = '#6024 Purok 6 Kias Baguio City'


def format_money(amount: float) -> str:
    """Peso amount as printed on the receipt. The XP-58 code page has no peso sign."""
    return f"P{amount:.2f}"


def divider(char: str = '-') -> str:
    return char * LINE_WIDTH + "\n"


def fit(text: str, width: int) -> str:
    """Cut text to width, ending in '...' when it had to be shortened."""
    return text if len(text) <= width else text[:width - 3] + "..."


def wrap(text: str, width: int = LINE_WIDTH, max_lines: int = 2) -> List[str]:
    """Word-wrap text to width; words longer than a line are split, extra lines are dropped with '...'."""
    lines: List[str] = []
    current = ''
    for word in text.split():
        while len(word) > width:
            if current:
                lines.append(current)
                current = ''
            lines.append(word[:width])
            word = word[width:]
        if not current:
            current = word
        elif len(current) + 1 + len(word) <= width:
            current += ' ' + word
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    if len(lines) > max_lines:
        last = lines[max_lines - 1]
        lines = lines[:max_lines - 1] + [last + '...' if len(last) + 3 <= width else last[:width - 3] + '...']
    return lines or ['']


def columns(left: str, right: str, width: int = LINE_WIDTH) -> str:
    """One line with right flush to the right edge. Left is shortened if needed; right never is."""
    room = width - len(right) - 1
    left = fit(left, room) if room >= 4 else ''
    return left + ' ' * (width - len(left) - len(right)) + right + "\n"


def ledger_row(label: str, amount: str, balance: str) -> str:
    """Label, amount and balance in three columns (7 + 12 + 1 + 12). Spills onto two lines if an amount is too long."""
    if len(amount) <= 11 and len(balance) <= 12:
        return f"{label:<7}{amount:>12} {balance:>12}\n"
    return columns(label, amount) + columns("  Balance", balance)


def format_local(iso: str, fmt: str) -> str:
    """Format an ISO timestamp in this computer's time zone."""
    try:
        return datetime.fromisoformat(iso.replace('Z', '+00:00')).astimezone().strftime(fmt)
    except (ValueError, AttributeError, OverflowError, OSError):
        return str(iso or '')


class XP58DirectUSB:
    """Direct USB communication with XP-58 using PyUSB only"""
    
    def __init__(self):
        self.device = None
        self.ep_out = None
        self.ep_in = None
        # Why connect() failed, as an exit code
        self.connect_error = EXIT_USB_ERROR
        # Set once any write fails, so a half-printed slip isn't reported as printed
        self.send_failed = False

    def connect(self) -> bool:
        """Connect to XP-58 via USB"""
        self.connect_error = EXIT_USB_ERROR
        try:
            # Find XP-58 device
            self.device = usb.core.find(idVendor=0x0483, idProduct=0x070B)

            if self.device is None:
                print("Error: XP-58 not found (VID: 0x0483, PID: 0x070B)", file=sys.stderr)
                self.connect_error = EXIT_NOT_FOUND
                return False
            
            # Set configuration
            try:
                self.device.set_configuration()
            except Exception as e:
                print(f"Warning: Could not set configuration: {e}", file=sys.stderr)
            
            # Find endpoints
            cfg = self.device.get_active_configuration()
            intf = cfg[(0,0)]
            
            for ep in intf:
                if usb.util.endpoint_direction(ep.bEndpointAddress) == usb.util.ENDPOINT_OUT:
                    self.ep_out = ep
                elif usb.util.endpoint_direction(ep.bEndpointAddress) == usb.util.ENDPOINT_IN:
                    self.ep_in = ep
            
            if self.ep_out is None:
                print("Error: No OUT endpoint found", file=sys.stderr)
                return False
            
            print("Connected to XP-58 successfully", file=sys.stderr)
            return True
            
        except Exception as e:
            print(f"Connection error: {e}", file=sys.stderr)
            return False
    
    def send_data(self, data: bytes) -> bool:
        """Send raw data to printer"""
        try:
            if self.ep_out is None:
                self.send_failed = True
                return False

            bytes_written = self.ep_out.write(data)
            if bytes_written <= 0:
                self.send_failed = True
            return bytes_written > 0

        except Exception as e:
            print(f"Send error: {e}", file=sys.stderr)
            self.send_failed = True
            return False
    
    def send_text(self, text: str) -> bool:
        """Send text to printer"""
        return self.send_data(text.encode('utf-8'))
    
    def initialize_printer(self) -> bool:
        """Initialize printer with ESC/POS commands"""
        return self.send_data(b'\x1B\x40')  # ESC @ - Initialize
    
    def cut_paper(self) -> bool:
        """Cut paper"""
        return self.send_data(b'\x1D\x56\x00')  # GS V 0 - Cut paper
    
    def set_align_center(self) -> bool:
        """Set text alignment to center"""
        return self.send_data(b'\x1B\x61\x01')  # ESC a 1 - Center align
    
    def set_align_left(self) -> bool:
        """Set text alignment to left"""
        return self.send_data(b'\x1B\x61\x00')  # ESC a 0 - Left align
    
    def set_bold_on(self) -> bool:
        """Turn on bold text"""
        return self.send_data(b'\x1B\x45\x01')  # ESC E 1 - Bold on
    
    def set_bold_off(self) -> bool:
        """Turn off bold text"""
        return self.send_data(b'\x1B\x45\x00')  # ESC E 0 - Bold off

    def set_size_double(self) -> bool:
        """Set double width and height text (bigger font)"""
        return self.send_data(b'\x1D\x21\x11')  # GS ! 0x11 - Double width & height

    def set_size_normal(self) -> bool:
        """Reset text to normal size"""
        return self.send_data(b'\x1D\x21\x00')  # GS ! 0x00 - Normal size
    
    def print_qr_code(self, data: str) -> bool:
        """Print a native ESC/POS QR code"""
        try:
            qr_bytes = data.encode('utf-8')

            commands = [
                b'\x1D\x28\x6B\x04\x00\x31\x41\x32\x00',  # Model 2
                b'\x1D\x28\x6B\x03\x00\x31\x43\x06',      # Module size
                b'\x1D\x28\x6B\x03\x00\x31\x45\x31',      # Error correction: M
            ]

            store_len = len(qr_bytes) + 3
            pL = store_len % 256
            pH = store_len // 256
            commands.append(bytes([0x1D, 0x28, 0x6B, pL, pH, 0x31, 0x50, 0x30]) + qr_bytes)
            commands.append(b'\x1D\x28\x6B\x03\x00\x31\x51\x30')  # Print QR

            for command in commands:
                if not self.send_data(command):
                    return False

            return True
        except Exception as e:
            print(f"QR print error: {e}", file=sys.stderr)
            return False

    def line_feed(self, lines: int = 1) -> bool:
        """Send line feeds"""
        return self.send_data(b'\n' * lines)

    # ---------- layout pieces shared by every printout ----------

    def print_store_header(self, data: Dict[str, Any]) -> None:
        """Store name (bold, double size), address and BIR number, centered."""
        store_name = data.get('storeName', DEFAULT_STORE_NAME)
        store_address = data.get('storeAddress', DEFAULT_STORE_ADDRESS)
        bir_number = str(data.get('birNumber', '') or '').strip()

        self.set_align_center()
        self.set_bold_on()
        self.set_size_double()
        self.send_text(f"{store_name}\n")
        self.set_size_normal()
        self.send_text(f"{store_address}\n")
        if bir_number:
            self.send_text(f"BIR No: {bir_number}\n")
        self.set_bold_off()

    def print_title(self, title: str) -> None:
        """Title between two dividers, followed by a blank line."""
        self.send_text(divider())
        self.send_text(f"{title}\n")
        self.send_text(divider())
        self.line_feed()

    def feed_and_cut(self) -> None:
        """Feed the last lines past the cutter, then cut."""
        self.line_feed(3)
        self.cut_paper()

    # ---------- printouts ----------

    def create_receipt(self, receipt_data: Dict[str, Any]) -> bool:
        """Create and print a receipt"""
        try:
            # Initialize
            self.initialize_printer()

            # Parse data
            receipt_id = receipt_data.get('id', 'N/A')
            date = receipt_data.get('date', datetime.now().isoformat())
            items = receipt_data.get('items', [])
            total = float(receipt_data.get('total', 0))
            customer_money = float(receipt_data.get('customerMoney', total))
            change = float(receipt_data.get('change', 0))
            qr_data = str(receipt_data.get('qrData', f'DISPLAY-{receipt_id}'))
            
            # The app sends UTC; print it in this computer's time zone
            formatted_date = format_local(date, '%Y-%m-%d %H:%M')
            
            # Header
            self.print_store_header(receipt_data)
            self.print_title("SALES RECEIPT")

            # Receipt info
            self.set_align_left()
            self.send_text(f"Receipt: {receipt_id}\n")
            self.send_text(f"Date: {formatted_date}\n")
            self.line_feed()
            
            # Items
            self.send_text("ITEMS:\n")
            self.send_text(divider('.'))

            for index, item in enumerate(items):
                name = str(item.get('name', 'Unknown Item'))
                quantity = int(item.get('quantity', 1))
                price = float(item.get('price', 0))
                line_total = quantity * price

                self.send_text(f"{fit(name, 20)}\n")
                self.send_text(f"  Qty: {quantity} @ {format_money(price)}\n")
                self.send_text(f"  Item Total: {format_money(line_total)}\n")
                if index < len(items) - 1:
                    self.line_feed()

            # Summary
            self.send_text(divider('.'))
            self.set_bold_on()
            self.send_text(f"TOTAL: {format_money(total)}\n")
            self.set_bold_off()
            self.send_text(f"Cash: {format_money(customer_money)}\n")
            self.send_text(f"Change: {format_money(change)}\n")
            self.line_feed()

            # Footer
            self.set_align_center()
            self.send_text(divider())
            self.send_text("Display QR Code\n")
            self.print_qr_code(qr_data)
            self.line_feed()
            self.send_text("Thank you!\n")
            self.send_text("Please come again\n")
            self.feed_and_cut()

            return True

        except Exception as e:
            print(f"Receipt creation error: {e}", file=sys.stderr)
            return False

    def create_credit_statement(self, data: Dict[str, Any]) -> bool:
        """Print a customer's credit statement.

        The app picks the transactions (the most recent ones, oldest first) and
        works out the totals over the full history; this only lays them out.
        """
        try:
            self.initialize_printer()

            transactions = data.get('transactions', [])
            total_count = int(data.get('totalTransactions', len(transactions)))
            total_credit = float(data.get('totalCredit', 0))
            total_payments = float(data.get('totalPayments', 0))
            outstanding = float(data.get('outstanding', 0))

            self.print_store_header(data)
            self.print_title("CUSTOMER CREDIT STATEMENT")

            # Customer and who printed it
            self.set_align_left()
            for line in wrap(f"Customer: {data.get('customerName', '')}", max_lines=2):
                self.send_text(f"{line}\n")
            self.send_text(f"Printed: {format_local(str(data.get('printedAt', '')), '%Y-%m-%d %H:%M')}\n")
            self.send_text(f"Printed by: {fit(str(data.get('printedBy', '')), LINE_WIDTH - 12)}\n")
            self.line_feed()

            # Transactions: credits and payments in date order, with the balance after each
            self.send_text("TRANSACTIONS:\n")
            self.send_text(ledger_row('', 'Amount', 'Balance'))
            self.send_text(divider('.'))
            if not transactions:
                self.set_align_center()
                self.send_text("No credit transactions\n")
                self.set_align_left()
            elif total_count > len(transactions):
                self.send_text(columns("Balance forward", format_money(float(data.get('balanceForward', 0)))))
                self.line_feed()
            for index, entry in enumerate(transactions):
                is_payment = entry.get('kind') == 'payment'
                amount = float(entry.get('amount', 0))
                date = format_local(str(entry.get('date', '')), '%Y-%m-%d')[:10]
                ref = str(entry.get('ref', ''))
                if not date:
                    self.send_text("Date not recorded\n")
                elif ref:
                    self.send_text(f"{date}  Ref {fit(ref, LINE_WIDTH - len(date) - 6)}\n")
                else:
                    self.send_text(f"{date}\n")
                description = str(entry.get('description', ''))
                if description or not is_payment:
                    for line in wrap(description or 'Credit purchase'):
                        self.send_text(f"{line}\n")
                self.send_text(ledger_row(
                    'Payment' if is_payment else 'Credit',
                    f"-{format_money(amount)}" if is_payment else format_money(amount),
                    format_money(float(entry.get('balance', 0))),
                ))
                if index < len(transactions) - 1:
                    self.line_feed()
            if total_count > len(transactions):
                self.line_feed()
                self.set_align_center()
                for line in wrap(f"Showing last {len(transactions)} of {total_count} transactions"):
                    self.send_text(f"{line}\n")
                self.set_align_left()

            # Totals over the whole history
            self.send_text(divider('.'))
            self.send_text(columns("Total credit:", format_money(total_credit)))
            self.send_text(columns("Total payments:", f"-{format_money(total_payments)}" if total_payments else format_money(0)))
            self.send_text(divider('.'))
            self.set_bold_on()
            self.send_text("OUTSTANDING BALANCE\n")
            balance = format_money(outstanding)
            if len(balance) <= LINE_WIDTH // 2:
                self.set_size_double()
                self.send_text(columns('', balance, LINE_WIDTH // 2))
                self.set_size_normal()
            else:
                self.send_text(columns('', balance))
            self.set_bold_off()

            # Signature
            self.line_feed(3)
            self.send_text("Customer Signature: ____________\n")
            self.line_feed()

            # Footer
            self.set_align_center()
            self.send_text(divider())
            self.send_text("Please keep this statement\n")
            self.send_text("for your records.\n")
            self.send_text("Thank you!\n")
            self.feed_and_cut()

            return True

        except Exception as e:
            print(f"Credit statement error: {e}", file=sys.stderr)
            return False
    
    def test_print(self) -> bool:
        """Print a test receipt"""
        test_receipt = {
            'storeName': 'Ken-dal Store POS',
            'storeAddress': '#6024 Purok 6 Kias Baguio City',
            'birNumber': '123-456-789-000',
            'id': f'TEST-{datetime.now().strftime("%Y%m%d-%H%M%S")}',
            'date': datetime.now().isoformat(),
            'items': [
                {'name': 'Test Product 1', 'quantity': 2, 'price': 15.50},
                {'name': 'Test Product 2', 'quantity': 1, 'price': 25.00}
            ],
            'total': 56.00,
            'customerMoney': 60.00,
            'change': 4.00,
            'qrData': f'DISPLAY-TEST-{datetime.now().strftime("%H%M%S")}'
        }
        
        print("Printing test receipt via direct USB...", file=sys.stderr)
        return self.create_receipt(test_receipt)
    
    def list_printers(self) -> List[Dict[str, Any]]:
        """List available XP-58 printers"""
        printers = []
        
        try:
            device = usb.core.find(idVendor=0x0483, idProduct=0x070B)
            if device is not None:
                try:
                    manufacturer = usb.util.get_string(device, device.iManufacturer) if device.iManufacturer else 'Unknown'
                    product = usb.util.get_string(device, device.iProduct) if device.iProduct else 'Unknown'
                except:
                    manufacturer = 'Xprinter'
                    product = 'XP-58'
                
                printers.append({
                    'type': 'usb_direct',
                    'name': 'XP-58 Direct USB',
                    'vendor_id': '0x0483',
                    'product_id': '0x070B',
                    'manufacturer': manufacturer,
                    'product': product,
                    'isDefault': True,
                    'status': 'Ready',
                    'connection': 'USB Direct (PyUSB)'
                })
                
        except Exception as e:
            print(f"Error listing printers: {e}", file=sys.stderr)
        
        return printers
    
    def disconnect(self):
        """Disconnect from printer"""
        if self.device:
            try:
                usb.util.dispose_resources(self.device)
            except:
                pass
            self.device = None
            self.ep_out = None
            self.ep_in = None
    
    def open_cash_drawer(self) -> bool:
        """Open cash drawer connected to thermal printer"""
        try:
            # ESC/POS command to open cash drawer
            drawer_command = b'\x1B\x70\x00\x19\xFA'  # Open drawer pulse
            success = self.send_data(drawer_command)
            if success:
                print("Cash drawer opened successfully", file=sys.stderr)
                return True
            else:
                print("Failed to send cash drawer command", file=sys.stderr)
                return False
        except Exception as e:
            print(f"Error opening cash drawer: {e}", file=sys.stderr)
            return False

def main():
    """Main function"""
    parser = argparse.ArgumentParser(description='XP-58 Direct USB Printer')
    parser.add_argument('command', choices=['list', 'test', 'print', 'credit', 'drawer'],
                       help='Command to execute')
    parser.add_argument('--data', type=str, help='JSON receipt or credit statement data for printing')
    parser.add_argument('--printer', type=str, help='Printer name (ignored for USB direct)')
    
    args = parser.parse_args()

    if usb is None:
        print("Error: PyUSB is not installed for this Python (pip install pyusb)", file=sys.stderr)
        sys.exit(EXIT_NO_PYUSB)

    printer = XP58DirectUSB()

    def run(job) -> None:
        """Connect, run the job, and exit with the code for what happened."""
        if not printer.connect():
            sys.exit(printer.connect_error)
        success = job()
        printer.disconnect()
        sys.exit(EXIT_OK if success and not printer.send_failed else EXIT_PRINT_FAILED)

    try:
        if args.command == 'list':
            printers = printer.list_printers()
            print(json.dumps(printers, indent=2))

        elif args.command == 'test':
            run(printer.test_print)

        elif args.command in ('print', 'credit'):
            if not args.data:
                print("Error: --data parameter required", file=sys.stderr)
                sys.exit(EXIT_BAD_DATA)

            try:
                print_data = json.loads(args.data)
            except json.JSONDecodeError as e:
                print(f"Error: Invalid JSON: {e}", file=sys.stderr)
                sys.exit(EXIT_BAD_DATA)

            if args.command == 'credit':
                run(lambda: printer.create_credit_statement(print_data))
            else:
                run(lambda: printer.create_receipt(print_data))

        elif args.command == 'drawer':
            run(printer.open_cash_drawer)

    except KeyboardInterrupt:
        print("\nCancelled", file=sys.stderr)
        sys.exit(EXIT_PRINT_FAILED)
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(EXIT_PRINT_FAILED)

if __name__ == "__main__":
    main() 
