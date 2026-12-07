import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";

import type { Order } from "../hooks/useOrders";

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function receiptHtml(order: Order): string {
  const gst = Math.round(order.amount - order.amount / 1.18);
  const base = order.amount - gst;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${escapeHtml(order.id)}</title>
<style>body{font-family:Arial,sans-serif;color:#1a1a1a;max-width:680px;margin:40px auto;padding:0 20px;line-height:1.6}
h1{color:#ff5a1f;font-size:24px}table{width:100%;border-collapse:collapse;margin-top:24px}td{padding:10px 0;border-bottom:1px solid #eee}
td:last-child{text-align:right;font-weight:600}.total{font-size:20px;color:#ff5a1f}.note{color:#777;font-size:12px;margin-top:32px}</style></head><body>
<h1>PagalPagal</h1><p><strong>Payment receipt</strong><br>${escapeHtml(order.date)}</p>
<table>
<tr><td>Receipt number</td><td>${escapeHtml(order.id)}</td></tr>
<tr><td>Transaction ID</td><td>${escapeHtml(order.transactionId)}</td></tr>
<tr><td>Item</td><td>${escapeHtml(order.title)}</td></tr>
<tr><td>Payment method</td><td>${escapeHtml(order.method)}</td></tr>
<tr><td>Status</td><td>${escapeHtml(order.status)}</td></tr>
<tr><td>Base amount</td><td>₹${base}</td></tr>
<tr><td>GST (18%)</td><td>₹${gst}</td></tr>
<tr><td class="total">Total paid</td><td class="total">₹${escapeHtml(order.amount)}</td></tr>
</table>
${order.expiresAt ? `<p>Membership valid until ${escapeHtml(new Date(order.expiresAt).toLocaleDateString("en-IN"))}.</p>` : ""}
<p class="note">This is a system-generated receipt from PagalPagal. ${order.mock ? "This order was created in mock mode; no real payment was taken." : ""}</p>
</body></html>`;
}

/** Save/share the receipt. Works with the native share sheet and browser downloads. */
export async function downloadReceipt(order: Order): Promise<void> {
  const html = receiptHtml(order);
  const fileName = `PagalPagal-receipt-${order.id.replace(/[^A-Za-z0-9-]/g, "")}.html`;

  if (Platform.OS === "web") {
    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  const uri = `${FileSystem.cacheDirectory}${fileName}`;
  await FileSystem.writeAsStringAsync(uri, html, { encoding: FileSystem.EncodingType.UTF8 });
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Sharing is not available on this device.");
  }
  await Sharing.shareAsync(uri, {
    mimeType: "text/html",
    dialogTitle: `Receipt ${order.id}`,
  });
}
