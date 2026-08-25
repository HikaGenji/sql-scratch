import { runQuery } from './duckdb';

/** Seed a small demo dataset so the IDE is useful immediately. */
export async function seedSampleData(): Promise<void> {
  await runQuery(`
    CREATE TABLE IF NOT EXISTS customers AS
    SELECT * FROM (VALUES
      (1,  'Ada Lovelace',      'ada@example.com',      'London',    'UK',  DATE '2023-01-15'),
      (2,  'Grace Hopper',      'grace@example.com',    'New York',  'US',  DATE '2023-02-03'),
      (3,  'Alan Turing',       'alan@example.com',     'Manchester','UK',  DATE '2023-02-19'),
      (4,  'Katherine Johnson', 'katherine@example.com','Hampton',   'US',  DATE '2023-03-07'),
      (5,  'Linus Torvalds',    'linus@example.com',    'Helsinki',  'FI',  DATE '2023-04-11'),
      (6,  'Margaret Hamilton', 'margaret@example.com', 'Boston',    'US',  DATE '2023-05-22'),
      (7,  'Tim Berners-Lee',   'tim@example.com',      'Geneva',    'CH',  DATE '2023-06-30'),
      (8,  'Barbara Liskov',    'barbara@example.com',  'Cambridge', 'US',  DATE '2023-07-14'),
      (9,  'Dennis Ritchie',    'dennis@example.com',   'Murray Hill','US', DATE '2023-08-02'),
      (10, 'Radia Perlman',     'radia@example.com',    'Portsmouth','US',  DATE '2023-09-18')
    ) AS t(customer_id, name, email, city, country, signup_date)
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS products AS
    SELECT * FROM (VALUES
      (1, 'Mechanical Keyboard', 'Accessories', 129.99),
      (2, 'Vertical Mouse',      'Accessories', 59.50),
      (3, '4K Monitor',          'Displays',    349.00),
      (4, 'Laptop Stand',        'Accessories', 42.00),
      (5, 'USB-C Dock',          'Connectivity',189.00),
      (6, 'Noise-Canceling Headphones', 'Audio', 279.99),
      (7, 'Webcam Pro',          'Video',       119.00),
      (8, 'Desk Lamp',           'Office',      35.75)
    ) AS t(product_id, product_name, category, price)
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS orders AS
    SELECT
      row_number() OVER () AS order_id,
      (abs(hash(i)) % 10) + 1 AS customer_id,
      (abs(hash(i * 7)) % 8) + 1 AS product_id,
      (abs(hash(i * 13)) % 5) + 1 AS quantity,
      DATE '2024-01-01' + INTERVAL ((abs(hash(i * 31)) % 365)) DAY AS order_date,
      CASE (abs(hash(i * 3)) % 4)
        WHEN 0 THEN 'pending' WHEN 1 THEN 'shipped'
        WHEN 2 THEN 'delivered' ELSE 'cancelled' END AS status
    FROM range(1, 201) t(i)
  `);
}

export const WELCOME_SQL = `-- Welcome to QuackPad 🦆 — a SQL IDE running entirely in your browser.
-- The engine is DuckDB compiled to WebAssembly: no server, your data never leaves this tab.
--
--  • Press Ctrl/Cmd+Enter to run the statement (or selection)
--  • Drop CSV / Parquet / JSON files anywhere to import them as tables
--  • Try the ✨ natural-language bar above the editor
--
-- A demo dataset (customers, products, orders) is preloaded:

SELECT c.name, c.country,
       count(*)                    AS orders,
       sum(o.quantity * p.price)   AS revenue
FROM orders o
JOIN customers c USING (customer_id)
JOIN products  p USING (product_id)
WHERE o.status != 'cancelled'
GROUP BY ALL
ORDER BY revenue DESC;
`;
