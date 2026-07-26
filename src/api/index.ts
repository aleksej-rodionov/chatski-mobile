import {environment} from '@/config/environment';

import {RestClient} from './rest-client';

export * from './rest-client';

export const restClient = new RestClient({baseUrl: environment.apiBaseUrl});
