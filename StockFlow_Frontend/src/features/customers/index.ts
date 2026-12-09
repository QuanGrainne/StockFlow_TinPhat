// src/features/customers/index.ts
// Cổng công khai của feature customers (T24, rule 20): feature khác chỉ import những gì export ở đây,
// không import thẳng vào components/ hay screens/ của customers.
export { CustomerFormModal } from './components/CustomerFormModal';
// Dùng chéo: chi tiết hóa đơn (orders) → tab Lịch sử thanh toán bấm mã phiếu thu mở đúng popup phiếu thu như sổ công nợ khách
export { default as CustomerReceiptModal } from './components/CustomerReceiptModal';
