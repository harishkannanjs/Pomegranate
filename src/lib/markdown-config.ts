import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

export const shikiConfig = {
  themes: {
    light: 'catppuccin-latte',
    dark: 'catppuccin-mocha',
  },
  wrap: true,
} as const;

export const markdownConfig = {
  syntaxHighlight: 'shiki' as const,
  shikiConfig,
  remarkPlugins: [remarkMath],
  rehypePlugins: [rehypeKatex],
};
