import { app } from './app';
import { env } from './common/config/env';
import { logger } from './common/config/logger';
import { prisma } from './common/database/prisma';

const server = app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'OAU Connect API is running'));

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down server');
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
