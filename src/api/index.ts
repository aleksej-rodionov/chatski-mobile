import {environment} from '@/config/environment';

import {AuthenticatedRestClient} from './authenticated-rest-client';
import {RestClient} from './rest-client';

export * from './authenticated-rest-client';
export * from './rest-client';

export const restClient = new RestClient({baseUrl: environment.apiBaseUrl});
export const authenticatedRestClient = new AuthenticatedRestClient({restClient});
