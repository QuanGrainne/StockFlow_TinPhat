-- Sửa cột "Tồn cuối" (balance_after) của các dòng thẻ kho Bán hàng (ISSUE_SALE) ghi trước bản sửa POS 23/12/2026.
--
-- Lỗi cũ: CreatePosOrderCommand chỉ trừ vào dòng tồn "không lô" và ghi balance_after = số dư riêng dòng đó.
-- Hàng có tồn theo lô (VD SP004637: lô 237 + không lô 43) nên thẻ kho hiện 33 / 23 / -37 thay vì tổng kho 270 / 260 / 200.
-- Các nghiệp vụ khác (InventoryLedger) ghi balance_after = tổng tồn của hàng trong kho; script đưa dòng bán hàng về cùng nghĩa.
--
-- Cách tính: tồn cuối sau giao dịch = tồn hiện tại của hàng trong kho − tổng SL các giao dịch ghi SAU nó (theo transaction_id).
-- Chỉ áp dụng cho cặp kho–hàng mà tổng thẻ kho khớp tồn hiện tại (thẻ kho đầy đủ); cặp lệch (dữ liệu seed cũ) giữ nguyên.
-- Chạy lại nhiều lần không đổi kết quả (chỉ cập nhật dòng đang sai). Không đổi tồn kho, chỉ đổi cột hiển thị trên thẻ kho.
--
-- Chạy: psql -U postgres -d <db> -f database/fix_pos_stockcard_balance_after.sql

BEGIN;

WITH bal AS (
    SELECT warehouse_id, product_id, SUM(quantity) AS q
    FROM stockflow.trx_inventory_balances
    GROUP BY warehouse_id, product_id
),
card AS (
    SELECT warehouse_id, product_id, SUM(quantity) AS q
    FROM stockflow.trx_inventory_transactions
    GROUP BY warehouse_id, product_id
),
complete_pairs AS (
    SELECT b.warehouse_id, b.product_id, b.q
    FROM bal b
    JOIN card c USING (warehouse_id, product_id)
    WHERE b.q = c.q
),
recalc AS (
    SELECT t.transaction_id,
           p.q - COALESCE(SUM(t.quantity) OVER (
               PARTITION BY t.warehouse_id, t.product_id
               ORDER BY t.transaction_id DESC
               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS balance_after
    FROM stockflow.trx_inventory_transactions t
    JOIN complete_pairs p USING (warehouse_id, product_id)
)
UPDATE stockflow.trx_inventory_transactions t
SET balance_after = r.balance_after
FROM recalc r
WHERE t.transaction_id = r.transaction_id
  AND t.transaction_type = 'ISSUE_SALE'
  AND t.balance_after IS DISTINCT FROM r.balance_after;

COMMIT;
