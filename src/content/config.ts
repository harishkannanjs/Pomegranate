import { defineCollection } from 'astro:content';
import { createBlogLoader } from '@/lib/blog-loader';
import { postFrontmatterSchema, changelogItemSchema } from '@/lib/posts/schema';

export { changelogItemSchema };
export const blogSchema = postFrontmatterSchema;

export const blog = defineCollection({
  loader: createBlogLoader(),
  schema: blogSchema,
});

export const collections = { blog };
