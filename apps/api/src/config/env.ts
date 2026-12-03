import { loadEnv } from '@mintiny/config';

export const env = loadEnv();
export const ENV = Symbol('MINTINY_ENV');
