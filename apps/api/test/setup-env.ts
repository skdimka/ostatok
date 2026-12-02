import { TEST_DATABASE_URL } from './test-db';

process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.JWT_SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
process.env.THROTTLE_OFF = '1';
process.env.SHEET_SYNC_WORKER = 'off';
process.env.SHEET_SYNC_ANY_URL = '1';
