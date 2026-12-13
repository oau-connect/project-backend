import { env } from '../../common/config/env';
import { NovacMockClient } from './novac.mock-client';
import { NovacRealClient } from './novac.real-client';
import type { NovacClient } from './novac.types';

export const novacClient: NovacClient = env.NOVAC_MOCK ? new NovacMockClient() : new NovacRealClient();
export { NovacMockClient } from './novac.mock-client';
export type * from './novac.types';
