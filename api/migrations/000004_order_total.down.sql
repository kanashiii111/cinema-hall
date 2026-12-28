-- PostgreSQL rejects a narrowing conversion if an existing total will not fit.
ALTER TABLE orders ALTER COLUMN total_amount TYPE numeric(10,2);
