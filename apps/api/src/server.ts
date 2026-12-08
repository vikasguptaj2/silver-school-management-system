import { buildApp } from './app';
import { env } from './config/env';

async function start() {
  try {
    const app = await buildApp();

    await app.listen({
      port: env.PORT,
      host: env.HOST,
    });

    console.log(`\n🚀 SDICUSASA Fastify API server running on http://${env.HOST}:${env.PORT}`);
    console.log(`📡 Environment: ${env.NODE_ENV}`);
    console.log(`🩺 Health check available at http://${env.HOST}:${env.PORT}/health\n`);

    // Graceful Shutdown Handlers
    const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];
    for (const signal of signals) {
      process.on(signal, async () => {
        console.log(`\n🛑 Received ${signal}, gracefully shutting down Fastify server...`);
        try {
          await app.close();
          console.log('✅ Fastify server closed cleanly.');
          process.exit(0);
        } catch (err) {
          console.error('❌ Error during server shutdown:', err);
          process.exit(1);
        }
      });
    }
  } catch (err) {
    console.error('❌ Fatal error starting Fastify server:', err);
    process.exit(1);
  }
}

start();