-- Unit prices have eight integer digits. A group order can exceed that.
ALTER TABLE orders ALTER COLUMN total_amount TYPE numeric(16,2);
