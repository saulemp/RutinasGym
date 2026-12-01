import oracledb from 'oracledb';

oracledb.fetchAsString = [oracledb.CLOB];
let poolPromise;
export async function getPool() {
  if (!poolPromise) {
    const config = {
      user: process.env.ORACLE_USER,
      password: process.env.ORACLE_PASSWORD,
      connectString: process.env.ORACLE_CONNECT_STRING,
      poolMin: Number(process.env.ORACLE_POOL_MIN || 1),
      poolMax: Number(process.env.ORACLE_POOL_MAX || 5),
      poolIncrement: 1
    };
    if (!config.user || !config.password || !config.connectString) {
      throw new Error('Oracle database environment is not configured');
    }
    if (process.env.ORACLE_WALLET_DIR) {
      config.walletLocation = process.env.ORACLE_WALLET_DIR;
      config.walletPassword = process.env.ORACLE_WALLET_PASSWORD;
    }
    poolPromise = oracledb.createPool(config);
  }
  return poolPromise;
}
export async function closePool() { if (poolPromise) { const p=await poolPromise; await p.close(10); poolPromise=null; } }

export async function withConnection(fn) {
  const pool = await getPool();
  const connection = await pool.getConnection();
  try { return await fn(connection); }
  finally { await connection.close(); }
}
