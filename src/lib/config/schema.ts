import { z } from 'zod';
import {
  SOCIAL_PLATFORMS,
  validateSocialValue,
  type SocialPlatform,
} from './validation';

export const socialPlatformSchema = z.object({
  enabled: z.boolean(),
  value: z.string().max(200),
});

export const homeSectionsSchema = z
  .object({
    standalone: z.object({ enabled: z.boolean() }),
    series: z.object({ enabled: z.boolean() }),
  })
  .refine((val) => val.standalone.enabled || val.series.enabled, {
    message: 'At least one of Standalone or Series must be enabled',
    path: ['standalone'],
  });

export const homeCountsSchema = z.object({
  articles: z.object({ enabled: z.boolean() }),
  series: z.object({ enabled: z.boolean() }),
});

export const homeConfigSchema = z
  .object({
    social: z.record(z.string(), socialPlatformSchema),
    sections: homeSectionsSchema,
    counts: homeCountsSchema,
  })
  .superRefine((data, ctx) => {
    // Validate each social item when enabled: true
    for (const [key, item] of Object.entries(data.social)) {
      if (item.enabled) {
        if (!item.value || !item.value.trim()) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Value cannot be empty when ${key} is enabled`,
            path: ['social', key, 'value'],
          });
          continue;
        }

        // If known platform, validate with platform-specific rules
        if (SOCIAL_PLATFORMS.includes(key as SocialPlatform)) {
          const res = validateSocialValue(key as SocialPlatform, item.value);
          if (!res.valid) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: res.error || `Invalid value for ${key}`,
              path: ['social', key, 'value'],
            });
          }
        }
      }
    }
  });

export type SocialPlatformConfig = z.infer<typeof socialPlatformSchema>;
export type HomeSectionsConfig = z.infer<typeof homeSectionsSchema>;
export type HomeCountsConfig = z.infer<typeof homeCountsSchema>;
export type HomeConfig = z.infer<typeof homeConfigSchema>;
