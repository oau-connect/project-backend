import { env } from '../../common/config/env';
import { NovacMockClient } from './novac.mock-client';
import { NovacRealClient } from './novac.real-client';

export const novacClient = env.NOVAC_MOCK ? new NovacMockClient() : new NovacRealClient();
export { NovacMockClient } from './novac.mock-client';
export type * from './novac.types';
