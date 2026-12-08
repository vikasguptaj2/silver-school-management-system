import { seed } from '../packages/database/src/seed';

async function main() {
  try {
    await seed();
    console.log('✅ Seeding completed.');
    process.exit(0);
  } catch (err) {
    console.error('❌ Seeding failed:', err);
    process.exit(1);
  }
}

main();
