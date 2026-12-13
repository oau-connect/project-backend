process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/oau_connect_test?schema=public';
process.env.JWT_SECRET ??= 'test-secret-that-is-at-least-thirty-two-characters-long';
process.env.FRONTEND_URL ??= 'http://localhost:5173';
process.env.BCRYPT_ROUNDS ??= '10';

process.env.ID_SIGNING_SECRET ??= 'test-id-signing-secret-that-is-at-least-thirty-two-characters';
