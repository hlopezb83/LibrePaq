/// <reference lib="dom" />

declare module 'jsr:@supabase/supabase-js@2' {
  export * from '@supabase/supabase-js';
}

declare namespace Deno {
  export const env: {
    get(key: string): string | undefined;
    toObject?: () => Record<string, string>;
  };
}
