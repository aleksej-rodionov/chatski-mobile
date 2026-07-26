import {z} from 'zod';

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
  }),
});

export type ApiErrorDto = z.input<typeof apiErrorSchema>;
export type ApiError = z.output<typeof apiErrorSchema>['error'];
