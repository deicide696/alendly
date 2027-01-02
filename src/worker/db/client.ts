import postgres, { type Options, type PostgresType, type Sql, type TransactionSql } from 'postgres'

export type Database = Sql
export type Transaction = TransactionSql

/**
 * A client of the database. The Worker opens one per request, because there a connection cannot
 * outlive the request that opened it: Hyperdrive keeps the real ones, close to the database.
 */
export function connect(
  url: string,
  options: Options<Record<string, PostgresType>> = {},
): Database {
  return postgres(url, {
    // Queries made together travel together over one connection, and each new one costs a sign-in.
    max: 1,
    connect_timeout: 10,
    fetch_types: false,
    onnotice: false,
    // Epoch milliseconds and counts, far below the largest whole number of JavaScript.
    types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } },
    ...options,
  }) as Database
}

/**
 * Makes the transactions that share a key wait for each other, until the end of each one. What a
 * transaction reads after it is still true when it writes.
 */
export function oneAtATime(tx: Transaction, key: string) {
  return tx`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
}
