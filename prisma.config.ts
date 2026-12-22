import { defineConfig } from 'prisma/config';

try {
  process.loadEnvFile();
} catch {
  // .env is optional in CI/build environments
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '',
  },
});
