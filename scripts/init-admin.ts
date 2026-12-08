import { initAdmin } from '../packages/database/src/init-admin';

async function main() {
  try {
    await initAdmin();
    process.exit(0);
  } catch (err) {
    console.error('❌ Admin initialization failed:', err);
    process.exit(1);
  }
}

main();
