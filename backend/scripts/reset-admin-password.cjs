const { hashPassword } = require("../dist/utils/password.js");
const { query, closeDatabase } = require("../dist/db.js");

(async () => {
  const password = process.argv[2];
  if (!password) {
    console.error("Usage: node scripts/reset-admin-password.cjs NEW_PASSWORD");
    process.exit(1);
  }
  const hash = await hashPassword(password);
  const result = await query("UPDATE admin_credentials SET password_hash = $1, updated_at = NOW()", [hash]);
  console.log(`Admin password reset (${result.rowCount} account updated).`);
  await closeDatabase();
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
