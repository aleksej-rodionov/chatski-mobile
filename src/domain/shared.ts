import {z} from 'zod';

export const uuidSchema = z.uuid();
export const dateSchema = z.iso.datetime().transform(value => new Date(value));
